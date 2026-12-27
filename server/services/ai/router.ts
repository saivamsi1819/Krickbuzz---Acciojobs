/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import type { AiPolicyConfig } from '../../config/env.ts';
import { sanitizeDbError } from '../../db/pool.ts';
import type { AiModelAvailabilityTracker } from './availability.ts';
import type { AiFeature, AiRequestOutcomeStatus, BudgetReservationResult } from './budget.ts';
import { finalizeAiRequest, reserveAiBudget } from './budget.ts';
import type { AiGenerateRequest, AiGenerateResult, AiTextGenerator } from './client.ts';
import { classifyAiError } from './client.ts';

export interface AiModelAttemptSummary {
  readonly model: string;
  readonly attemptNumber: number;
  readonly isFallback: boolean;
  readonly status: AiRequestOutcomeStatus;
  readonly errorCode: string | null;
  readonly httpStatus?: number | null;
}

export interface AiModelRouteConfig {
  readonly primaryModel: string;
  readonly fallbackModels: readonly string[];
  readonly maxFallbackAttempts: number;
}

export type AiModelGeneratorResolver = (modelId: string) => AiTextGenerator | null;

export interface ExecuteModelRouterInput {
  readonly feature: AiFeature;
  readonly matchId: string | null;
  readonly route: AiModelRouteConfig;
  readonly pool?: pg.Pool;
  readonly policy?: AiPolicyConfig;
  readonly eventKey?: string | null;
  readonly eventType?: string | null;
  readonly bypassMinInterval?: boolean;
  readonly resolveGenerator: AiModelGeneratorResolver;
  readonly request: AiGenerateRequest;
  readonly sanitizeText: (raw: string) => string;
  readonly availabilityTracker?: AiModelAvailabilityTracker;
  readonly now?: () => number;
  readonly onDiagnostic?: (message: string) => void;
}

export type ExecuteModelRouterResult =
  | {
      readonly ok: true;
      readonly text: string;
      readonly model: string;
      readonly usedFallback: boolean;
      readonly inputTokens: number | null;
      readonly outputTokens: number | null;
      readonly thoughtTokens: number | null;
      readonly attempts: readonly AiModelAttemptSummary[];
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'missing_generator'
        | 'duplicate_event'
        | 'budget_exhausted'
        | 'budget_unavailable'
        | 'rate_interval'
        | 'quota_error'
        | 'timeout'
        | 'error';
      readonly lastErrorCode: string | null;
      readonly attempts: readonly AiModelAttemptSummary[];
    };

/**
 * Builds the bounded, deduplicated sequence of explicitly configured models:
 * [primaryModel, ...first N unique fallbackModels].
 * Never discovers models automatically and never hardcodes model identifiers.
 */
export function buildModelCandidateSequence(route: AiModelRouteConfig): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const primary = route.primaryModel.trim();
  if (primary) {
    candidates.push(primary);
    seen.add(primary);
  }
  const maxFallbacks = Math.max(0, Math.trunc(route.maxFallbackAttempts));
  let addedFallbacks = 0;
  for (const rawFallback of route.fallbackModels) {
    if (addedFallbacks >= maxFallbacks) {
      break;
    }
    const candidate = rawFallback.trim();
    if (!candidate || seen.has(candidate)) {
      continue;
    }
    candidates.push(candidate);
    seen.add(candidate);
    addedFallbacks += 1;
  }
  return candidates;
}

async function invokeWithUsage(
  generator: AiTextGenerator,
  request: AiGenerateRequest,
): Promise<AiGenerateResult> {
  if (generator.generateTextWithUsage) {
    return generator.generateTextWithUsage(request);
  }
  const text = await generator.generateText(request);
  return { text, inputTokens: null, outputTokens: null, thoughtTokens: null };
}

/**
 * Sequentially executes an AI generation request across the configured primary and
 * fallback models with strict error-aware retry gating and per-attempt PostgreSQL
 * budget reservations. Every actual Gemini call is reserved and counted before invocation.
 */
export async function executeWithModelFallback(
  input: ExecuteModelRouterInput,
): Promise<ExecuteModelRouterResult> {
  const candidates = buildModelCandidateSequence(input.route);
  if (candidates.length === 0) {
    return {
      ok: false,
      reason: 'missing_generator',
      lastErrorCode: 'NO_MODEL_CONFIGURED',
      attempts: [],
    };
  }

  const attempts: AiModelAttemptSummary[] = [];
  let lastStatus: AiRequestOutcomeStatus | null = null;
  let lastErrorCode: string | null = null;
  let anyGeneratorResolved = false;
  let skippedCooldownCount = 0;
  const nowFn = input.now ?? Date.now;

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const modelId = candidates[idx]!;
    const isFallback = idx > 0;
    const generator = input.resolveGenerator(modelId);
    if (!generator) {
      if (!isFallback) {
        return {
          ok: false,
          reason: 'missing_generator',
          lastErrorCode: 'MISSING_API_KEY',
          attempts,
        };
      }
      continue;
    }
    anyGeneratorResolved = true;

    if (
      input.availabilityTracker &&
      !input.availabilityTracker.isAvailable(input.feature, generator.model, nowFn())
    ) {
      skippedCooldownCount += 1;
      input.onDiagnostic?.(
        `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} skipped=cooldown`,
      );
      continue;
    }

    const attemptEventKey = input.eventKey
      ? isFallback
        ? `${input.eventKey}:fb:${idx}`
        : input.eventKey
      : null;

    let reservationId: number | null = null;
    if (input.pool && input.policy) {
      let reservation: BudgetReservationResult;
      try {
        reservation = await reserveAiBudget(input.pool, input.policy, {
          feature: input.feature,
          matchId: input.matchId,
          model: generator.model,
          eventKey: attemptEventKey,
          eventType: input.eventType,
          // Fallback attempts belong to an already-admitted event so they skip minIntervalMs,
          // but they MUST still pass global daily, daily feature, and per-match budgets.
          bypassMinInterval: isFallback ? true : input.bypassMinInterval,
          isFallback,
          attemptNumber: idx,
        });
      } catch (err) {
        const safe = sanitizeDbError(err);
        const migrationHint =
          safe.code === '42P01' || safe.code === '42703' || safe.code === '42P10'
            ? ' (run npm run db:migrate to apply migrations 004/005)'
            : '';
        input.onDiagnostic?.(
          `[ai-router] feature=${input.feature} model=${generator.model} stopped=budget_unavailable (${safe.code}: ${safe.category})${migrationHint}`,
        );
        // Never bypass budget enforcement when budget storage cannot be verified.
        return {
          ok: false,
          reason: 'budget_unavailable',
          lastErrorCode:
            safe.code !== 'UNKNOWN' ? `BUDGET_STORAGE_ERROR:${safe.code}` : 'BUDGET_STORAGE_ERROR',
          attempts,
        };
      }

      if (!reservation.allowed) {
        if (reservation.reason === 'duplicate_event') {
          return {
            ok: false,
            reason: 'duplicate_event',
            lastErrorCode: 'DUPLICATE_EVENT',
            attempts,
          };
        }
        if (reservation.reason === 'rate_interval') {
          return {
            ok: false,
            reason: 'rate_interval',
            lastErrorCode: 'RATE_INTERVAL',
            attempts,
          };
        }
        // Budget exhausted — stop immediately without attempting any further fallback models.
        input.onDiagnostic?.(
          `[ai-router] feature=${input.feature} model=${generator.model} stopped=budget_exhausted (${reservation.reason})`,
        );
        return {
          ok: false,
          reason: 'budget_exhausted',
          lastErrorCode: reservation.reason,
          attempts,
        };
      }
      reservationId = reservation.reservationId;
      input.onDiagnostic?.(
        `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} stage=budget_reserved id=${reservationId}`,
      );
    }

    const startedAt = Date.now();
    input.onDiagnostic?.(
      `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} stage=gemini_start`,
    );
    try {
      const generated = await invokeWithUsage(generator, input.request);
      const sanitized = input.sanitizeText(generated.text);
      if (!sanitized) {
        throw new Error('AI_EMPTY_OUTPUT');
      }
      input.onDiagnostic?.(
        `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} stage=gemini_ok ms=${Date.now() - startedAt} outTokens=${generated.outputTokens ?? 'null'} thoughtTokens=${generated.thoughtTokens ?? 'null'}`,
      );

      if (input.pool && reservationId !== null) {
        await finalizeAiRequest(input.pool, {
          reservationId,
          status: 'succeeded',
          inputTokens: generated.inputTokens,
          outputTokens: generated.outputTokens,
          thoughtTokens: generated.thoughtTokens,
          latencyMs: Date.now() - startedAt,
        }).catch(() => undefined);
      }

      input.availabilityTracker?.recordSuccess(input.feature, generator.model, isFallback, nowFn());

      attempts.push({
        model: generator.model,
        attemptNumber: idx,
        isFallback,
        status: 'succeeded',
        errorCode: null,
        httpStatus: 200,
      });

      if (isFallback) {
        input.onDiagnostic?.(
          `[ai-router] feature=${input.feature} fallback_succeeded model=${generator.model} attempt=${idx}`,
        );
      }

      return {
        ok: true,
        text: sanitized,
        model: generator.model,
        usedFallback: isFallback,
        inputTokens: generated.inputTokens,
        outputTokens: generated.outputTokens,
        thoughtTokens: generated.thoughtTokens,
        attempts,
      };
    } catch (err) {
      const classified = classifyAiError(err);
      lastStatus = classified.status;
      lastErrorCode = classified.code;

      input.availabilityTracker?.recordFailure(
        input.feature,
        generator.model,
        classified,
        isFallback,
        nowFn(),
      );

      if (input.pool && reservationId !== null) {
        await finalizeAiRequest(input.pool, {
          reservationId,
          status: classified.status,
          latencyMs: Date.now() - startedAt,
          errorCode: classified.code,
        }).catch(() => undefined);
      }

      attempts.push({
        model: generator.model,
        attemptNumber: idx,
        isFallback,
        status: classified.status,
        errorCode: classified.code,
        httpStatus: classified.httpStatus ?? null,
      });

      const httpNote = classified.httpStatus ? ` http=${classified.httpStatus}` : '';
      const hasNextFallback = idx + 1 < candidates.length;
      if (!classified.retryable || !hasNextFallback) {
        input.onDiagnostic?.(
          `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} code=${classified.code}${httpNote} retryable=${classified.retryable} fallback=stop`,
        );
        break;
      }

      input.onDiagnostic?.(
        `[ai-router] feature=${input.feature} model=${generator.model} attempt=${idx} code=${classified.code}${httpNote} retryable=true fallback=next`,
      );
    }
  }

  if (!anyGeneratorResolved) {
    return {
      ok: false,
      reason: 'missing_generator',
      lastErrorCode: 'MISSING_API_KEY',
      attempts,
    };
  }

  if (attempts.length === 0 && skippedCooldownCount > 0) {
    return {
      ok: false,
      reason: 'quota_error',
      lastErrorCode: 'ALL_MODELS_COOLDOWN',
      attempts,
    };
  }

  return {
    ok: false,
    reason:
      lastStatus === 'quota_error'
        ? 'quota_error'
        : lastStatus === 'timeout'
          ? 'timeout'
          : 'error',
    lastErrorCode,
    attempts,
  };
}
