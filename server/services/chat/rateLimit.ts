/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  CHAT_RATE_LIMIT_MAX_MESSAGES,
  CHAT_RATE_LIMIT_MIN_INTERVAL_MS,
  CHAT_RATE_LIMIT_WINDOW_MS,
} from '../../../shared/constants.ts';

export interface RateLimitCheckResult {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
  readonly reason?: 'too_fast' | 'window_exceeded' | 'duplicate_spam';
}

export interface ChatRateLimiterOptions {
  readonly maxMessages?: number;
  readonly windowMs?: number;
  readonly minIntervalMs?: number;
  readonly now?: () => number;
}

interface UserChatWindow {
  timestamps: number[];
  lastMessageKey: string;
  lastMessageAt: number;
}

/**
 * In-memory per-user sliding-window chat rate limiter with duplicate-spam guard.
 * Note: Enforced per Express instance. Does not store credentials or chat history.
 */
export class ChatRateLimiter {
  private readonly maxMessages: number;
  private readonly windowMs: number;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, UserChatWindow>();

  constructor(options: ChatRateLimiterOptions = {}) {
    this.maxMessages = options.maxMessages ?? CHAT_RATE_LIMIT_MAX_MESSAGES;
    this.windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
    this.minIntervalMs = options.minIntervalMs ?? CHAT_RATE_LIMIT_MIN_INTERVAL_MS;
    this.now = options.now ?? Date.now;
  }

  checkAndConsume(userId: string, matchId: string, normalizedBody: string): RateLimitCheckResult {
    const current = this.now();
    const cutoff = current - this.windowMs;

    let entry = this.buckets.get(userId);
    if (!entry) {
      entry = { timestamps: [], lastMessageKey: '', lastMessageAt: 0 };
      this.buckets.set(userId, entry);
    }

    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    // Light periodic cleanup to prevent unbounded growth across inactive users.
    if (this.buckets.size > 5000) {
      for (const [id, state] of this.buckets) {
        if (state.timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(id);
        }
      }
    }

    const lastSentAt = entry.timestamps[entry.timestamps.length - 1];
    if (lastSentAt !== undefined && current - lastSentAt < this.minIntervalMs) {
      const waitMs = this.minIntervalMs - (current - lastSentAt);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        reason: 'too_fast',
      };
    }

    const messageKey = `${matchId}:${normalizedBody.toLowerCase()}`;
    if (entry.lastMessageKey === messageKey && current - entry.lastMessageAt < this.windowMs) {
      const waitMs = this.windowMs - (current - entry.lastMessageAt);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        reason: 'duplicate_spam',
      };
    }

    if (entry.timestamps.length >= this.maxMessages) {
      const oldest = entry.timestamps[0]!;
      const waitMs = this.windowMs - (current - oldest);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        reason: 'window_exceeded',
      };
    }

    entry.timestamps.push(current);
    entry.lastMessageKey = messageKey;
    entry.lastMessageAt = current;

    return { allowed: true, retryAfterSeconds: 0 };
  }
}
