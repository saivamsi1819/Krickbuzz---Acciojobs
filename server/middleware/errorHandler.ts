/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorResponse } from '../../shared/contracts.ts';

export function apiNotFoundHandler(_req: Request, res: Response): void {
  const body: ApiErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: 'API endpoint not found.',
    },
  };
  res.status(404).json(body);
}

export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const message = err instanceof Error ? err.message : 'Internal server error.';
  console.error('[api] Unhandled error:', message);

  const isProd = process.env.NODE_ENV === 'production';
  const body: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message: isProd ? 'An unexpected error occurred.' : message,
    },
  };
  res.status(500).json(body);
}
