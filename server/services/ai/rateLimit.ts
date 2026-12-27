/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AI_QA_RATE_LIMIT_MAX_REQUESTS,
  AI_QA_RATE_LIMIT_WINDOW_MS,
} from '../../../shared/constants.ts';

export interface QaRateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface QaRateLimiterOptions {
  readonly maxRequests?: number;
  readonly windowMs?: number;
  readonly now?: () => number;
}

/** Per-user sliding-window rate limiter protecting the Match Q&A endpoint and Gemini free-tier quota. */
export class QaRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly windows = new Map<string, number[]>();

  constructor(options: QaRateLimiterOptions = {}) {
    this.maxRequests = options.maxRequests ?? AI_QA_RATE_LIMIT_MAX_REQUESTS;
    this.windowMs = options.windowMs ?? AI_QA_RATE_LIMIT_WINDOW_MS;
    this.now = options.now ?? Date.now;
  }

  checkAndConsume(userId: string): QaRateLimitResult {
    const current = this.now();
    const cutoff = current - this.windowMs;

    const history = (this.windows.get(userId) ?? []).filter((ts) => ts > cutoff);
    if (history.length >= this.maxRequests) {
      const oldest = history[0]!;
      const retryAfterSeconds = Math.max(1, Math.ceil((this.windowMs - (current - oldest)) / 1000));
      this.windows.set(userId, history);
      return { allowed: false, retryAfterSeconds };
    }

    history.push(current);
    this.windows.set(userId, history);

    if (this.windows.size > 5000) {
      for (const [id, timestamps] of this.windows) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.windows.delete(id);
        }
      }
    }

    return { allowed: true, retryAfterSeconds: 0 };
  }
}
