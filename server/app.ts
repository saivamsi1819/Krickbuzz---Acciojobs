/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import type { Express } from 'express';
import { apiErrorHandler, apiNotFoundHandler } from './middleware/errorHandler.ts';
import { apiRouter } from './routes/index.ts';

/**
 * Creates the Express application without binding a network port,
 * enabling clean automated testing and single-origin hosting.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use('/api', apiRouter);
  app.use('/api', apiNotFoundHandler);
  app.use('/api', apiErrorHandler);

  return app;
}
