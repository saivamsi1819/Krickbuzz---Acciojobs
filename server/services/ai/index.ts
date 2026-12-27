/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export {
  finalizeAiRequest,
  getAiUsageStatus,
  recordAiFallback,
  reserveAiBudget,
} from './budget.ts';
export type {
  AiFallbackReason,
  AiFeature,
  AiRequestOutcomeStatus,
  BudgetReservationResult,
  FinalizeAiRequestInput,
  ReserveAiBudgetInput,
} from './budget.ts';

export {
  AI_HARD_QUOTA_COOLDOWN_THRESHOLD,
  AI_HARD_QUOTA_DEFAULT_COOLDOWN_MS,
  AI_MODEL_NOT_FOUND_COOLDOWN_MS,
  AI_MODEL_NOT_FOUND_COOLDOWN_THRESHOLD,
  AI_TRANSIENT_COOLDOWN_MS,
  AI_TRANSIENT_COOLDOWN_THRESHOLD,
  AiModelAvailabilityTracker,
} from './availability.ts';
export type { AiModelAvailabilityTrackerOptions } from './availability.ts';

export {
  buildGeminiGenerationConfig,
  classifyAiError,
  createGeminiTextGenerator,
  GEMINI_SDK_RETRY_CONFIG,
} from './client.ts';
export type {
  AiGenerateRequest,
  AiGenerateResult,
  AiQuotaKind,
  AiTextGenerator,
  ClassifiedAiError,
} from './client.ts';

export { buildModelCandidateSequence, executeWithModelFallback } from './router.ts';
export type {
  AiModelAttemptSummary,
  AiModelGeneratorResolver,
  AiModelRouteConfig,
  ExecuteModelRouterInput,
  ExecuteModelRouterResult,
} from './router.ts';

export {
  buildGreetingResponse,
  buildOutOfScopeResponse,
  classifyQaQuestion,
} from './classifier.ts';
export type { QaQuestionCategory } from './classifier.ts';

export {
  answerQuestionDeterministically,
  buildUnavailableAiFallbackAnswer,
  buildUnavailableGeneralCricketFallbackAnswer,
  generateFallbackCommentary,
} from './fallback.ts';
export type {
  BatterStatsSummary,
  BowlerStatsSummary,
  LastWicketSummary,
  MatchQaContext,
} from './fallback.ts';

export { detectMilestoneCrossed, evaluateCommentaryEligibility } from './policy.ts';
export type { CommentaryEligibility, CommentaryEventType } from './policy.ts';

export {
  buildCommentaryPrompt,
  buildGeneralCricketQaPrompt,
  buildMatchQaPrompt,
  COMMENTARY_SYSTEM_INSTRUCTION,
  CRICKET_GENERAL_SYSTEM_INSTRUCTION,
  MATCH_QA_SYSTEM_INSTRUCTION,
} from './prompts.ts';
export type { CommentaryPromptOptions } from './prompts.ts';

export {
  buildMatchStateFingerprint,
  MatchQaCache,
  normalizeQuestionForCache,
} from './qaCache.ts';

export { QaRateLimiter } from './rateLimit.ts';
export type { QaRateLimiterOptions, QaRateLimitResult } from './rateLimit.ts';

export {
  getBatterRunsInInnings,
  getMatchCommentary,
  getMatchQaContext,
  saveDeliveryCommentary,
  upgradeDeliveryCommentaryToGemini,
} from './repository.ts';
export type { SaveCommentaryInput } from './repository.ts';

export {
  answerMatchQuestion,
  generateBudgetedAiCommentaryUpgrade,
  generateCommentaryForDelivery,
  validateMatchQuestion,
} from './service.ts';
export type {
  GeneratedCommentaryResult,
  QaRequestTrace,
  QuestionValidationResult,
} from './service.ts';
