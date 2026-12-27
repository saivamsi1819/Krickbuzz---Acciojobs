/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.ts';
import { isRedisConfigured, loadServerEnv, requireRedisUrl } from './server/config/env.ts';
import { runMigrations } from './server/db/migrate.ts';
import { closePool, getPool, isDatabaseConfigured, sanitizeDbError } from './server/db/pool.ts';
import { createRedisPubSubBus } from './server/redis/index.ts';
import type { RedisPubSubBus } from './server/redis/index.ts';
import {
  AiModelAvailabilityTracker,
  createGeminiTextGenerator,
  evaluateCommentaryEligibility,
  generateBudgetedAiCommentaryUpgrade,
  generateFallbackCommentary,
  getBatterRunsInInnings,
  MatchQaCache,
  QaRateLimiter,
  recordAiFallback,
  saveDeliveryCommentary,
  upgradeDeliveryCommentaryToGemini,
} from './server/services/ai/index.ts';
import {
  getMatchById,
  getMatchDeliveries,
  replaceDemoMatch,
  resolveActiveMatch,
} from './server/services/match/index.ts';
import { settleCompletedOver, voidIncompleteOvers } from './server/services/predictions/index.ts';
import { DemoMatchSimulator } from './server/services/simulator/index.ts';
import { attachWebSocketHub } from './server/ws/hub.ts';
import type { WsHub } from './server/ws/hub.ts';
import { MAX_BALLS_PAGE_LIMIT } from './shared/constants.ts';
import type {
  ChatMessage,
  StartNewDemoMatchResponse,
  WsCommentaryAddedPayload,
  WsPredictionSettledPayload,
} from './shared/contracts.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let activeSimulator: DemoMatchSimulator | null = null;
let resetInFlight: Promise<StartNewDemoMatchResponse> | null = null;

async function startServer(): Promise<void> {
  const env = loadServerEnv();
  const dbConfigured = isDatabaseConfigured(env);
  const redisConfigured = isRedisConfigured(env);
  const pool = dbConfigured ? getPool(env) : null;

  // Redis is mandatory for cross-instance coordination in production.
  if (env.nodeEnv === 'production') {
    requireRedisUrl(env);
  }

  const commentaryGenerators = new Map<string, ReturnType<typeof createGeminiTextGenerator>>();
  const resolveCommentaryGenerator = (modelId: string) => {
    if (!commentaryGenerators.has(modelId)) {
      commentaryGenerators.set(
        modelId,
        createGeminiTextGenerator(env.geminiApiKey, modelId, env.aiPolicy.commentaryMaxOutputTokens),
      );
    }
    return commentaryGenerators.get(modelId) ?? null;
  };
  const qaGenerators = new Map<string, ReturnType<typeof createGeminiTextGenerator>>();
  const resolveQaGenerator = (modelId: string) => {
    if (!qaGenerators.has(modelId)) {
      qaGenerators.set(
        modelId,
        createGeminiTextGenerator(env.geminiApiKey, modelId, env.aiPolicy.qaMaxOutputTokens),
      );
    }
    return qaGenerators.get(modelId) ?? null;
  };
  const commentaryRoute = {
    primaryModel: env.geminiCommentaryModel,
    fallbackModels: env.geminiCommentaryFallbackModels,
    maxFallbackAttempts: env.aiPolicy.maxFallbackAttempts,
  };
  const commentaryAiGenerator = resolveCommentaryGenerator(env.geminiCommentaryModel);
  const qaAiGenerator = resolveQaGenerator(env.geminiQaModel);
  const qaRateLimiter = new QaRateLimiter();
  const qaCache = new MatchQaCache();
  const aiAvailabilityTracker = new AiModelAvailabilityTracker();

  let wsHub: WsHub | null = null;

  const redisBus: RedisPubSubBus = createRedisPubSubBus({
    redisUrl: env.redisUrl,
    handlers: {
      onBallEvent: (event) => {
        wsHub?.deliverBallToLocalRoom(event.match, event.ball);
      },
      onDemoReset: (event) => {
        wsHub?.setDefaultMatchId(event.payload.match.id);
        wsHub?.broadcastDemoReset(event.payload);
      },
      onChatMessage: (event) => {
        wsHub?.deliverChatMessageToLocalRoom(event.message);
      },
      onPredictionSettled: (event) => {
        wsHub?.deliverPredictionSettledToLocalRoom(event.payload);
      },
      onCommentaryAdded: (event) => {
        wsHub?.deliverCommentaryToLocalRoom(event.payload);
      },
    },
    onStatusChange: (status) => {
      const hint = status.diagnosticHint ? ` (${status.diagnosticHint})` : '';
      const line = `[redis] status=${status.status} pub=${status.publisherConnected} sub=${status.subscriberConnected} crossInstanceReady=${status.crossInstanceReady}${hint}`;
      if (status.status === 'error' && status.diagnosticHint?.includes('internal-only Render')) {
        console.warn(line);
      } else {
        console.log(line);
      }
    },
  });

  const publishCommittedBall = (
    match: Parameters<WsHub['deliverBallToLocalRoom']>[0],
    ball: Parameters<WsHub['deliverBallToLocalRoom']>[1],
  ): void => {
    void redisBus
      .publishBall(match, ball)
      .then((outcome) => {
        // When Redis is unavailable, keep local clients consistent without violating sequence order
        // while clearly reporting degraded cross-instance coordination via /api/realtime/status.
        if (!outcome.published) {
          wsHub?.deliverBallToLocalRoom(match, ball);
        }
      })
      .catch(() => {
        wsHub?.deliverBallToLocalRoom(match, ball);
      });
  };

  const publishCommittedChatMessage = (message: ChatMessage): void => {
    void redisBus
      .publishChatMessage(message)
      .then((outcome) => {
        if (!outcome.published) {
          wsHub?.deliverChatMessageToLocalRoom(message);
        }
      })
      .catch(() => {
        wsHub?.deliverChatMessageToLocalRoom(message);
      });
  };

  const publishPredictionSettlement = (payload: WsPredictionSettledPayload): void => {
    void redisBus
      .publishPredictionSettled(payload)
      .then((outcome) => {
        if (!outcome.published) {
          wsHub?.deliverPredictionSettledToLocalRoom(payload);
        }
      })
      .catch(() => {
        wsHub?.deliverPredictionSettledToLocalRoom(payload);
      });
  };

  const settlePredictionsAfterDelivery = async (
    match: Parameters<WsHub['deliverBallToLocalRoom']>[0],
    ball: Parameters<WsHub['deliverBallToLocalRoom']>[1],
  ): Promise<void> => {
    if (!pool) return;
    try {
      // ball.overNumber is 0-based; predictions.over_number is 1-based.
      if (ball.isLegal && ball.ballInOver === 6) {
        const settled = await settleCompletedOver(
          pool,
          match.id,
          ball.innings,
          ball.overNumber + 1,
        );
        if (settled) {
          publishPredictionSettlement(settled);
        }
      }

      if (match.status === 'innings_break') {
        const voided = await voidIncompleteOvers(pool, match.id, 1);
        for (const payload of voided) {
          publishPredictionSettlement(payload);
        }
      } else if (match.status === 'completed') {
        const voided = await voidIncompleteOvers(pool, match.id, 'all');
        for (const payload of voided) {
          publishPredictionSettlement(payload);
        }
      }
    } catch (err) {
      const safe = sanitizeDbError(err);
      console.error(`[predictions] Settlement check failed (${safe.code}: ${safe.category})`);
    }
  };

  const publishCommentaryEvent = (payload: WsCommentaryAddedPayload): void => {
    void redisBus
      .publishCommentary(payload)
      .then((outcome) => {
        if (!outcome.published) {
          wsHub?.deliverCommentaryToLocalRoom(payload);
        }
      })
      .catch(() => {
        wsHub?.deliverCommentaryToLocalRoom(payload);
      });
  };

  const generateAndPublishCommentary = async (
    match: Parameters<WsHub['deliverBallToLocalRoom']>[0],
    ball: Parameters<WsHub['deliverBallToLocalRoom']>[1],
  ): Promise<void> => {
    if (!pool) return;
    try {
      // Phase 1: Instant deterministic commentary for every delivery (zero Gemini latency/quota).
      const instantText = generateFallbackCommentary(match, ball);
      const saved = await saveDeliveryCommentary(pool, {
        matchId: match.id,
        seq: ball.seq,
        commentary: instantText,
        source: 'fallback',
        model: null,
      });
      if (!saved) {
        // Already persisted (retry/restart) — avoid duplicate broadcasts or AI calls.
        return;
      }
      publishCommentaryEvent({
        matchId: saved.matchId,
        seq: saved.seq,
        commentary: saved.commentary,
        source: 'fallback',
      });

      // Phase 2: Selective AI commentary upgrade strictly for meaningful cricket events.
      let batterRunsAfter = 0;
      let batterRunsBefore = 0;
      if (ball.batterRuns > 0 && env.aiPolicy.commentaryEnabled) {
        batterRunsAfter = await getBatterRunsInInnings(
          pool,
          match.id,
          ball.innings,
          ball.batterName,
          ball.seq,
        );
        batterRunsBefore = Math.max(0, batterRunsAfter - ball.batterRuns);
      }

      const eligibility = evaluateCommentaryEligibility({
        match,
        ball,
        batterRunsBefore,
        batterRunsAfter,
        policy: env.aiPolicy,
      });

      if (!eligibility.eligible || eligibility.priority === 'none') {
        await recordAiFallback(pool, {
          feature: 'commentary',
          matchId: match.id,
          reason: eligibility.reason === 'disabled' ? 'disabled' : 'routine_delivery',
        }).catch(() => undefined);
        return;
      }

      const upgrade = await generateBudgetedAiCommentaryUpgrade({
        pool,
        policy: env.aiPolicy,
        match,
        ball,
        aiGenerator: commentaryAiGenerator,
        modelRoute: commentaryRoute,
        resolveGenerator: resolveCommentaryGenerator,
        eventType: eligibility.eventType,
        priority: eligibility.priority,
        milestoneRuns: eligibility.milestoneRuns,
        availabilityTracker: aiAvailabilityTracker,
        onDiagnostic: (msg) => console.warn(msg),
      });

      if (upgrade && upgrade.source === 'gemini' && upgrade.model) {
        const updated = await upgradeDeliveryCommentaryToGemini(pool, {
          matchId: match.id,
          seq: ball.seq,
          commentary: upgrade.commentary,
          model: upgrade.model,
        });
        if (updated) {
          publishCommentaryEvent({
            matchId: updated.matchId,
            seq: updated.seq,
            commentary: updated.commentary,
            source: 'gemini',
          });
        }
      }
    } catch (err) {
      const safe = sanitizeDbError(err);
      console.error(`[commentary] Generation/persist failed (${safe.code}: ${safe.category})`);
    }
  };

  const createSimulatorForMatch = (matchId: string): DemoMatchSimulator => {
    if (!pool) {
      throw new Error('Database is not configured.');
    }
    return new DemoMatchSimulator({
      pool,
      matchId,
      onDeliveryCommitted: ({ match, ball }) => {
        publishCommittedBall(match, ball);
        void settlePredictionsAfterDelivery(match, ball);
        void generateAndPublishCommentary(match, ball);
      },
    });
  };

  const startNewDemoMatch = async (): Promise<StartNewDemoMatchResponse> => {
    if (!pool) {
      throw new Error('Database is not configured.');
    }
    if (resetInFlight) {
      return resetInFlight;
    }

    resetInFlight = (async () => {
      const previousSimulator = activeSimulator;
      activeSimulator = null;
      if (previousSimulator) {
        await previousSimulator.stop();
      }

      const replaced = await replaceDemoMatch(pool, env.demoMatchId);
      wsHub?.setDefaultMatchId(replaced.newMatch.id);

      const nextSimulator = createSimulatorForMatch(replaced.newMatch.id);
      activeSimulator = nextSimulator;
      const snapshot = await nextSimulator.restore();
      if (snapshot.status !== 'completed') {
        nextSimulator.start();
      }

      const resetPayload = {
        previousMatchIds: replaced.deletedMatchIds,
        match: snapshot,
      };
      const pubResult = await redisBus.publishDemoReset(resetPayload);
      if (!pubResult.published) {
        wsHub?.broadcastDemoReset(resetPayload);
      }

      console.log(
        `[demo] Replaced ${replaced.deletedMatchIds.length} demo match(es) (${replaced.deletedDeliveriesCount} deliveries) -> fresh match "${snapshot.id}" at seq=${snapshot.seq}`,
      );

      return {
        match: snapshot,
        deletedMatchIds: replaced.deletedMatchIds,
        deletedDeliveriesCount: replaced.deletedDeliveriesCount,
      };
    })();

    try {
      return await resetInFlight;
    } finally {
      resetInFlight = null;
    }
  };

  const app = createApp({
    env,
    pool: pool ?? undefined,
    getSimulator: () => activeSimulator,
    getRealtimeStatus: () => redisBus.getStatus(),
    startNewDemoMatch: env.nodeEnv !== 'production' ? startNewDemoMatch : undefined,
    onChatMessageCommitted: publishCommittedChatMessage,
    getAiGenerator: () => commentaryAiGenerator,
    getQaAiGenerator: () => qaAiGenerator,
    resolveQaGenerator,
    qaRateLimiter,
    qaCache,
    availabilityTracker: aiAvailabilityTracker,
  });
  const httpServer = createServer(app);

  wsHub = attachWebSocketHub(httpServer, {
    defaultMatchId: env.demoMatchId,
    dataAccess: pool
      ? {
          getMatchById: (matchId) => getMatchById(pool, matchId),
          getDeliveriesSince: (matchId, sinceSeq, limit) =>
            getMatchDeliveries(pool, matchId, sinceSeq, Math.min(limit, MAX_BALLS_PAGE_LIMIT)),
        }
      : undefined,
  });

  if (env.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');

    if (fs.existsSync(distDir) && fs.existsSync(indexHtmlPath)) {
      console.log(`[server] Serving production frontend static files from ${distDir}`);
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    } else {
      console.warn('[server] Production dist/index.html not found. Run "npm run build" first.');
    }
  }

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down...`);
    try {
      if (activeSimulator) {
        await activeSimulator.stop();
        activeSimulator = null;
      }
      await redisBus.close();
      if (wsHub) {
        await wsHub.close();
      }
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      });
      await closePool();
    } catch (error) {
      const safe = sanitizeDbError(error);
      console.error(`[server] Error during shutdown (${safe.code}: ${safe.category})`);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  httpServer.listen(env.port, '0.0.0.0', () => {
    const dbState = dbConfigured ? 'configured' : 'not configured';
    const redisState = redisConfigured ? 'configured' : 'missing (required)';
    const jwtState =
      env.jwtSecret && env.jwtSecret.length >= 32 ? 'configured' : 'missing/weak';
    console.log(
      `[server] Krikbuzz Live listening on http://0.0.0.0:${env.port} (${env.nodeEnv}) · DB: ${dbState} · Redis: ${redisState} · JWT: ${jwtState}`,
    );

    void redisBus.start();

    if (pool && activeSimulator === null) {
      void (async () => {
        try {
          const migrationResult = await runMigrations(pool);
          console.log(
            `[migrate] Startup check done. Applied: ${migrationResult.applied.length} (${migrationResult.applied.join(', ') || 'none'}), Skipped: ${migrationResult.skipped.length}`,
          );
        } catch (err: unknown) {
          const safe = sanitizeDbError(err);
          console.error(
            `[migrate] Startup migration failed (${safe.code}: ${safe.category})`,
          );
        }

        try {
          const activeMatch = await resolveActiveMatch(pool, env.demoMatchId);
          wsHub?.setDefaultMatchId(activeMatch.id);
          activeSimulator = createSimulatorForMatch(activeMatch.id);
          const snapshot = await activeSimulator.restore();
          console.log(
            `[simulator] Active match "${snapshot.id}" ready at seq=${snapshot.seq} (${snapshot.runs}/${snapshot.wickets} in ${snapshot.oversDisplay} ov, status=${snapshot.status})`,
          );
          if (snapshot.status !== 'completed') {
            activeSimulator.start();
          }
        } catch (err: unknown) {
          const safe = sanitizeDbError(err);
          console.error(
            `[simulator] Startup restore failed (${safe.code}: ${safe.category}). Simulator not started.`,
          );
        }
      })();
    }
  });
}

startServer().catch((error: unknown) => {
  const safe = sanitizeDbError(error);
  console.error(`[server] Fatal startup error (${safe.code}: ${safe.category})`);
  process.exit(1);
});
