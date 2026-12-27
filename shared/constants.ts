/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** Authoritative match identifier prefix for the continuous demo match. */
export const DEMO_MATCH_ID = 'demo' as const;

/** Maximum number of completed demo matches permanently retained alongside the active demo match. */
export const MAX_RETAINED_COMPLETED_DEMO_MATCHES = 2 as const;

/** Target simulator cadence in milliseconds. */
export const DELIVERY_INTERVAL_MS = 3000;

/** WebSocket endpoint path shared with the HTTP origin. */
export const WS_PATH = '/ws' as const;

/** Current project implementation stage. */
export const PROJECT_STAGE = 4 as const;

/** Default overs per innings for simulated matches. */
export const DEFAULT_FORMAT_OVERS = 20;

/** Maximum deliveries returned in a single GET /api/matches/:id/balls response. */
export const MAX_BALLS_PAGE_LIMIT = 500;

/** Maximum live events buffered per WebSocket client during replay mode. */
export const MAX_WS_REPLAY_BUFFER = 500;

/** Slow-client send queue limit (bytes) before disconnecting the stalled socket. */
export const MAX_WS_BUFFERED_BYTES = 1024 * 1024;

/** Allowed user roles. Public signup always assigns 'fan'. */
export const USER_ROLES = ['fan', 'admin'] as const;

/** Supported over-scoring prediction buckets. */
export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;

/** Points awarded for a winning over prediction. */
export const PREDICTION_WIN_POINTS = 10;

/** Fan chat validation limits. */
export const CHAT_MAX_MESSAGE_LENGTH = 300;
export const CHAT_DEFAULT_PAGE_LIMIT = 50;
export const CHAT_MAX_PAGE_LIMIT = 100;

/** Fan chat per-user rate limit (max messages per rolling window). */
export const CHAT_RATE_LIMIT_MAX_MESSAGES = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;
export const CHAT_RATE_LIMIT_MIN_INTERVAL_MS = 1_000;

/** Stage 4 AI defaults, model routing, and free-tier quota budgets (server-only). */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite' as const;
export const DEFAULT_GEMINI_COMMENTARY_MODEL = 'gemini-3.5-flash-lite' as const;
export const DEFAULT_GEMINI_QA_MODEL = 'gemini-3.5-flash-lite' as const;
export const DEFAULT_GEMINI_QA_FALLBACK_MODELS: readonly string[] = [
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
];
export const AI_REQUEST_TIMEOUT_MS = 8_000;
export const AI_COMMENTARY_MAX_LENGTH = 500;
export const AI_COMMENTARY_MAX_OUTPUT_TOKENS = 96;
export const AI_QA_MAX_OUTPUT_TOKENS = 256;
export const AI_QA_MAX_QUESTION_LENGTH = 240;
export const AI_QA_RATE_LIMIT_MAX_REQUESTS = 5;
export const AI_QA_RATE_LIMIT_WINDOW_MS = 30_000;
export const AI_QA_CACHE_TTL_MS = 5 * 60_000;
export const AI_DEFAULT_MAX_COMMENTARY_PER_MATCH = 30;
export const AI_DEFAULT_MAX_QA_PER_MATCH = 15;
export const AI_DEFAULT_MAX_DAILY_REQUESTS = 400;
export const AI_DEFAULT_MAX_DAILY_COMMENTARY_REQUESTS = 100;
export const AI_DEFAULT_MAX_DAILY_QA_REQUESTS = 200;
export const AI_DEFAULT_MIN_INTERVAL_MS = 10_000;
export const AI_DEFAULT_OVER_SUMMARIES_ENABLED = false;
export const AI_DEFAULT_MAX_FALLBACK_ATTEMPTS = 2;
export const AI_MAX_FALLBACK_ATTEMPTS_LIMIT = 5;
export const AI_MILESTONE_THRESHOLDS = [50, 100, 150] as const;

/** Redis Pub/Sub channel prefix for committed delivery broadcasts. */
export const REDIS_BALL_CHANNEL_PREFIX = 'krikbuzz:match:ball:' as const;

/** Redis Pub/Sub pattern matching all match delivery channels. */
export const REDIS_BALL_CHANNEL_PATTERN = 'krikbuzz:match:ball:*' as const;

/** Redis Pub/Sub channel prefix for persisted chat message broadcasts. */
export const REDIS_CHAT_CHANNEL_PREFIX = 'krikbuzz:match:chat:' as const;

/** Redis Pub/Sub pattern matching all match chat channels. */
export const REDIS_CHAT_CHANNEL_PATTERN = 'krikbuzz:match:chat:*' as const;

/** Redis Pub/Sub channel prefix for settled prediction notifications. */
export const REDIS_PREDICTION_CHANNEL_PREFIX = 'krikbuzz:match:prediction:' as const;

/** Redis Pub/Sub pattern matching all match prediction channels. */
export const REDIS_PREDICTION_CHANNEL_PATTERN = 'krikbuzz:match:prediction:*' as const;

/** Redis Pub/Sub channel prefix for generated commentary broadcasts. */
export const REDIS_COMMENTARY_CHANNEL_PREFIX = 'krikbuzz:match:commentary:' as const;

/** Redis Pub/Sub pattern matching all match commentary channels. */
export const REDIS_COMMENTARY_CHANNEL_PATTERN = 'krikbuzz:match:commentary:*' as const;

/** Redis Pub/Sub channel notifying instances when a new demo match replaces the previous one. */
export const REDIS_DEMO_RESET_CHANNEL = 'krikbuzz:demo:reset' as const;

/** Redis Pub/Sub channel notifying instances when a completed demo match rotates to the next live match. */
export const REDIS_DEMO_ROTATED_CHANNEL = 'krikbuzz:demo:rotated' as const;
