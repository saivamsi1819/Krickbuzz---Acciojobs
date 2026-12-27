/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import type { Express } from 'express';
import type pg from 'pg';
import { loadServerEnv } from './config/env.ts';
import type {
  ChatMessage,
  RealtimeStatusResponse,
  StartNewDemoMatchResponse,
} from '../shared/contracts.ts';
import type { ServerEnv } from './config/env.ts';
import { getPool } from './db/pool.ts';
import { apiErrorHandler, apiNotFoundHandler } from './middleware/errorHandler.ts';
import { createApiRouter } from './routes/index.ts';
import type {
  AiModelAvailabilityTracker,
  AiModelGeneratorResolver,
  AiTextGenerator,
  MatchQaCache,
  QaRateLimiter,
} from './services/ai/index.ts';
import type { ChatRateLimiter } from './services/chat/index.ts';
import type { DemoMatchSimulator } from './services/simulator/index.ts';

export interface CreateAppOptions {
  readonly env?: ServerEnv;
  readonly pool?: pg.Pool;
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

/**
 * Creates the Express application without binding a network port,
 * enabling clean automated testing and single-origin hosting.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const env = options.env ?? loadServerEnv();
  const getDbPool = (): pg.Pool => options.pool ?? getPool(env);

  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use(
    '/api',
    createApiRouter({
      getDbPool,
      env,
      getSimulator: options.getSimulator,
      getRealtimeStatus: options.getRealtimeStatus,
      startNewDemoMatch: options.startNewDemoMatch,
      onChatMessageCommitted: options.onChatMessageCommitted,
      chatRateLimiter: options.chatRateLimiter,
      getAiGenerator: options.getAiGenerator,
      getQaAiGenerator: options.getQaAiGenerator,
      resolveQaGenerator: options.resolveQaGenerator,
      qaRateLimiter: options.qaRateLimiter,
      qaCache: options.qaCache,
      availabilityTracker: options.availabilityTracker,
    }),
  );
  app.use('/api', apiNotFoundHandler);
  app.use('/api', apiErrorHandler);

  return app;
}
