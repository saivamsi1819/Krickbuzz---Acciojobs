/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import type {
  AiFeatureUsageCounts,
  AiModelAvailabilitySnapshot,
  AiModelUsageCounts,
  AiUsageStatusResponse,
} from '../../../shared/contracts.ts';
import type { AiPolicyConfig } from '../../config/env.ts';

export type AiFeature = 'commentary' | 'qa';
export type AiRequestOutcomeStatus = 'succeeded' | 'failed' | 'timeout' | 'quota_error';
export type AiFallbackReason =
  | 'routine_delivery'
  | 'budget_exhausted'
  | 'disabled'
  | 'rate_interval'
  | 'ai_error'
  | 'ai_timeout'
  | 'quota_error'
  | 'missing_key'
  | 'deterministic_qa'
  | 'qa_cache_hit'
  | 'ai_unavailable_qa';

export type BudgetReservationResult =
  | { readonly allowed: true; readonly reservationId: number; readonly usageDate: string }
  | {
      readonly allowed: false;
      readonly reason:
        | 'duplicate_event'
        | 'daily_total_budget'
        | 'daily_feature_budget'
        | 'match_budget'
        | 'rate_interval';
    };

export interface ReserveAiBudgetInput {
  readonly feature: AiFeature;
  readonly matchId: string | null;
  readonly model: string;
  readonly eventKey?: string | null;
  readonly eventType?: string | null;
  readonly bypassMinInterval?: boolean;
  readonly isFallback?: boolean;
  readonly attemptNumber?: number;
  readonly now?: Date;
}

export interface FinalizeAiRequestInput {
  readonly reservationId: number;
  readonly status: AiRequestOutcomeStatus;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly thoughtTokens?: number | null;
  readonly latencyMs?: number | null;
  readonly errorCode?: string | null;
}

function toUtcDateString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function emptyCounts(): AiFeatureUsageCounts {
  return {
    reserved: 0,
    succeeded: 0,
    failed: 0,
    timeout: 0,
    quotaError: 0,
    total: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
  };
}

/**
 * Atomically reserves one AI request slot inside PostgreSQL using a per-day
 * transaction-scoped advisory lock (`pg_advisory_xact_lock`).
 * Guarantees multiple backend instances share one strict budget and cannot
 * multiply allowed requests under concurrency or restarts.
 */
export async function reserveAiBudget(
  pool: pg.Pool,
  policy: AiPolicyConfig,
  input: ReserveAiBudgetInput,
): Promise<BudgetReservationResult> {
  const now = input.now ?? new Date();
  const usageDate = toUtcDateString(now);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('krikbuzz:ai_budget:' || $1))`, [
      usageDate,
    ]);

    if (input.eventKey) {
      const dupRes = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM ai_request_log WHERE event_key = $1) AS exists`,
        [input.eventKey],
      );
      if (dupRes.rows[0]?.exists) {
        await client.query('ROLLBACK');
        return { allowed: false, reason: 'duplicate_event' };
      }
    }

    const dailyTotalRes = await client.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count FROM ai_request_log WHERE usage_date = $1::date`,
      [usageDate],
    );
    const dailyTotal = Number(dailyTotalRes.rows[0]?.count ?? 0);
    if (dailyTotal >= policy.maxDailyRequests) {
      await client.query('ROLLBACK');
      return { allowed: false, reason: 'daily_total_budget' };
    }

    const dailyFeatureRes = await client.query<{ count: string | number }>(
      `SELECT COUNT(*)::int AS count
       FROM ai_request_log
       WHERE usage_date = $1::date AND feature = $2`,
      [usageDate, input.feature],
    );
    const dailyFeatureCount = Number(dailyFeatureRes.rows[0]?.count ?? 0);
    const dailyFeatureLimit =
      input.feature === 'commentary'
        ? policy.maxDailyCommentaryRequests
        : policy.maxDailyQaRequests;
    if (dailyFeatureCount >= dailyFeatureLimit) {
      await client.query('ROLLBACK');
      return { allowed: false, reason: 'daily_feature_budget' };
    }

    if (input.matchId) {
      const matchRes = await client.query<{ count: string | number }>(
        `SELECT COUNT(*)::int AS count
         FROM ai_request_log
         WHERE match_id = $1 AND feature = $2`,
        [input.matchId, input.feature],
      );
      const matchCount = Number(matchRes.rows[0]?.count ?? 0);
      const matchLimit =
        input.feature === 'commentary' ? policy.maxCommentaryPerMatch : policy.maxQaPerMatch;
      if (matchCount >= matchLimit) {
        await client.query('ROLLBACK');
        return { allowed: false, reason: 'match_budget' };
      }
    }

    if (
      input.feature === 'commentary' &&
      !input.bypassMinInterval &&
      policy.minIntervalMs > 0
    ) {
      const lastRes = await client.query<{ created_at: Date | string }>(
        `SELECT created_at
         FROM ai_request_log
         WHERE usage_date = $1::date AND feature = 'commentary'
         ORDER BY created_at DESC
         LIMIT 1`,
        [usageDate],
      );
      const lastAt = lastRes.rows[0]?.created_at;
      if (lastAt) {
        const lastMs = lastAt instanceof Date ? lastAt.getTime() : new Date(lastAt).getTime();
        if (Number.isFinite(lastMs) && now.getTime() - lastMs < policy.minIntervalMs) {
          await client.query('ROLLBACK');
          return { allowed: false, reason: 'rate_interval' };
        }
      }
    }

    const insertRes = await client.query<{ id: string | number }>(
      `INSERT INTO ai_request_log (usage_date, match_id, feature, event_key, event_type, model, status, is_fallback, attempt_number, created_at)
       VALUES ($1::date, $2, $3, $4, $5, $6, 'reserved', $7, $8, $9::timestamptz)
       ON CONFLICT (event_key) WHERE event_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        usageDate,
        input.matchId,
        input.feature,
        input.eventKey ?? null,
        input.eventType ?? null,
        input.model,
        Boolean(input.isFallback),
        Math.max(0, Math.trunc(input.attemptNumber ?? 0)),
        now.toISOString(),
      ],
    );

    const row = insertRes.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return { allowed: false, reason: 'duplicate_event' };
    }

    await client.query('COMMIT');
    return { allowed: true, reservationId: Number(row.id), usageDate };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection dropped.
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Records the final outcome and real token usage (when returned by Gemini) for a reserved request. */
export async function finalizeAiRequest(
  pool: pg.Pool,
  input: FinalizeAiRequestInput,
): Promise<void> {
  await pool.query(
    `UPDATE ai_request_log
     SET status = $2,
         input_tokens = $3,
         output_tokens = $4,
         thought_tokens = $5,
         latency_ms = $6,
         error_code = $7,
         completed_at = NOW()
     WHERE id = $1`,
    [
      input.reservationId,
      input.status,
      input.inputTokens ?? null,
      input.outputTokens ?? null,
      input.thoughtTokens ?? null,
      input.latencyMs ?? null,
      input.errorCode ?? null,
    ],
  );
}

/** Records a deterministic fallback / cache hit separately so it never counts as a Gemini API call. */
export async function recordAiFallback(
  pool: pg.Pool,
  params: {
    feature: AiFeature;
    matchId?: string | null;
    reason: AiFallbackReason;
    now?: Date;
  },
): Promise<void> {
  const usageDate = toUtcDateString(params.now);
  await pool.query(
    `INSERT INTO ai_fallback_daily (usage_date, feature, match_id, reason, count, updated_at)
     VALUES ($1::date, $2, $3, $4, 1, NOW())
     ON CONFLICT (usage_date, feature, match_id, reason)
     DO UPDATE SET count = ai_fallback_daily.count + 1, updated_at = NOW()`,
    [usageDate, params.feature, params.matchId ?? '', params.reason],
  );
}

/** Returns safe, credential-free AI usage and budget counters for admin-only monitoring. */
export async function getAiUsageStatus(
  pool: pg.Pool,
  params: {
    policy: AiPolicyConfig;
    commentaryModel: string;
    commentaryFallbackModels?: readonly string[];
    qaModel: string;
    qaFallbackModels?: readonly string[];
    geminiConfigured: boolean;
    matchId?: string | null;
    modelAvailability?: readonly AiModelAvailabilitySnapshot[];
    now?: Date;
  },
): Promise<AiUsageStatusResponse> {
  const usageDate = toUtcDateString(params.now);

  const reqRows = await pool.query<{
    feature: AiFeature;
    status: 'reserved' | AiRequestOutcomeStatus;
    cnt: string | number;
    input_tokens: string | number | null;
    output_tokens: string | number | null;
    thought_tokens: string | number | null;
  }>(
    `SELECT feature, status,
            COUNT(*)::int AS cnt,
            COALESCE(SUM(input_tokens), 0)::int AS input_tokens,
            COALESCE(SUM(output_tokens), 0)::int AS output_tokens,
            COALESCE(SUM(thought_tokens), 0)::int AS thought_tokens
     FROM ai_request_log
     WHERE usage_date = $1::date
     GROUP BY feature, status`,
    [usageDate],
  );

  const commentary = emptyCounts();
  const qa = emptyCounts();

  for (const row of reqRows.rows) {
    const bucket = row.feature === 'commentary' ? commentary : qa;
    const count = Number(row.cnt ?? 0);
    if (row.status === 'reserved') bucket.reserved += count;
    else if (row.status === 'succeeded') bucket.succeeded += count;
    else if (row.status === 'failed') bucket.failed += count;
    else if (row.status === 'timeout') bucket.timeout += count;
    else if (row.status === 'quota_error') bucket.quotaError += count;
    bucket.total += count;
    bucket.inputTokens += Number(row.input_tokens ?? 0);
    bucket.outputTokens += Number(row.output_tokens ?? 0);
    bucket.thoughtTokens += Number(row.thought_tokens ?? 0);
  }

  const modelRows = await pool.query<{
    model: string;
    status: 'reserved' | AiRequestOutcomeStatus;
    is_fallback: boolean;
    cnt: string | number;
  }>(
    `SELECT model, status, COALESCE(is_fallback, FALSE) AS is_fallback,
            COUNT(*)::int AS cnt
     FROM ai_request_log
     WHERE usage_date = $1::date
     GROUP BY model, status, is_fallback`,
    [usageDate],
  );

  const modelMap = new Map<string, AiModelUsageCounts>();
  let fallbackAttempts = 0;
  let fallbackSucceeded = 0;
  for (const row of modelRows.rows) {
    const count = Number(row.cnt ?? 0);
    const entry = modelMap.get(row.model) ?? {
      model: row.model,
      total: 0,
      succeeded: 0,
      failed: 0,
      timeout: 0,
      quotaError: 0,
      fallbackAttempts: 0,
      fallbackSucceeded: 0,
    };
    entry.total += count;
    if (row.status === 'succeeded') entry.succeeded += count;
    else if (row.status === 'failed') entry.failed += count;
    else if (row.status === 'timeout') entry.timeout += count;
    else if (row.status === 'quota_error') entry.quotaError += count;
    if (row.is_fallback) {
      entry.fallbackAttempts += count;
      fallbackAttempts += count;
      if (row.status === 'succeeded') {
        entry.fallbackSucceeded += count;
        fallbackSucceeded += count;
      }
    }
    modelMap.set(row.model, entry);
  }
  const byModel = [...modelMap.values()].sort((a, b) => b.total - a.total || a.model.localeCompare(b.model));

  let matchSummary: AiUsageStatusResponse['match'] = null;
  if (params.matchId) {
    const matchRows = await pool.query<{ feature: AiFeature; cnt: string | number }>(
      `SELECT feature, COUNT(*)::int AS cnt
       FROM ai_request_log
       WHERE match_id = $1
       GROUP BY feature`,
      [params.matchId],
    );
    let commMatch = 0;
    let qaMatch = 0;
    for (const row of matchRows.rows) {
      if (row.feature === 'commentary') commMatch = Number(row.cnt ?? 0);
      if (row.feature === 'qa') qaMatch = Number(row.cnt ?? 0);
    }
    matchSummary = {
      matchId: params.matchId,
      commentaryRequests: commMatch,
      remainingCommentary: Math.max(0, params.policy.maxCommentaryPerMatch - commMatch),
      qaRequests: qaMatch,
      remainingQa: Math.max(0, params.policy.maxQaPerMatch - qaMatch),
    };
  }

  const fallbackRows = await pool.query<{ reason: string; cnt: string | number }>(
    `SELECT reason, COALESCE(SUM(count), 0)::int AS cnt
     FROM ai_fallback_daily
     WHERE usage_date = $1::date
     GROUP BY reason`,
    [usageDate],
  );
  const byReason: Record<string, number> = {};
  let fallbackTotal = 0;
  for (const row of fallbackRows.rows) {
    const count = Number(row.cnt ?? 0);
    byReason[row.reason] = count;
    fallbackTotal += count;
  }

  const totalRequests = commentary.total + qa.total;
  const failedAttempts =
    commentary.failed +
    commentary.timeout +
    commentary.quotaError +
    qa.failed +
    qa.timeout +
    qa.quotaError;

  return {
    usageDate,
    disclaimer:
      "Application-tracked counters only; not Google's official remaining Gemini API quota.",
    commentaryEnabled: params.policy.commentaryEnabled,
    overSummariesEnabled: params.policy.overSummariesEnabled,
    commentaryModel: params.commentaryModel,
    commentaryFallbackModels: [...(params.commentaryFallbackModels ?? [])],
    qaModel: params.qaModel,
    qaFallbackModels: [...(params.qaFallbackModels ?? [])],
    maxFallbackAttempts: params.policy.maxFallbackAttempts,
    sdkRetryMode: 'disabled_per_attempt',
    geminiConfigured: params.geminiConfigured,
    minIntervalMs: params.policy.minIntervalMs,
    budgets: {
      dailyTotal: params.policy.maxDailyRequests,
      dailyCommentary: params.policy.maxDailyCommentaryRequests,
      dailyQa: params.policy.maxDailyQaRequests,
      perMatchCommentary: params.policy.maxCommentaryPerMatch,
      perMatchQa: params.policy.maxQaPerMatch,
    },
    today: {
      totalRequests,
      remainingTotal: Math.max(0, params.policy.maxDailyRequests - totalRequests),
      commentary,
      remainingCommentary: Math.max(0, params.policy.maxDailyCommentaryRequests - commentary.total),
      qa,
      remainingQa: Math.max(0, params.policy.maxDailyQaRequests - qa.total),
      fallbackAttempts,
      fallbackSucceeded,
      failedAttempts,
      byModel,
    },
    match: matchSummary,
    fallbacksToday: {
      total: fallbackTotal,
      byReason,
    },
    modelAvailability: params.modelAvailability ? [...params.modelAvailability] : [],
  };
}
