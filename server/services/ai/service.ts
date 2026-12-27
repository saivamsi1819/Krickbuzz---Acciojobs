/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import {
  AI_COMMENTARY_MAX_LENGTH,
  AI_COMMENTARY_MAX_OUTPUT_TOKENS,
  AI_QA_MAX_OUTPUT_TOKENS,
  AI_QA_MAX_QUESTION_LENGTH,
} from '../../../shared/constants.ts';
import type {
  CommentarySource,
  DeliveryRecord,
  MatchQaResponse,
  MatchSnapshot,
} from '../../../shared/contracts.ts';
import type { AiPolicyConfig } from '../../config/env.ts';
import type { AiModelAvailabilityTracker } from './availability.ts';
import { recordAiFallback } from './budget.ts';
import type { AiTextGenerator } from './client.ts';
import {
  executeWithModelFallback,
} from './router.ts';
import type {
  AiModelGeneratorResolver,
  AiModelRouteConfig,
} from './router.ts';
import {
  buildGreetingResponse,
  buildOutOfScopeResponse,
  classifyQaQuestion,
} from './classifier.ts';
import type { QaQuestionCategory } from './classifier.ts';
import {
  answerQuestionDeterministically,
  buildUnavailableAiFallbackAnswer,
  buildUnavailableGeneralCricketFallbackAnswer,
  generateFallbackCommentary,
} from './fallback.ts';
import type { MatchQaContext } from './fallback.ts';
import type { CommentaryEventType } from './policy.ts';
import {
  buildCommentaryPrompt,
  buildGeneralCricketQaPrompt,
  buildMatchQaPrompt,
  COMMENTARY_SYSTEM_INSTRUCTION,
  CRICKET_GENERAL_SYSTEM_INSTRUCTION,
  MATCH_QA_SYSTEM_INSTRUCTION,
} from './prompts.ts';
import type { MatchQaCache } from './qaCache.ts';

const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export interface GeneratedCommentaryResult {
  readonly commentary: string;
  readonly source: CommentarySource;
  readonly model: string | null;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly thoughtTokens?: number | null;
}

export type QuestionValidationResult =
  | { readonly ok: true; readonly question: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Normalizes and validates user-supplied Match Q&A input. */
export function validateMatchQuestion(rawQuestion: unknown): QuestionValidationResult {
  if (typeof rawQuestion !== 'string') {
    return {
      ok: false,
      code: 'INVALID_QUESTION',
      message: 'Question must be a string.',
    };
  }
  if (CONTROL_CHAR_PATTERN.test(rawQuestion)) {
    return {
      ok: false,
      code: 'INVALID_QUESTION',
      message: 'Question contains unsupported control characters.',
    };
  }
  const normalized = rawQuestion.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  if (normalized.length === 0) {
    return {
      ok: false,
      code: 'INVALID_QUESTION',
      message: 'Question cannot be empty.',
    };
  }
  if (normalized.length > AI_QA_MAX_QUESTION_LENGTH) {
    return {
      ok: false,
      code: 'QUESTION_TOO_LONG',
      message: `Question cannot exceed ${AI_QA_MAX_QUESTION_LENGTH} characters.`,
    };
  }
  return { ok: true, question: normalized };
}

function sanitizeAiText(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

async function invokeGenerator(
  aiGenerator: AiTextGenerator,
  request: {
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
  },
): Promise<{
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtTokens: number | null;
}> {
  if (aiGenerator.generateTextWithUsage) {
    return aiGenerator.generateTextWithUsage(request);
  }
  const text = await aiGenerator.generateText(request);
  return { text, inputTokens: null, outputTokens: null, thoughtTokens: null };
}

/**
 * Generates commentary for a committed delivery using Gemini Flash-Lite when enabled,
 * transparently falling back to deterministic cricket commentary on missing key,
 * timeout, rate limit, or malformed/empty output.
 */
export async function generateCommentaryForDelivery(params: {
  match: MatchSnapshot;
  ball: DeliveryRecord;
  aiGenerator: AiTextGenerator | null;
  eventType?: CommentaryEventType;
  milestoneRuns?: number;
  maxOutputTokens?: number;
}): Promise<GeneratedCommentaryResult> {
  const { match, ball, aiGenerator } = params;
  if (!aiGenerator) {
    return {
      commentary: generateFallbackCommentary(match, ball),
      source: 'fallback',
      model: null,
    };
  }

  try {
    const generated = await invokeGenerator(aiGenerator, {
      systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
      prompt: buildCommentaryPrompt(match, ball, {
        eventType: params.eventType,
        milestoneRuns: params.milestoneRuns,
      }),
      maxOutputTokens: params.maxOutputTokens ?? AI_COMMENTARY_MAX_OUTPUT_TOKENS,
    });
    const sanitized = sanitizeAiText(generated.text, AI_COMMENTARY_MAX_LENGTH);
    if (!sanitized) {
      throw new Error('AI_EMPTY_OUTPUT');
    }
    return {
      commentary: sanitized,
      source: 'gemini',
      model: aiGenerator.model,
      inputTokens: generated.inputTokens,
      outputTokens: generated.outputTokens,
      thoughtTokens: generated.thoughtTokens,
    };
  } catch {
    return {
      commentary: generateFallbackCommentary(match, ball),
      source: 'fallback',
      model: null,
    };
  }
}

/**
 * Reserves budget atomically in PostgreSQL and generates an AI upgrade for an eligible
 * commentary event using the configured primary and fallback models sequentially.
 * Logs every Gemini attempt and never throws into the simulator.
 */
export async function generateBudgetedAiCommentaryUpgrade(params: {
  pool: pg.Pool;
  policy: AiPolicyConfig;
  match: MatchSnapshot;
  ball: DeliveryRecord;
  aiGenerator: AiTextGenerator | null;
  modelRoute?: AiModelRouteConfig;
  resolveGenerator?: AiModelGeneratorResolver;
  eventType: CommentaryEventType;
  priority: 'high' | 'standard';
  milestoneRuns?: number;
  availabilityTracker?: AiModelAvailabilityTracker;
  onDiagnostic?: (message: string) => void;
}): Promise<GeneratedCommentaryResult | null> {
  const {
    pool,
    policy,
    match,
    ball,
    aiGenerator,
    modelRoute,
    resolveGenerator,
    eventType,
    priority,
    milestoneRuns,
    availabilityTracker,
    onDiagnostic,
  } = params;

  const effectiveRoute: AiModelRouteConfig | null = modelRoute
    ? modelRoute
    : aiGenerator
      ? { primaryModel: aiGenerator.model, fallbackModels: [], maxFallbackAttempts: 0 }
      : null;
  const effectiveResolver: AiModelGeneratorResolver =
    resolveGenerator ??
    ((modelId) => (aiGenerator && aiGenerator.model === modelId ? aiGenerator : null));

  if (!effectiveRoute) {
    await recordAiFallback(pool, {
      feature: 'commentary',
      matchId: match.id,
      reason: 'missing_key',
    }).catch(() => undefined);
    return null;
  }

  const routed = await executeWithModelFallback({
    feature: 'commentary',
    matchId: match.id,
    route: effectiveRoute,
    pool,
    policy,
    eventKey: `commentary:${match.id}:${ball.seq}`,
    eventType,
    bypassMinInterval: priority === 'high',
    resolveGenerator: effectiveResolver,
    request: {
      systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
      prompt: buildCommentaryPrompt(match, ball, { eventType, milestoneRuns }),
      maxOutputTokens: policy.commentaryMaxOutputTokens,
    },
    sanitizeText: (raw) => sanitizeAiText(raw, AI_COMMENTARY_MAX_LENGTH),
    availabilityTracker,
    onDiagnostic,
  });

  if (routed.ok) {
    return {
      commentary: routed.text,
      source: 'gemini',
      model: routed.model,
      inputTokens: routed.inputTokens,
      outputTokens: routed.outputTokens,
      thoughtTokens: routed.thoughtTokens,
    };
  }

  if (routed.reason === 'missing_generator') {
    await recordAiFallback(pool, {
      feature: 'commentary',
      matchId: match.id,
      reason: 'missing_key',
    }).catch(() => undefined);
  } else if (routed.reason !== 'duplicate_event') {
    await recordAiFallback(pool, {
      feature: 'commentary',
      matchId: match.id,
      reason:
        routed.reason === 'rate_interval'
          ? 'rate_interval'
          : routed.reason === 'budget_exhausted'
            ? 'budget_exhausted'
            : routed.reason === 'budget_unavailable'
              ? 'ai_error'
              : routed.reason === 'quota_error'
                ? 'quota_error'
                : routed.reason === 'timeout'
                  ? 'ai_timeout'
                  : 'ai_error',
    }).catch(() => undefined);
  }
  return null;
}

export interface QaRequestTrace {
  category?: QaQuestionCategory;
  path: 'deterministic' | 'cache' | 'gemini' | 'fallback';
  budget: 'skipped' | 'reserved' | 'exhausted' | 'unavailable';
  model: string | null;
  geminiCalled: boolean;
  usedFallback: boolean;
  errorCode: string | null;
  httpStatus: number | null;
}

/**
 * Answers a validated Match Q&A question strictly grounded in the match's PostgreSQL data.
 * Uses zero Gemini quota for deterministic factual queries and state-matched cache hits;
 * checks shared PostgreSQL budget atomically before calling Gemini for open-ended queries.
 */
export async function answerMatchQuestion(params: {
  question: string;
  context: MatchQaContext;
  aiGenerator: AiTextGenerator | null;
  modelRoute?: AiModelRouteConfig;
  resolveGenerator?: AiModelGeneratorResolver;
  pool?: pg.Pool;
  policy?: AiPolicyConfig;
  qaCache?: MatchQaCache;
  availabilityTracker?: AiModelAvailabilityTracker;
  trace?: QaRequestTrace;
  onDiagnostic?: (message: string) => void;
}): Promise<MatchQaResponse> {
  const {
    question,
    context,
    aiGenerator,
    modelRoute,
    resolveGenerator,
    pool,
    policy,
    qaCache,
    availabilityTracker,
    trace,
    onDiagnostic,
  } = params;

  const category = classifyQaQuestion(question, context);
  if (trace) {
    trace.category = category;
  }

  // Pure greetings & out-of-scope redirects: deterministic, friendly, zero Gemini quota,
  // and NOT labelled as AI/Gemini-generated answers.
  if (category === 'GREETING' || category === 'OUT_OF_SCOPE') {
    if (trace) {
      trace.path = 'deterministic';
      trace.budget = 'skipped';
      trace.geminiCalled = false;
    }
    if (pool) {
      await recordAiFallback(pool, {
        feature: 'qa',
        matchId: context.match.id,
        reason: 'deterministic_qa',
      }).catch(() => undefined);
    }
    return {
      answer:
        category === 'GREETING'
          ? buildGreetingResponse(question)
          : buildOutOfScopeResponse(),
      source: 'fallback',
      groundedSeq: context.match.seq,
    };
  }

  // Live factual match questions check deterministic PostgreSQL lookups first.
  if (category === 'MATCH_FACTUAL') {
    const deterministic = answerQuestionDeterministically(question, context);
    if (deterministic !== null) {
      if (trace) {
        trace.path = 'deterministic';
        trace.budget = 'skipped';
        trace.geminiCalled = false;
      }
      if (pool) {
        await recordAiFallback(pool, {
          feature: 'qa',
          matchId: context.match.id,
          reason: 'deterministic_qa',
        }).catch(() => undefined);
      }
      return {
        answer: deterministic,
        source: 'fallback',
        groundedSeq: context.match.seq,
      };
    }
  }

  const isGeneralCricket = category === 'CRICKET_GENERAL';

  if (!isGeneralCricket && qaCache) {
    const cached = qaCache.get(context.match, question);
    if (cached) {
      if (trace) {
        trace.path = 'cache';
        trace.budget = 'skipped';
        trace.geminiCalled = false;
      }
      if (pool) {
        await recordAiFallback(pool, {
          feature: 'qa',
          matchId: context.match.id,
          reason: 'qa_cache_hit',
        }).catch(() => undefined);
      }
      return cached;
    }
  }

  const buildUnavailableAnswer = (
    reason: 'unavailable' | 'budget_exhausted' | 'budget_unavailable' | 'quota_error',
  ) =>
    isGeneralCricket
      ? buildUnavailableGeneralCricketFallbackAnswer(reason)
      : buildUnavailableAiFallbackAnswer(context, reason);

  const effectiveRoute: AiModelRouteConfig | null = modelRoute
    ? modelRoute
    : aiGenerator
      ? { primaryModel: aiGenerator.model, fallbackModels: [], maxFallbackAttempts: 0 }
      : null;
  const effectiveResolver: AiModelGeneratorResolver =
    resolveGenerator ??
    ((modelId) => (aiGenerator && aiGenerator.model === modelId ? aiGenerator : null));

  if (!effectiveRoute) {
    if (trace) {
      trace.path = 'fallback';
      trace.budget = 'skipped';
      trace.geminiCalled = false;
      trace.errorCode = 'MISSING_API_KEY';
    }
    if (pool) {
      await recordAiFallback(pool, {
        feature: 'qa',
        matchId: context.match.id,
        reason: 'missing_key',
      }).catch(() => undefined);
    }
    return {
      answer: buildUnavailableAnswer('unavailable'),
      source: 'fallback',
      groundedSeq: context.match.seq,
    };
  }

  const routed = await executeWithModelFallback({
    feature: 'qa',
    matchId: context.match.id,
    route: effectiveRoute,
    pool,
    policy,
    eventType: isGeneralCricket ? 'qa_general_cricket' : 'qa_open_ended',
    bypassMinInterval: true,
    resolveGenerator: effectiveResolver,
    request: {
      systemInstruction: isGeneralCricket
        ? CRICKET_GENERAL_SYSTEM_INSTRUCTION
        : MATCH_QA_SYSTEM_INSTRUCTION,
      prompt: isGeneralCricket
        ? buildGeneralCricketQaPrompt(question)
        : buildMatchQaPrompt(question, context),
      maxOutputTokens: policy?.qaMaxOutputTokens ?? AI_QA_MAX_OUTPUT_TOKENS,
    },
    sanitizeText: (raw) => sanitizeAiText(raw, 800),
    availabilityTracker,
    onDiagnostic,
  });

  if (routed.ok) {
    if (trace) {
      trace.path = 'gemini';
      trace.budget = pool && policy ? 'reserved' : 'skipped';
      trace.model = routed.model;
      trace.geminiCalled = true;
      trace.usedFallback = routed.usedFallback;
      trace.httpStatus = 200;
    }
    const response: MatchQaResponse = {
      answer: routed.text,
      source: 'gemini',
      groundedSeq: context.match.seq,
    };
    if (!isGeneralCricket) {
      qaCache?.set(context.match, question, response);
    }
    return response;
  }

  if (trace) {
    const lastAttempt = routed.attempts.at(-1);
    trace.path = 'fallback';
    trace.geminiCalled = routed.attempts.length > 0;
    trace.model = lastAttempt?.model ?? effectiveRoute.primaryModel;
    trace.usedFallback = routed.attempts.some((a) => a.isFallback);
    trace.errorCode = routed.lastErrorCode ?? routed.reason;
    trace.httpStatus = lastAttempt?.httpStatus ?? null;
    trace.budget =
      routed.reason === 'budget_exhausted'
        ? 'exhausted'
        : routed.reason === 'budget_unavailable'
          ? 'unavailable'
          : routed.attempts.length > 0 && pool && policy
            ? 'reserved'
            : 'skipped';
  }

  if (routed.reason === 'missing_generator') {
    if (pool) {
      await recordAiFallback(pool, {
        feature: 'qa',
        matchId: context.match.id,
        reason: 'missing_key',
      }).catch(() => undefined);
    }
    return {
      answer: buildUnavailableAnswer('unavailable'),
      source: 'fallback',
      groundedSeq: context.match.seq,
    };
  }

  if (routed.reason === 'budget_exhausted') {
    if (pool) {
      await recordAiFallback(pool, {
        feature: 'qa',
        matchId: context.match.id,
        reason: 'budget_exhausted',
      }).catch(() => undefined);
    }
    return {
      answer: buildUnavailableAnswer('budget_exhausted'),
      source: 'fallback',
      groundedSeq: context.match.seq,
    };
  }

  if (routed.reason === 'budget_unavailable') {
    if (pool) {
      await recordAiFallback(pool, {
        feature: 'qa',
        matchId: context.match.id,
        reason: 'ai_unavailable_qa',
      }).catch(() => undefined);
    }
    return {
      answer: buildUnavailableAnswer('budget_unavailable'),
      source: 'fallback',
      groundedSeq: context.match.seq,
    };
  }

  if (pool) {
    await recordAiFallback(pool, {
      feature: 'qa',
      matchId: context.match.id,
      reason:
        routed.reason === 'quota_error'
          ? 'quota_error'
          : routed.reason === 'timeout'
            ? 'ai_timeout'
            : 'ai_unavailable_qa',
    }).catch(() => undefined);
  }
  return {
    answer: buildUnavailableAnswer(
      routed.reason === 'quota_error' ? 'quota_error' : 'unavailable',
    ),
    source: 'fallback',
    groundedSeq: context.match.seq,
  };
}
