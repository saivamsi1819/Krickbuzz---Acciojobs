/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type pg from 'pg';
import type {
  LeaderboardResponse,
  MyPredictionsResponse,
  PredictionResponse,
} from '../../shared/contracts.ts';
import { createRequireAuth } from '../auth/index.ts';
import type { AuthenticatedRequest } from '../auth/index.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  createPrediction,
  getMatchLeaderboard,
  getUserPredictions,
  isValidPredictionBucket,
} from '../services/predictions/index.ts';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const DEFAULT_LEADERBOARD_LIMIT = 50;
const MAX_LEADERBOARD_LIMIT = 100;

export interface PredictionsRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<ServerEnv, 'jwtSecret'>;
}

function validateMatchId(raw: string): string {
  if (!MATCH_ID_PATTERN.test(raw)) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Invalid match identifier.');
  }
  return raw;
}

function parseBoundedInt(
  raw: unknown,
  defaultValue: number,
  min: number,
  max: number,
  paramName: string,
): number {
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_QUERY', `Query parameter "${paramName}" must be an integer.`);
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new AppError(
      400,
      'INVALID_QUERY',
      `Query parameter "${paramName}" must be between ${min} and ${max}.`,
    );
  }
  return parsed;
}

export function createPredictionsRouter(deps: PredictionsRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.getDbPool, deps.env);

  router.get('/matches/:id/predictions/me', requireAuth, async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
      }
      const matchId = validateMatchId(String(req.params.id));
      const predictions = await getUserPredictions(deps.getDbPool(), matchId, authReq.user.id);
      const body: MyPredictionsResponse = { matchId, predictions };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/matches/:id/predictions', requireAuth, async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
      }
      const matchId = validateMatchId(String(req.params.id));
      const rawBody = typeof req.body === 'object' && req.body !== null ? req.body : {};
      const candidate = rawBody as {
        innings?: unknown;
        overNumber?: unknown;
        bucket?: unknown;
      };

      if (candidate.innings !== 1 && candidate.innings !== 2) {
        throw new AppError(400, 'INVALID_INNINGS', 'Innings must be 1 or 2.');
      }

      if (
        typeof candidate.overNumber !== 'number' ||
        !Number.isInteger(candidate.overNumber) ||
        candidate.overNumber < 1
      ) {
        throw new AppError(
          400,
          'INVALID_OVER_NUMBER',
          'Over number must be a positive integer (1-based).',
        );
      }

      if (!isValidPredictionBucket(candidate.bucket)) {
        throw new AppError(
          400,
          'INVALID_BUCKET',
          'Bucket must be one of "0-5", "6-10", or "11+".',
        );
      }

      // Strictly bind prediction owner to authenticated user; ignore any client-supplied userId/status/points.
      const prediction = await createPrediction(deps.getDbPool(), {
        matchId,
        userId: authReq.user.id,
        innings: candidate.innings,
        overNumber: candidate.overNumber,
        bucket: candidate.bucket,
      });

      const response: PredictionResponse = { prediction };
      res.status(201).json(response);
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = validateMatchId(String(req.params.id));
      const limit = parseBoundedInt(
        req.query.limit,
        DEFAULT_LEADERBOARD_LIMIT,
        1,
        MAX_LEADERBOARD_LIMIT,
        'limit',
      );
      const offset = parseBoundedInt(req.query.offset, 0, 0, 10_000, 'offset');
      const leaderboard: LeaderboardResponse = await getMatchLeaderboard(
        deps.getDbPool(),
        matchId,
        limit,
        offset,
      );
      res.status(200).json(leaderboard);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
