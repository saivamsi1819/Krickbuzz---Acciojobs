/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Router } from 'express';
import type pg from 'pg';
import type { AuthResponse } from '../../shared/contracts.ts';
import { loginUser, signupUser } from '../auth/index.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';

export interface AuthRouterDeps {
  readonly getDbPool: () => pg.Pool;
  readonly env: Pick<ServerEnv, 'jwtSecret' | 'jwtExpiresIn'>;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  router.post('/auth/signup', async (req, res, next) => {
    try {
      const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
      // Explicitly pick allowed fields only; never accept role from public signup.
      const result: AuthResponse = await signupUser(deps.getDbPool(), deps.env, {
        email: (body as { email?: unknown }).email,
        password: (body as { password?: unknown }).password,
        name: (body as { name?: unknown }).name,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof Error && /JWT_SECRET/.test(err.message)) {
        next(new AppError(500, 'AUTH_MISCONFIGURED', 'Authentication service is not configured.'));
        return;
      }
      next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
      const result: AuthResponse = await loginUser(deps.getDbPool(), deps.env, {
        email: (body as { email?: unknown }).email,
        password: (body as { password?: unknown }).password,
      });
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof Error && /JWT_SECRET/.test(err.message)) {
        next(new AppError(500, 'AUTH_MISCONFIGURED', 'Authentication service is not configured.'));
        return;
      }
      next(err);
    }
  });

  return router;
}
