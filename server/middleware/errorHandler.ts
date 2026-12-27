/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorResponse } from '../../shared/contracts.ts';
import { sanitizeDbError } from '../db/pool.ts';

/**
 * Intentional HTTP error with a client-safe message and code.
 * Never construct this with raw database errors or secret values.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function apiNotFoundHandler(_req: Request, res: Response): void {
  const body: ApiErrorResponse = {
    error: {
      code: 'NOT_FOUND',
      message: 'API endpoint not found.',
    },
  };
  res.status(404).json(body);
}

/**
 * Central API error handler.
 * Never exposes raw database errors, stack traces, or credentials in any environment.
 */
export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    const body: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  // Handle malformed JSON request bodies from express.json()
  if (
    typeof err === 'object' &&
    err !== null &&
    (err as { type?: unknown }).type === 'entity.parse.failed'
  ) {
    const body: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
      },
    };
    res.status(400).json(body);
    return;
  }

  const safe = sanitizeDbError(err);
  console.error(`[api] Unhandled error (${safe.code}: ${safe.category})`);

  const body: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    },
  };
  res.status(500).json(body);
}
