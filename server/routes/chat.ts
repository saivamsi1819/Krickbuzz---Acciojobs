/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type pg from 'pg';
import { CHAT_DEFAULT_PAGE_LIMIT, CHAT_MAX_PAGE_LIMIT } from '../../shared/constants.ts';
import type {
  ChatHistoryResponse,
  ChatMessage,
  ChatMessageResponse,
} from '../../shared/contracts.ts';
import { createRequireAuth } from '../auth/index.ts';
import type { AuthenticatedRequest } from '../auth/index.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  ChatRateLimiter,
  createChatMessage,
  getChatHistory,
  validateAndModerateChatMessage,
} from '../services/chat/index.ts';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export interface ChatRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<ServerEnv, 'jwtSecret'>;
  readonly rateLimiter?: ChatRateLimiter;
  readonly onChatMessageCommitted?: (message: ChatMessage) => void;
}

function validateMatchId(raw: string): string {
  if (!MATCH_ID_PATTERN.test(raw)) {
    throw new AppError(400, 'INVALID_MATCH_ID', 'Invalid match identifier.');
  }
  return raw;
}

function parseOptionalPositiveInt(raw: unknown, paramName: string): number | null {
  if (raw === undefined || raw === '') {
    return null;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(
      400,
      'INVALID_QUERY',
      `Query parameter "${paramName}" must be a positive integer.`,
    );
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new AppError(
      400,
      'INVALID_QUERY',
      `Query parameter "${paramName}" must be a positive integer.`,
    );
  }
  return parsed;
}

function parseLimit(raw: unknown): number {
  if (raw === undefined || raw === '') {
    return CHAT_DEFAULT_PAGE_LIMIT;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new AppError(400, 'INVALID_QUERY', 'Query parameter "limit" must be an integer.');
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > CHAT_MAX_PAGE_LIMIT) {
    throw new AppError(
      400,
      'INVALID_QUERY',
      `Query parameter "limit" must be between 1 and ${CHAT_MAX_PAGE_LIMIT}.`,
    );
  }
  return parsed;
}

export function createChatRouter(deps: ChatRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.getDbPool, deps.env);
  const rateLimiter = deps.rateLimiter ?? new ChatRateLimiter();

  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const matchId = validateMatchId(String(req.params.id));
      const beforeId = parseOptionalPositiveInt(req.query.beforeId, 'beforeId');
      const limit = parseLimit(req.query.limit);
      const history: ChatHistoryResponse = await getChatHistory(
        deps.getDbPool(),
        matchId,
        beforeId,
        limit,
      );
      res.status(200).json(history);
    } catch (err) {
      next(err);
    }
  });

  router.post('/matches/:id/chat', requireAuth, async (req, res, next) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!authReq.user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
      }
      const matchId = validateMatchId(String(req.params.id));
      const rawBody = typeof req.body === 'object' && req.body !== null ? req.body : {};
      const moderated = validateAndModerateChatMessage((rawBody as { body?: unknown }).body);

      if (!moderated.ok) {
        throw new AppError(400, moderated.code, moderated.message);
      }

      const rateCheck = rateLimiter.checkAndConsume(authReq.user.id, matchId, moderated.body);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        const reasonMessage =
          rateCheck.reason === 'duplicate_spam'
            ? 'Duplicate message blocked. Please wait before posting the same message again.'
            : rateCheck.reason === 'too_fast'
              ? 'You are sending messages too quickly. Please wait a moment.'
              : 'Chat rate limit exceeded. Please wait before sending another message.';
        throw new AppError(429, 'RATE_LIMITED', reasonMessage);
      }

      // Strictly bind identity to authenticated DB user; ignore any client-supplied userId/name.
      const message = await createChatMessage(deps.getDbPool(), {
        matchId,
        userId: authReq.user.id,
        userName: authReq.user.name,
        body: moderated.body,
      });

      deps.onChatMessageCommitted?.(message);

      const response: ChatMessageResponse = { message };
      res.status(201).json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
