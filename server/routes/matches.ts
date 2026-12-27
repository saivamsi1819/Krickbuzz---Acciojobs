/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type pg from 'pg';
import { MAX_BALLS_PAGE_LIMIT } from '../../shared/constants.ts';
import type {
  BallsResponse,
  MatchesResponse,
  RealtimeStatusResponse,
  SimulateResponse,
  StartNewDemoMatchResponse,
} from '../../shared/contracts.ts';
import { createRequireAuth, requireRole } from '../auth/index.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  getMatchDeliveries,
  inspectDemoMatchesAudit,
  listVisibleMatches,
  recordDeliveryTransaction,
} from '../services/match/index.ts';
import { getAiUsageStatus } from '../services/ai/index.ts';
import { generateDeterministicDelivery } from '../services/simulator/index.ts';
import type { DemoMatchSimulator } from '../services/simulator/index.ts';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export interface MatchesRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<ServerEnv, 'jwtSecret' | 'demoMatchId' | 'nodeEnv'> &
    Partial<
      Pick<
        ServerEnv,
        | 'geminiApiKey'
        | 'geminiCommentaryModel'
        | 'geminiCommentaryFallbackModels'
        | 'geminiQaModel'
        | 'geminiQaFallbackModels'
        | 'aiPolicy'
      >
    >;
  readonly getSimulator?: () => DemoMatchSimulator | null;
  readonly getRealtimeStatus?: () => RealtimeStatusResponse;
  readonly startNewDemoMatch?: () => Promise<StartNewDemoMatchResponse>;
}

function validateMatchId(raw: string): string {
  if (!MATCH_ID_PATTERN.test(raw)) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Invalid match identifier.');
  }
  return raw;
}

function parseSinceQuery(raw: unknown): number {
  if (raw === undefined || raw === '') {
    return 0;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_SINCE', 'Query parameter "since" must be a non-negative integer.');
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AppError(400, 'INVALID_SINCE', 'Query parameter "since" must be a non-negative integer.');
  }
  return parsed;
}

export function createMatchesRouter(deps: MatchesRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.getDbPool, deps.env);

  router.get('/matches', async (_req, res, next) => {
    try {
      const matches = await listVisibleMatches(deps.getDbPool(), deps.env.demoMatchId);
      const body: MatchesResponse = { matches };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/realtime/status', (_req, res) => {
    const status: RealtimeStatusResponse = deps.getRealtimeStatus?.() ?? {
      configured: false,
      status: 'missing_config',
      publisherConnected: false,
      subscriberConnected: false,
      crossInstanceReady: false,
      degraded: true,
      instanceId: 'unknown',
    };
    res.status(200).json(status);
  });

  router.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const matchId = validateMatchId(req.params.id);
      const sinceSeq = parseSinceQuery(req.query.since);
      const balls = await getMatchDeliveries(
        deps.getDbPool(),
        matchId,
        sinceSeq,
        MAX_BALLS_PAGE_LIMIT,
      );
      const body: BallsResponse = { balls };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/matches/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const matchId = validateMatchId(String(req.params.id));
        const simulator = deps.getSimulator?.() ?? null;
        const result: SimulateResponse = simulator
          ? await simulator.simulateOne(matchId)
          : await recordDeliveryTransaction(
              deps.getDbPool(),
              matchId,
              generateDeterministicDelivery,
            );
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // Strictly development-only controls to inspect and replace demo matches.
  // Never mounted in production; cannot touch non-demo matches or users.
  if (deps.env.nodeEnv !== 'production' && deps.startNewDemoMatch) {
    router.get('/dev/demo-match/audit', async (_req, res, next) => {
      try {
        const pool = deps.getDbPool();
        const audit = await inspectDemoMatchesAudit(pool, deps.env.demoMatchId);
        const aiUsage = deps.env.aiPolicy
          ? await getAiUsageStatus(pool, {
              policy: deps.env.aiPolicy,
              commentaryModel: deps.env.geminiCommentaryModel ?? 'unknown',
              commentaryFallbackModels: deps.env.geminiCommentaryFallbackModels,
              qaModel: deps.env.geminiQaModel ?? 'unknown',
              qaFallbackModels: deps.env.geminiQaFallbackModels,
              geminiConfigured: Boolean(deps.env.geminiApiKey),
            }).catch(() => null)
          : null;
        res.status(200).json({ ...audit, aiUsage });
      } catch (err) {
        next(err);
      }
    });

    router.post('/dev/demo-match/reset', async (_req, res, next) => {
      try {
        const result = await deps.startNewDemoMatch!();
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    });
  }

  return router;
}
