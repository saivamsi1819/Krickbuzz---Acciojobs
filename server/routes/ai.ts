/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { MAX_BALLS_PAGE_LIMIT } from '../../shared/constants.ts';
import type {
  AiUsageStatusResponse,
  CommentaryListResponse,
  MatchQaResponse,
} from '../../shared/contracts.ts';
import { createRequireAuth, requireRole } from '../auth/index.ts';
import type { AuthenticatedRequest } from '../auth/index.ts';
import type { ServerEnv } from '../config/env.ts';
import { sanitizeDbError } from '../db/pool.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  answerMatchQuestion,
  getAiUsageStatus,
  getMatchCommentary,
  getMatchQaContext,
  MatchQaCache,
  QaRateLimiter,
  validateMatchQuestion,
} from '../services/ai/index.ts';
import type {
  AiModelAvailabilityTracker,
  AiModelGeneratorResolver,
  AiTextGenerator,
  QaRequestTrace,
} from '../services/ai/index.ts';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;

function resolveRequestId(rawHeader: string | undefined): string {
  const trimmed = rawHeader?.trim();
  return trimmed && REQUEST_ID_PATTERN.test(trimmed) ? trimmed : randomUUID().slice(0, 8);
}

export interface AiRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<
    ServerEnv,
    | 'jwtSecret'
    | 'geminiApiKey'
    | 'geminiCommentaryModel'
    | 'geminiCommentaryFallbackModels'
    | 'geminiQaModel'
    | 'geminiQaFallbackModels'
    | 'aiPolicy'
  >;
  readonly getAiGenerator?: () => AiTextGenerator | null;
  readonly getQaAiGenerator?: () => AiTextGenerator | null;
  readonly resolveQaGenerator?: AiModelGeneratorResolver;
  readonly qaRateLimiter?: QaRateLimiter;
  readonly qaCache?: MatchQaCache;
  readonly availabilityTracker?: AiModelAvailabilityTracker;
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
    throw new AppError(
      400,
      'INVALID_SINCE',
      'Query parameter "since" must be a non-negative integer.',
    );
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AppError(
      400,
      'INVALID_SINCE',
      'Query parameter "since" must be a non-negative integer.',
    );
  }
  return parsed;
}

export function createAiRouter(deps: AiRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.getDbPool, deps.env);
  const qaRateLimiter = deps.qaRateLimiter ?? new QaRateLimiter();
  const qaCache = deps.qaCache ?? new MatchQaCache();

  router.get('/matches/:id/commentary', async (req, res, next) => {
    try {
      const matchId = validateMatchId(String(req.params.id));
      const sinceSeq = parseSinceQuery(req.query.since);
      const commentary = await getMatchCommentary(
        deps.getDbPool(),
        matchId,
        sinceSeq,
        MAX_BALLS_PAGE_LIMIT,
      );
      const body: CommentaryListResponse = { matchId, commentary };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/matches/:id/qa',
    (req, res, next) => {
      const reqId = resolveRequestId(req.header('x-request-id'));
      const clientProvided = Boolean(req.header('x-request-id')?.trim());
      res.locals.qaReqId = reqId;
      res.locals.qaStartedAt = Date.now();
      res.setHeader('X-Request-Id', reqId);
      const rawMatchId = String(req.params.id ?? '');
      const safeMatch = MATCH_ID_PATTERN.test(rawMatchId) ? rawMatchId : 'invalid';
      const hasAuthHeader = Boolean(req.header('authorization'));
      console.log(
        `[qa] req=${reqId} match=${safeMatch} stage=received hasAuthHeader=${hasAuthHeader} clientReqId=${clientProvided}`,
      );
      next();
    },
    requireAuth,
    async (req, res, next) => {
      const reqId = typeof res.locals.qaReqId === 'string' ? res.locals.qaReqId : randomUUID().slice(0, 8);
      const startedAt = typeof res.locals.qaStartedAt === 'number' ? res.locals.qaStartedAt : Date.now();
      res.setHeader('X-Request-Id', reqId);

      const authReq = req as AuthenticatedRequest;
      const rawMatchId = String(req.params.id ?? '');
      const safeMatch = MATCH_ID_PATTERN.test(rawMatchId) ? rawMatchId : 'invalid';
      const userTag = authReq.user?.id ? authReq.user.id.slice(0, 8) : 'none';
      let stage = 'auth';
      let contextOk = false;
      const trace: QaRequestTrace = {
        path: 'fallback',
        budget: 'skipped',
        model: null,
        geminiCalled: false,
        usedFallback: false,
        errorCode: null,
        httpStatus: null,
      };

      try {
        if (!authReq.user) {
          throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
        }
        console.log(`[qa] req=${reqId} match=${safeMatch} user=${userTag} stage=auth_ok`);

        stage = 'validate';
        const matchId = validateMatchId(rawMatchId);
        const rawBody = typeof req.body === 'object' && req.body !== null ? req.body : {};
        const validated = validateMatchQuestion((rawBody as { question?: unknown }).question);
        if (!validated.ok) {
          throw new AppError(400, validated.code, validated.message);
        }
        console.log(`[qa] req=${reqId} match=${matchId} user=${userTag} stage=validate_ok questionLen=${validated.question.length}`);

        stage = 'rate_limit';
        const rateCheck = qaRateLimiter.checkAndConsume(authReq.user.id);
        if (!rateCheck.allowed) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many questions sent recently. Please wait a moment and try again.',
          );
        }
        console.log(`[qa] req=${reqId} match=${matchId} user=${userTag} stage=rate_limit_ok`);

        stage = 'context';
        const pool = deps.getDbPool();
        const context = await getMatchQaContext(pool, matchId);
        contextOk = true;
        console.log(
          `[qa] req=${reqId} match=${matchId} user=${userTag} stage=context_ok seq=${context.match.seq} balls=${context.totalBallsRecorded} status=${context.match.status}`,
        );

        stage = 'answer';
        const qaGenerator = deps.getQaAiGenerator?.() ?? deps.getAiGenerator?.() ?? null;
        const answer: MatchQaResponse = await answerMatchQuestion({
          question: validated.question,
          context,
          aiGenerator: qaGenerator,
          modelRoute: deps.resolveQaGenerator
            ? {
                primaryModel: deps.env.geminiQaModel,
                fallbackModels: deps.env.geminiQaFallbackModels,
                maxFallbackAttempts: deps.env.aiPolicy.maxFallbackAttempts,
              }
            : undefined,
          resolveGenerator: deps.resolveQaGenerator,
          pool,
          policy: deps.env.aiPolicy,
          qaCache,
          availabilityTracker: deps.availabilityTracker,
          trace,
          onDiagnostic: (msg) => console.log(`[qa] req=${reqId} ${msg}`),
        });

        const elapsedMs = Date.now() - startedAt;
        console.log(
          `[qa] req=${reqId} match=${matchId} user=${userTag} stage=done category=${trace.category ?? 'unknown'} contextOk=${contextOk} path=${trace.path} budget=${trace.budget} model=${trace.model ?? 'none'} geminiCalled=${trace.geminiCalled} fallback=${trace.usedFallback} errorCode=${trace.errorCode ?? 'none'} http=${trace.httpStatus ?? 'none'} source=${answer.source} groundedSeq=${answer.groundedSeq} answerLen=${answer.answer.length} status=200 ms=${elapsedMs}`,
        );
        res.status(200).json(answer);
      } catch (err) {
        const elapsedMs = Date.now() - startedAt;
        const status = err instanceof AppError ? err.statusCode : 500;
        const code = err instanceof AppError ? err.code : sanitizeDbError(err).code;
        console.warn(
          `[qa] req=${reqId} match=${safeMatch} user=${userTag} stage=${stage} contextOk=${contextOk} errorCode=${code} status=${status} ms=${elapsedMs}`,
        );
        next(err);
      }
    },
  );

  // Strictly admin-only AI budget & usage monitoring endpoint.
  // Never exposes API keys, credentials, or user prompts.
  router.get(
    '/admin/ai/usage',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const rawMatchId =
          typeof req.query.matchId === 'string' && req.query.matchId.trim()
            ? validateMatchId(req.query.matchId.trim())
            : null;
        const status: AiUsageStatusResponse = await getAiUsageStatus(deps.getDbPool(), {
          policy: deps.env.aiPolicy,
          commentaryModel: deps.env.geminiCommentaryModel,
          commentaryFallbackModels: deps.env.geminiCommentaryFallbackModels,
          qaModel: deps.env.geminiQaModel,
          qaFallbackModels: deps.env.geminiQaFallbackModels,
          geminiConfigured: Boolean(deps.env.geminiApiKey),
          matchId: rawMatchId,
          modelAvailability: deps.availabilityTracker?.getSnapshots() ?? [],
        });
        res.status(200).json(status);
      } catch (err) {
        const safe = sanitizeDbError(err);
        if (safe.code === '42P01' || safe.code === '42703') {
          next(
            new AppError(
              503,
              'AI_USAGE_UNAVAILABLE',
              'AI usage metrics are temporarily unavailable until database migrations are applied.',
            ),
          );
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
