/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AI_QA_CACHE_TTL_MS } from '../../../shared/constants.ts';
import type { MatchQaResponse, MatchSnapshot } from '../../../shared/contracts.ts';

interface CachedQaEntry {
  readonly stateFingerprint: string;
  readonly response: Omit<MatchQaResponse, 'cached'>;
  readonly expiresAt: number;
}

export function buildMatchStateFingerprint(match: MatchSnapshot): string {
  return `${match.status}|${match.currentInnings}|${match.runs}/${match.wickets}|${match.legalBalls}|${match.seq}`;
}

export function normalizeQuestionForCache(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * State-aware Q&A cache that avoids repeated Gemini calls for identical open-ended
 * questions while strictly invalidating whenever match state advances.
 */
export class MatchQaCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CachedQaEntry>();

  constructor(options?: { ttlMs?: number; maxEntries?: number; now?: () => number }) {
    this.ttlMs = options?.ttlMs ?? AI_QA_CACHE_TTL_MS;
    this.maxEntries = options?.maxEntries ?? 300;
    this.now = options?.now ?? Date.now;
  }

  private buildKey(matchId: string, question: string): string {
    return `${matchId}::${normalizeQuestionForCache(question)}`;
  }

  get(match: MatchSnapshot, question: string): MatchQaResponse | null {
    const key = this.buildKey(match.id, question);
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    if (entry.stateFingerprint !== buildMatchStateFingerprint(match)) {
      this.entries.delete(key);
      return null;
    }
    return {
      ...entry.response,
      cached: true,
    };
  }

  set(match: MatchSnapshot, question: string, response: Omit<MatchQaResponse, 'cached'>): void {
    const key = this.buildKey(match.id, question);
    this.entries.set(key, {
      stateFingerprint: buildMatchStateFingerprint(match),
      response,
      expiresAt: this.now() + this.ttlMs,
    });

    if (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
  }
}
