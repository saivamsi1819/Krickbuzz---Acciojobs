/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type { HealthResponse } from '../../shared/contracts.ts';

export const healthRouter = Router();

/**
 * Stage 0 contract: returns HTTP 200 with exact JSON body {"status":"ok"}.
 */
healthRouter.get('/health', (_req, res) => {
  const payload: HealthResponse = { status: 'ok' };
  res.status(200).json(payload);
});
