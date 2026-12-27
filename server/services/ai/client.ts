/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from '@google/genai';
import { AI_REQUEST_TIMEOUT_MS, DEFAULT_GEMINI_MODEL } from '../../../shared/constants.ts';

export interface AiGenerateRequest {
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly maxOutputTokens?: number;
  readonly timeoutMs?: number;
}

export interface AiGenerateResult {
  readonly text: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly thoughtTokens: number | null;
}

export interface AiTextGenerator {
  readonly model: string;
  readonly generateText: (request: AiGenerateRequest) => Promise<string>;
  readonly generateTextWithUsage?: (request: AiGenerateRequest) => Promise<AiGenerateResult>;
}

export type AiQuotaKind = 'hard_quota' | 'rate_limit' | 'none';

export interface ClassifiedAiError {
  readonly status: 'failed' | 'timeout' | 'quota_error';
  readonly code: string;
  readonly retryable: boolean;
  readonly quotaKind: AiQuotaKind;
  readonly retryAfterMs: number | null;
  readonly httpStatus?: number | null;
}

/**
 * Builds model-compatible generation_config for @google/genai Interactions API.
 * - Sets thinking_level: 'minimal' only on flash-lite models where it is zero-thought and fast.
 *   (Omits thinking_level on gemini-helium and gemini-4-* because gemini-helium stalled on
 *   'minimal' in live probes and gemini-4-* rejects 'minimal' with HTTP 400.)
 * - Avoids choking reasoning models with a tight max_output_tokens cap, because thinking tokens
 *   count against max_output_tokens on reasoning models and can leave output_text empty.
 */
export function buildGeminiGenerationConfig(
  modelId: string,
  maxOutputTokens?: number,
): { thinking_level?: 'minimal'; max_output_tokens?: number } | undefined {
  const normalized = modelId.trim().toLowerCase();
  const isFlashLite = normalized.includes('flash-lite');
  const config: { thinking_level?: 'minimal'; max_output_tokens?: number } = {};

  if (isFlashLite) {
    config.thinking_level = 'minimal';
  }

  if (maxOutputTokens !== undefined && maxOutputTokens > 0) {
    if (isFlashLite || maxOutputTokens >= 1024) {
      config.max_output_tokens = maxOutputTokens;
    }
  }

  return Object.keys(config).length > 0 ? config : undefined;
}

/**
 * Explicitly disables hidden retries inside @google/genai (`2.32.x` otherwise defaults to
 * `maxRetries: 4` / 5 HTTP calls per `interactions.create` and `attempts: 5` on `ApiClient`).
 * Our model fallback router owns bounded failover so 1 PostgreSQL budget reservation equals
 * exactly 1 real Gemini HTTP request and hard daily quota errors are never retried silently.
 */
export const GEMINI_SDK_RETRY_CONFIG = {
  apiClientAttempts: 1,
  interactionsRetry: { strategy: 'none' as const },
} as const;

function parseRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== 'object') {
    return null;
  }

  // 1. Check HTTP headers (Retry-After / retry-after-ms) if present on SDK error response.
  const response = 'response' in err ? (err as { response?: unknown }).response : undefined;
  const headers =
    response && typeof response === 'object' && 'headers' in response
      ? (response as { headers?: { get?: (name: string) => string | null } }).headers
      : 'headers' in err
        ? (err as { headers?: { get?: (name: string) => string | null } }).headers
        : undefined;

  if (headers && typeof headers.get === 'function') {
    const msHeader = headers.get('retry-after-ms');
    if (msHeader && /^\d+(?:\.\d+)?$/.test(msHeader.trim())) {
      const parsed = Math.round(Number(msHeader.trim()));
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    const retryAfterHeader = headers.get('retry-after')?.trim();
    if (retryAfterHeader) {
      if (/^\d+(?:\.\d+)?$/.test(retryAfterHeader)) {
        const parsedMs = Math.round(Number(retryAfterHeader) * 1000);
        if (Number.isFinite(parsedMs) && parsedMs > 0) {
          return parsedMs;
        }
      }
      const dateMs = Date.parse(retryAfterHeader);
      if (Number.isFinite(dateMs)) {
        const delta = dateMs - Date.now();
        if (delta > 0) {
          return delta;
        }
      }
    }
  }

  // 2. Check structured retryDelay string (e.g. "retryDelay":"3600s") only if present in message.
  const message = err instanceof Error ? err.message : '';
  const delayMatch = /retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i.exec(message);
  if (delayMatch) {
    const parsedMs = Math.round(Number(delayMatch[1]) * 1000);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return parsedMs;
    }
  }

  return null;
}

const HARD_QUOTA_PATTERN =
  /per.?day|daily.?quota|daily.?limit|GenerateRequestsPerDay|FreeTier.*PerDay|quota.?exceeded.*day|insufficient.?quota|billing.?account|limit:\s*0\b/i;

/**
 * Classifies upstream AI errors without leaking prompts, keys, or response bodies.
 * Marks only recoverable model/availability/quota/transient errors as retryable;
 * permanent auth, permission, invalid-input, and configuration errors never retry.
 * Distinguishes hard quota exhaustion from transient rate limits and overloads.
 */
export function classifyAiError(err: unknown): ClassifiedAiError {
  const message = err instanceof Error ? err.message : '';
  const errorName = err instanceof Error ? err.name : '';
  const statusCode =
    err && typeof err === 'object' && 'status' in err && typeof err.status === 'number'
      ? err.status
      : err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : null;
  const retryAfterMs = parseRetryAfterMs(err);

  // Non-retryable permanent errors (check first so e.g. 401/403/400 never trigger fallback).
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|UNAUTHENTICATED|invalid api key/i.test(message)
  ) {
    return {
      status: 'failed',
      code: 'AUTH_ERROR',
      retryable: false,
      quotaKind: 'none',
      retryAfterMs: null,
      httpStatus: statusCode,
    };
  }
  if (
    statusCode === 400 ||
    /INVALID_ARGUMENT|bad request|invalid prompt|invalid config/i.test(message)
  ) {
    return {
      status: 'failed',
      code: 'INVALID_REQUEST',
      retryable: false,
      quotaKind: 'none',
      retryAfterMs: null,
      httpStatus: statusCode,
    };
  }
  if (message === 'AI_EMPTY_OUTPUT') {
    return {
      status: 'failed',
      code: 'AI_EMPTY_OUTPUT',
      retryable: false,
      quotaKind: 'none',
      retryAfterMs: null,
      httpStatus: statusCode,
    };
  }

  // Recoverable / retryable errors eligible for bounded sequential model fallback.
  if (
    message === 'AI_TIMEOUT' ||
    errorName === 'ContinuationInterruptedError' ||
    errorName === 'APIConnectionTimeoutError' ||
    errorName === 'AbortError' ||
    errorName === 'TimeoutError' ||
    statusCode === 408 ||
    /timeout|DEADLINE_EXCEEDED|ETIMEDOUT/i.test(message)
  ) {
    return {
      status: 'timeout',
      code: 'AI_TIMEOUT',
      retryable: true,
      quotaKind: 'none',
      retryAfterMs: null,
      httpStatus: statusCode,
    };
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit|429/i.test(message)) {
    const isHardQuota = HARD_QUOTA_PATTERN.test(message);
    return {
      status: 'quota_error',
      code: isHardQuota ? 'QUOTA_EXHAUSTED_HARD' : 'RESOURCE_EXHAUSTED',
      retryable: true,
      quotaKind: isHardQuota ? 'hard_quota' : 'rate_limit',
      retryAfterMs,
      httpStatus: statusCode,
    };
  }
  if (statusCode === 404 || /NOT_FOUND|model.*unavailable|model.*not found/i.test(message)) {
    return {
      status: 'failed',
      code: 'MODEL_NOT_FOUND',
      retryable: true,
      quotaKind: 'none',
      retryAfterMs: null,
      httpStatus: statusCode,
    };
  }
  if (
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    /UNAVAILABLE|OVERLOADED|INTERNAL|ECONNRESET|fetch failed|temporarily unavailable/i.test(message)
  ) {
    return {
      status: 'failed',
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      quotaKind: 'none',
      retryAfterMs,
      httpStatus: statusCode,
    };
  }

  return {
    status: 'failed',
    code: 'AI_ERROR',
    retryable: false,
    quotaKind: 'none',
    retryAfterMs: null,
    httpStatus: statusCode,
  };
}

function readTokenCount(usage: unknown, key: string): number | null {
  if (!usage || typeof usage !== 'object' || !(key in usage)) {
    return null;
  }
  const value = (usage as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

/**
 * Creates a server-side Gemini generator using the @google/genai Interactions API
 * (`ai.interactions.create`) with `store: false`, model-appropriate generation_config,
 * strict timeout, hidden SDK retries disabled (`strategy: 'none'`), and real usage reporting.
 */
export function createGeminiTextGenerator(
  apiKey: string | undefined,
  model: string = DEFAULT_GEMINI_MODEL,
  defaultMaxOutputTokens?: number,
): AiTextGenerator | null {
  const cleanKey = apiKey?.trim();
  if (!cleanKey) {
    return null;
  }

  const resolvedModel = model.trim() || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({
    apiKey: cleanKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      retryOptions: { attempts: GEMINI_SDK_RETRY_CONFIG.apiClientAttempts },
    },
  });

  const generateTextWithUsage = async (request: AiGenerateRequest): Promise<AiGenerateResult> => {
    const timeoutMs = request.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
    const maxOutputTokens = request.maxOutputTokens ?? defaultMaxOutputTokens;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('AI_TIMEOUT'));
        }, timeoutMs);
      });

      const generationConfig = buildGeminiGenerationConfig(resolvedModel, maxOutputTokens);

      const interactionPromise = ai.interactions.create(
        {
          model: resolvedModel,
          input: request.prompt,
          system_instruction: request.systemInstruction,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          store: false,
        },
        {
          retries: GEMINI_SDK_RETRY_CONFIG.interactionsRetry,
          timeout_ms: timeoutMs,
        },
      );

      // Prevent late upstream rejections from becoming unhandled if timeoutPromise wins the race.
      interactionPromise.catch(() => undefined);

      const interaction = await Promise.race([interactionPromise, timeoutPromise]);
      const text =
        typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!text) {
        throw new Error('AI_EMPTY_OUTPUT');
      }
      const usage = (interaction as { usage?: unknown }).usage;
      return {
        text,
        inputTokens: readTokenCount(usage, 'total_input_tokens'),
        outputTokens: readTokenCount(usage, 'total_output_tokens'),
        thoughtTokens: readTokenCount(usage, 'total_thought_tokens'),
      };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  };

  return {
    model: resolvedModel,
    generateTextWithUsage,
    async generateText(request: AiGenerateRequest): Promise<string> {
      const res = await generateTextWithUsage(request);
      return res.text;
    },
  };
}
