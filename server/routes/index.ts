/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type pg from 'pg';
import type {
  ChatMessage,
  RealtimeStatusResponse,
  StartNewDemoMatchResponse,
} from '../../shared/contracts.ts';
import type { ServerEnv } from '../config/env.ts';
import type {
  AiModelAvailabilityTracker,
  AiModelGeneratorResolver,
  AiTextGenerator,
  MatchQaCache,
  QaRateLimiter,
} from '../services/ai/index.ts';
import type { ChatRateLimiter } from '../services/chat/index.ts';
import type { DemoMatchSimulator } from '../services/simulator/index.ts';
import { createAiRouter } from './ai.ts';
import { createAuthRouter } from './auth.ts';
import { createChatRouter } from './chat.ts';
import { healthRouter } from './health.ts';
import { createMatchesRouter } from './matches.ts';
import { createPredictionsRouter } from './predictions.ts';

export interface ApiRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<
    ServerEnv,
    | 'jwtSecret'
    | 'jwtExpiresIn'
    | 'demoMatchId'
    | 'nodeEnv'
    | 'geminiApiKey'
    | 'geminiCommentaryModel'
    | 'geminiCommentaryFallbackModels'
    | 'geminiQaModel'
    | 'geminiQaFallbackModels'
    | 'aiPolicy'
  >;
  readonly getSimulator?: () => DemoMatchSimulator | null;
  readonly getRealtimeStatus?: () => RealtimeStatusResponse;
  readonly startNewDemoMatch?: () => Promise<StartNewDemoMatchResponse>;
  readonly onChatMessageCommitted?: (message: ChatMessage) => void;
  readonly chatRateLimiter?: ChatRateLimiter;
  readonly getAiGenerator?: () => AiTextGenerator | null;
  readonly getQaAiGenerator?: () => AiTextGenerator | null;
  readonly resolveQaGenerator?: AiModelGeneratorResolver;
  readonly qaRateLimiter?: QaRateLimiter;
  readonly qaCache?: MatchQaCache;
  readonly availabilityTracker?: AiModelAvailabilityTracker;
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  router.use(healthRouter);
  router.use(
    createAuthRouter({
      getDbPool: deps.getDbPool,
      env: deps.env,
    }),
  );
  router.use(
    createMatchesRouter({
      getDbPool: deps.getDbPool,
      env: deps.env,
      getSimulator: deps.getSimulator,
      getRealtimeStatus: deps.getRealtimeStatus,
      startNewDemoMatch: deps.startNewDemoMatch,
    }),
  );
  router.use(
    createPredictionsRouter({
      getDbPool: deps.getDbPool,
      env: deps.env,
    }),
  );
  router.use(
    createChatRouter({
      getDbPool: deps.getDbPool,
      env: deps.env,
      rateLimiter: deps.chatRateLimiter,
      onChatMessageCommitted: deps.onChatMessageCommitted,
    }),
  );
  router.use(
    createAiRouter({
      getDbPool: deps.getDbPool,
      env: deps.env,
      getAiGenerator: deps.getAiGenerator,
      getQaAiGenerator: deps.getQaAiGenerator,
      resolveQaGenerator: deps.resolveQaGenerator,
      qaRateLimiter: deps.qaRateLimiter,
      qaCache: deps.qaCache,
      availabilityTracker: deps.availabilityTracker,
    }),
  );
  return router;
}
