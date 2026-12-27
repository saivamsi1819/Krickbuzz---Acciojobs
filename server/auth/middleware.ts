/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NextFunction, Request, Response } from 'express';
import type pg from 'pg';
import type { PublicUser, UserRole } from '../../shared/contracts.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { verifyAccessToken } from './jwt.ts';
import { getUserById } from './service.ts';

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match ? match[1] : null;
}

/**
 * Verifies the Bearer JWT and reloads the user record from PostgreSQL so
 * server-side role changes and deletions take effect immediately.
 */
export function createRequireAuth(
  getDbPool: () => pg.Pool,
  env: Pick<ServerEnv, 'jwtSecret'>,
) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.header('authorization'));
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    let claims;
    try {
      claims = verifyAccessToken(token, env);
    } catch {
      next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.'));
      return;
    }

    try {
      const user = await getUserById(getDbPool(), claims.sub);
      if (!user) {
        next(new AppError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.'));
        return;
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(allowedRole: UserRole) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
      return;
    }
    if (req.user.role !== allowedRole) {
      next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions for this action.'));
      return;
    }
    next();
  };
}
