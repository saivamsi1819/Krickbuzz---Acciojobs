/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { AiModelAvailabilitySnapshot } from '../../../shared/contracts.ts';
import type { AiFeature, AiRequestOutcomeStatus } from './budget.ts';
import type { ClassifiedAiError } from './client.ts';

export const AI_HARD_QUOTA_COOLDOWN_THRESHOLD = 2;
export const AI_HARD_QUOTA_DEFAULT_COOLDOWN_MS = 15 * 60 * 1000;
export const AI_MODEL_NOT_FOUND_COOLDOWN_THRESHOLD = 2;
export const AI_MODEL_NOT_FOUND_COOLDOWN_MS = 10 * 60 * 1000;
export const AI_TRANSIENT_COOLDOWN_THRESHOLD = 3;
export const AI_TRANSIENT_COOLDOWN_MS = 5 * 60 * 1000;
export const AI_MIN_API_COOLDOWN_MS = 30 * 1000;
export const AI_MAX_API_COOLDOWN_MS = 24 * 60 * 60 * 1000;

interface MutableModelAvailabilityState {
  model: string;
  feature: AiFeature;
  unavailableUntilMs: number | null;
  cooldownSource: 'api_retry_after' | 'app_backoff' | 'none';
  consecutiveFailures: number;
  consecutiveHardQuotaErrors: number;
  consecutiveNotFoundErrors: number;
  consecutiveTransientErrors: number;
  totalSuccesses: number;
  totalFailures: number;
  fallbackAttempts: number;
  lastErrorCategory: string | null;
  lastOutcome: AiRequestOutcomeStatus | null;
  lastUpdatedAtMs: number;
}

export interface AiModelAvailabilityTrackerOptions {
  readonly hardQuotaThreshold?: number;
  readonly hardQuotaCooldownMs?: number;
  readonly modelNotFoundThreshold?: number;
  readonly modelNotFoundCooldownMs?: number;
  readonly transientThreshold?: number;
  readonly transientCooldownMs?: number;
}

/**
 * Lightweight, credential-free per-(feature, model) availability tracker.
 *
 * Guarantees:
 * - Never permanently disables a model after a single transient failure.
 * - Temporarily cools down a model for that request class only after repeated
 *   hard-quota, model-not-found, or sustained transient failures.
 * - Uses API-supplied Retry-After / retryDelay when available, otherwise applies
 *   a conservative app cooldown without claiming to know Google's exact reset time.
 */
export class AiModelAvailabilityTracker {
  private readonly entries = new Map<string, MutableModelAvailabilityState>();
  private readonly hardQuotaThreshold: number;
  private readonly hardQuotaCooldownMs: number;
  private readonly modelNotFoundThreshold: number;
  private readonly modelNotFoundCooldownMs: number;
  private readonly transientThreshold: number;
  private readonly transientCooldownMs: number;

  constructor(options: AiModelAvailabilityTrackerOptions = {}) {
    this.hardQuotaThreshold = options.hardQuotaThreshold ?? AI_HARD_QUOTA_COOLDOWN_THRESHOLD;
    this.hardQuotaCooldownMs = options.hardQuotaCooldownMs ?? AI_HARD_QUOTA_DEFAULT_COOLDOWN_MS;
    this.modelNotFoundThreshold =
      options.modelNotFoundThreshold ?? AI_MODEL_NOT_FOUND_COOLDOWN_THRESHOLD;
    this.modelNotFoundCooldownMs =
      options.modelNotFoundCooldownMs ?? AI_MODEL_NOT_FOUND_COOLDOWN_MS;
    this.transientThreshold = options.transientThreshold ?? AI_TRANSIENT_COOLDOWN_THRESHOLD;
    this.transientCooldownMs = options.transientCooldownMs ?? AI_TRANSIENT_COOLDOWN_MS;
  }

  private key(feature: AiFeature, model: string): string {
    return `${feature}:${model}`;
  }

  private getOrCreate(feature: AiFeature, model: string, nowMs: number): MutableModelAvailabilityState {
    const k = this.key(feature, model);
    const existing = this.entries.get(k);
    if (existing) {
      return existing;
    }
    const created: MutableModelAvailabilityState = {
      model,
      feature,
      unavailableUntilMs: null,
      cooldownSource: 'none',
      consecutiveFailures: 0,
      consecutiveHardQuotaErrors: 0,
      consecutiveNotFoundErrors: 0,
      consecutiveTransientErrors: 0,
      totalSuccesses: 0,
      totalFailures: 0,
      fallbackAttempts: 0,
      lastErrorCategory: null,
      lastOutcome: null,
      lastUpdatedAtMs: nowMs,
    };
    this.entries.set(k, created);
    return created;
  }

  /** Checks whether a model is currently eligible for attempts for the given request class. */
  isAvailable(feature: AiFeature, model: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(this.key(feature, model));
    if (!entry || entry.unavailableUntilMs === null) {
      return true;
    }
    if (nowMs >= entry.unavailableUntilMs) {
      // Cooldown expired cleanly — allow probing again.
      entry.unavailableUntilMs = null;
      entry.cooldownSource = 'none';
      return true;
    }
    return false;
  }

  recordSuccess(feature: AiFeature, model: string, isFallback: boolean, nowMs: number = Date.now()): void {
    const entry = this.getOrCreate(feature, model, nowMs);
    entry.unavailableUntilMs = null;
    entry.cooldownSource = 'none';
    entry.consecutiveFailures = 0;
    entry.consecutiveHardQuotaErrors = 0;
    entry.consecutiveNotFoundErrors = 0;
    entry.consecutiveTransientErrors = 0;
    entry.totalSuccesses += 1;
    if (isFallback) {
      entry.fallbackAttempts += 1;
    }
    entry.lastOutcome = 'succeeded';
    entry.lastUpdatedAtMs = nowMs;
  }

  recordFailure(
    feature: AiFeature,
    model: string,
    classified: ClassifiedAiError,
    isFallback: boolean,
    nowMs: number = Date.now(),
  ): void {
    const entry = this.getOrCreate(feature, model, nowMs);
    entry.consecutiveFailures += 1;
    entry.totalFailures += 1;
    if (isFallback) {
      entry.fallbackAttempts += 1;
    }
    entry.lastErrorCategory = classified.code;
    entry.lastOutcome = classified.status;
    entry.lastUpdatedAtMs = nowMs;

    if (classified.quotaKind === 'hard_quota') {
      entry.consecutiveHardQuotaErrors += 1;
      entry.consecutiveNotFoundErrors = 0;
      entry.consecutiveTransientErrors = 0;
      if (entry.consecutiveHardQuotaErrors >= this.hardQuotaThreshold) {
        const hasApiDelay =
          typeof classified.retryAfterMs === 'number' &&
          Number.isFinite(classified.retryAfterMs) &&
          classified.retryAfterMs > 0;
        const durationMs = hasApiDelay
          ? Math.min(Math.max(classified.retryAfterMs!, AI_MIN_API_COOLDOWN_MS), AI_MAX_API_COOLDOWN_MS)
          : this.hardQuotaCooldownMs;
        entry.unavailableUntilMs = nowMs + durationMs;
        entry.cooldownSource = hasApiDelay ? 'api_retry_after' : 'app_backoff';
      }
      return;
    }

    if (classified.code === 'MODEL_NOT_FOUND') {
      entry.consecutiveNotFoundErrors += 1;
      entry.consecutiveHardQuotaErrors = 0;
      entry.consecutiveTransientErrors = 0;
      if (entry.consecutiveNotFoundErrors >= this.modelNotFoundThreshold) {
        entry.unavailableUntilMs = nowMs + this.modelNotFoundCooldownMs;
        entry.cooldownSource = 'app_backoff';
      }
      return;
    }

    // Transient failures: never disable after a single error.
    if (
      classified.code === 'SERVICE_UNAVAILABLE' ||
      classified.code === 'AI_TIMEOUT' ||
      classified.code === 'RESOURCE_EXHAUSTED'
    ) {
      entry.consecutiveTransientErrors += 1;
      entry.consecutiveHardQuotaErrors = 0;
      entry.consecutiveNotFoundErrors = 0;
      if (entry.consecutiveTransientErrors >= this.transientThreshold) {
        const hasApiDelay =
          typeof classified.retryAfterMs === 'number' &&
          Number.isFinite(classified.retryAfterMs) &&
          classified.retryAfterMs > 0;
        const durationMs = hasApiDelay
          ? Math.min(Math.max(classified.retryAfterMs!, 10_000), AI_TRANSIENT_COOLDOWN_MS * 5)
          : this.transientCooldownMs;
        entry.unavailableUntilMs = nowMs + durationMs;
        entry.cooldownSource = hasApiDelay ? 'api_retry_after' : 'app_backoff';
      }
      return;
    }

    // Non-retryable config/auth/input errors do not mutate transient cooldown counters.
    entry.consecutiveHardQuotaErrors = 0;
    entry.consecutiveNotFoundErrors = 0;
    entry.consecutiveTransientErrors = 0;
  }

  /** Returns credential-free diagnostics ordered by feature then model. */
  getSnapshots(nowMs: number = Date.now()): AiModelAvailabilitySnapshot[] {
    const out: AiModelAvailabilitySnapshot[] = [];
    for (const entry of this.entries.values()) {
      const available =
        entry.unavailableUntilMs === null || nowMs >= entry.unavailableUntilMs;
      if (available && entry.unavailableUntilMs !== null) {
        entry.unavailableUntilMs = null;
        entry.cooldownSource = 'none';
      }
      out.push({
        model: entry.model,
        feature: entry.feature,
        available,
        unavailableUntil: entry.unavailableUntilMs
          ? new Date(entry.unavailableUntilMs).toISOString()
          : null,
        cooldownSource: available ? 'none' : entry.cooldownSource,
        consecutiveFailures: entry.consecutiveFailures,
        consecutiveHardQuotaErrors: entry.consecutiveHardQuotaErrors,
        totalSuccesses: entry.totalSuccesses,
        totalFailures: entry.totalFailures,
        fallbackAttempts: entry.fallbackAttempts,
        lastErrorCategory: entry.lastErrorCategory,
        lastOutcome: entry.lastOutcome,
        lastUpdatedAt: new Date(entry.lastUpdatedAtMs).toISOString(),
      });
    }
    return out.sort(
      (a, b) => a.feature.localeCompare(b.feature) || a.model.localeCompare(b.model),
    );
  }
}
