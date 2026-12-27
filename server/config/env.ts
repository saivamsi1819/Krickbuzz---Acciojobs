/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AI_COMMENTARY_MAX_OUTPUT_TOKENS,
  AI_DEFAULT_MAX_COMMENTARY_PER_MATCH,
  AI_DEFAULT_MAX_DAILY_COMMENTARY_REQUESTS,
  AI_DEFAULT_MAX_DAILY_QA_REQUESTS,
  AI_DEFAULT_MAX_DAILY_REQUESTS,
  AI_DEFAULT_MAX_FALLBACK_ATTEMPTS,
  AI_DEFAULT_MAX_QA_PER_MATCH,
  AI_DEFAULT_MIN_INTERVAL_MS,
  AI_DEFAULT_OVER_SUMMARIES_ENABLED,
  AI_MAX_FALLBACK_ATTEMPTS_LIMIT,
  AI_QA_MAX_OUTPUT_TOKENS,
  DEFAULT_GEMINI_COMMENTARY_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_QA_FALLBACK_MODELS,
  DEFAULT_GEMINI_QA_MODEL,
  DEMO_MATCH_ID,
} from '../../shared/constants.ts';

export type NodeEnv = 'development' | 'test' | 'production';

export const MIN_JWT_SECRET_LENGTH = 32;

export interface AiPolicyConfig {
  readonly commentaryEnabled: boolean;
  readonly overSummariesEnabled: boolean;
  readonly maxCommentaryPerMatch: number;
  readonly maxQaPerMatch: number;
  readonly maxDailyRequests: number;
  readonly maxDailyCommentaryRequests: number;
  readonly maxDailyQaRequests: number;
  readonly minIntervalMs: number;
  readonly commentaryMaxOutputTokens: number;
  readonly qaMaxOutputTokens: number;
  readonly maxFallbackAttempts: number;
}

export interface ServerEnv {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly appUrl: string | undefined;
  readonly databaseUrl: string | undefined;
  readonly databaseSsl: boolean | 'auto';
  readonly databaseSslCa: string | undefined;
  readonly databaseSslCaPath: string | undefined;
  readonly databaseSslRejectUnauthorized: boolean;
  readonly redisUrl: string | undefined;
  readonly jwtSecret: string | undefined;
  readonly jwtExpiresIn: string;
  readonly geminiApiKey: string | undefined;
  readonly geminiModel: string;
  readonly geminiCommentaryModel: string;
  readonly geminiCommentaryFallbackModels: readonly string[];
  readonly geminiQaModel: string;
  readonly geminiQaFallbackModels: readonly string[];
  readonly aiPolicy: AiPolicyConfig;
  readonly demoMatchId: string;
}

function parseNodeEnv(raw: string | undefined): NodeEnv {
  if (raw === 'production' || raw === 'test' || raw === 'development') {
    return raw;
  }
  return 'development';
}

function parsePort(raw: string | undefined): number {
  if (!raw) {
    return 3000;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error('Invalid PORT value. Must be an integer between 1 and 65535.');
  }
  return parsed;
}

function parseDatabaseSsl(raw: string | undefined): boolean | 'auto' {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized || normalized === 'auto') {
    return 'auto';
  }
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new Error('Invalid DATABASE_SSL value. Use "true", "false", or "auto".');
}

function parseStrictBoolean(raw: string | undefined, varName: string, defaultValue: boolean): boolean {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) {
    return defaultValue;
  }
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new Error(`Invalid ${varName} value. Use "true" or "false".`);
}

function parseNonNegativeInt(
  raw: string | undefined,
  varName: string,
  defaultValue: number,
  maxValue = 1_000_000,
): number {
  const normalized = raw?.trim();
  if (!normalized) {
    return defaultValue;
  }
  if (!/^\d+$/.test(normalized)) {
    throw new Error(`Invalid ${varName} value. Expected a non-negative integer.`);
  }
  const parsed = Number.parseInt(normalized, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > maxValue) {
    throw new Error(`Invalid ${varName} value. Must be between 0 and ${maxValue}.`);
  }
  return parsed;
}

function cleanOptional(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

const SAFE_MODEL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

/**
 * Validates a single configured Gemini model ID without ever assuming live availability.
 * Rejects comma-separated lists in primary model variables, whitespace, and unsafe characters.
 */
export function parseGeminiModelId(
  raw: string | undefined,
  varName: string,
): string | undefined {
  const cleaned = cleanOptional(raw);
  if (!cleaned) {
    return undefined;
  }
  if (!SAFE_MODEL_ID_PATTERN.test(cleaned)) {
    throw new Error(
      `Invalid ${varName} value. Expected a single model ID using letters, digits, ".", "_", or "-".`,
    );
  }
  return cleaned;
}

/**
 * Parses and validates a comma-separated list of fallback Gemini model IDs.
 * Deduplicates entries and omits any entry matching primaryModel so no model is retried immediately against itself.
 */
export function parseGeminiFallbackModelList(
  raw: string | undefined,
  varName: string,
  primaryModel?: string,
): string[] {
  const cleaned = cleanOptional(raw);
  if (!cleaned) {
    return [];
  }
  const seen = new Set<string>();
  if (primaryModel) {
    seen.add(primaryModel);
  }
  const result: string[] = [];
  for (const part of cleaned.split(',')) {
    const token = part.trim();
    if (!token) {
      continue;
    }
    if (!SAFE_MODEL_ID_PATTERN.test(token)) {
      throw new Error(
        `Invalid ${varName} entry. Each comma-separated item must be a valid model ID using letters, digits, ".", "_", or "-".`,
      );
    }
    if (!seen.has(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

/**
 * Validates REDIS_URL format without ever echoing the raw URL or credentials.
 */
export function validateRedisUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid REDIS_URL format. Expected a redis:// or rediss:// connection URL.');
  }
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('Invalid REDIS_URL protocol. Expected redis:// or rediss://.');
  }
  if (!parsed.hostname) {
    throw new Error('Invalid REDIS_URL format. Hostname is required.');
  }
  return trimmed;
}

const PEM_CERT_BLOCK_PATTERN =
  /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;

/**
 * Normalizes PEM CA certificate input so values whose newlines were flattened
 * into spaces (or stored with literal "\\n" escapes) parse cleanly in OpenSSL
 * and Node crypto.X509Certificate. Never weakens TLS verification or logs cert content.
 */
export function normalizePemCertificate(raw: string): string {
  const withNewlines = raw.replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim();
  const blocks: string[] = [];

  for (const match of withNewlines.matchAll(PEM_CERT_BLOCK_PATTERN)) {
    const compactBody = match[1].replace(/\s+/g, '');
    if (!compactBody || /[^A-Za-z0-9+/=]/.test(compactBody)) {
      throw new Error('Invalid DATABASE_SSL_CA certificate format.');
    }
    const wrapped = compactBody.match(/.{1,64}/g)?.join('\n') ?? '';
    blocks.push(`-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`);
  }

  if (blocks.length === 0) {
    throw new Error('Invalid DATABASE_SSL_CA value. Expected PEM certificate block.');
  }

  return `${blocks.join('\n')}\n`;
}

export function loadServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const rawCa = cleanOptional(source.DATABASE_SSL_CA);
  const rawRedisUrl = cleanOptional(source.REDIS_URL);
  const legacyGeminiModel = parseGeminiModelId(source.GEMINI_MODEL, 'GEMINI_MODEL');
  const geminiModel = legacyGeminiModel ?? DEFAULT_GEMINI_MODEL;
  const geminiCommentaryModel =
    parseGeminiModelId(source.GEMINI_COMMENTARY_MODEL, 'GEMINI_COMMENTARY_MODEL') ??
    legacyGeminiModel ??
    DEFAULT_GEMINI_COMMENTARY_MODEL;
  const geminiQaModel =
    parseGeminiModelId(source.GEMINI_QA_MODEL, 'GEMINI_QA_MODEL') ??
    legacyGeminiModel ??
    DEFAULT_GEMINI_QA_MODEL;
  const geminiCommentaryFallbackModels = parseGeminiFallbackModelList(
    source.GEMINI_COMMENTARY_FALLBACK_MODELS,
    'GEMINI_COMMENTARY_FALLBACK_MODELS',
    geminiCommentaryModel,
  );
  const explicitQaFallbacks = cleanOptional(source.GEMINI_QA_FALLBACK_MODELS);
  const geminiQaFallbackModels = explicitQaFallbacks
    ? parseGeminiFallbackModelList(
        explicitQaFallbacks,
        'GEMINI_QA_FALLBACK_MODELS',
        geminiQaModel,
      )
    : DEFAULT_GEMINI_QA_FALLBACK_MODELS.filter((m) => m !== geminiQaModel);

  const aiPolicy: AiPolicyConfig = {
    commentaryEnabled: parseStrictBoolean(source.AI_COMMENTARY_ENABLED, 'AI_COMMENTARY_ENABLED', true),
    overSummariesEnabled: parseStrictBoolean(
      source.AI_OVER_SUMMARIES_ENABLED,
      'AI_OVER_SUMMARIES_ENABLED',
      AI_DEFAULT_OVER_SUMMARIES_ENABLED,
    ),
    maxCommentaryPerMatch: parseNonNegativeInt(
      source.AI_MAX_COMMENTARY_PER_MATCH,
      'AI_MAX_COMMENTARY_PER_MATCH',
      AI_DEFAULT_MAX_COMMENTARY_PER_MATCH,
      500,
    ),
    maxQaPerMatch: parseNonNegativeInt(
      source.AI_MAX_QA_PER_MATCH,
      'AI_MAX_QA_PER_MATCH',
      AI_DEFAULT_MAX_QA_PER_MATCH,
      500,
    ),
    maxDailyRequests: parseNonNegativeInt(
      source.AI_MAX_DAILY_REQUESTS,
      'AI_MAX_DAILY_REQUESTS',
      AI_DEFAULT_MAX_DAILY_REQUESTS,
      50_000,
    ),
    maxDailyCommentaryRequests: parseNonNegativeInt(
      source.AI_MAX_DAILY_COMMENTARY_REQUESTS,
      'AI_MAX_DAILY_COMMENTARY_REQUESTS',
      AI_DEFAULT_MAX_DAILY_COMMENTARY_REQUESTS,
      50_000,
    ),
    maxDailyQaRequests: parseNonNegativeInt(
      source.AI_MAX_DAILY_QA_REQUESTS,
      'AI_MAX_DAILY_QA_REQUESTS',
      AI_DEFAULT_MAX_DAILY_QA_REQUESTS,
      50_000,
    ),
    minIntervalMs: parseNonNegativeInt(
      source.AI_MIN_INTERVAL_MS,
      'AI_MIN_INTERVAL_MS',
      AI_DEFAULT_MIN_INTERVAL_MS,
      300_000,
    ),
    commentaryMaxOutputTokens: parseNonNegativeInt(
      source.AI_COMMENTARY_MAX_OUTPUT_TOKENS,
      'AI_COMMENTARY_MAX_OUTPUT_TOKENS',
      AI_COMMENTARY_MAX_OUTPUT_TOKENS,
      1024,
    ),
    qaMaxOutputTokens: parseNonNegativeInt(
      source.AI_QA_MAX_OUTPUT_TOKENS,
      'AI_QA_MAX_OUTPUT_TOKENS',
      AI_QA_MAX_OUTPUT_TOKENS,
      2048,
    ),
    maxFallbackAttempts: parseNonNegativeInt(
      source.AI_MAX_FALLBACK_ATTEMPTS,
      'AI_MAX_FALLBACK_ATTEMPTS',
      AI_DEFAULT_MAX_FALLBACK_ATTEMPTS,
      AI_MAX_FALLBACK_ATTEMPTS_LIMIT,
    ),
  };

  return {
    nodeEnv: parseNodeEnv(source.NODE_ENV),
    port: parsePort(source.PORT),
    appUrl: cleanOptional(source.APP_URL),
    databaseUrl: cleanOptional(source.DATABASE_URL),
    databaseSsl: parseDatabaseSsl(source.DATABASE_SSL),
    databaseSslCa: rawCa ? normalizePemCertificate(rawCa) : undefined,
    databaseSslCaPath: cleanOptional(source.DATABASE_SSL_CA_PATH),
    databaseSslRejectUnauthorized: parseStrictBoolean(
      source.DATABASE_SSL_REJECT_UNAUTHORIZED,
      'DATABASE_SSL_REJECT_UNAUTHORIZED',
      true,
    ),
    redisUrl: rawRedisUrl ? validateRedisUrl(rawRedisUrl) : undefined,
    jwtSecret: cleanOptional(source.JWT_SECRET),
    jwtExpiresIn: cleanOptional(source.JWT_EXPIRES_IN) ?? '24h',
    geminiApiKey: cleanOptional(source.GEMINI_API_KEY),
    geminiModel,
    geminiCommentaryModel,
    geminiCommentaryFallbackModels,
    geminiQaModel,
    geminiQaFallbackModels,
    aiPolicy,
    demoMatchId: cleanOptional(source.DEMO_MATCH_ID) ?? DEMO_MATCH_ID,
  };
}

export function isRedisConfigured(env: Pick<ServerEnv, 'redisUrl'>): boolean {
  return Boolean(env.redisUrl);
}

/**
 * Returns the validated REDIS_URL or throws a credential-free configuration error.
 */
export function requireRedisUrl(env: Pick<ServerEnv, 'redisUrl'>): string {
  if (!env.redisUrl) {
    throw new Error(
      'REDIS_URL is not configured. Set a Redis-compatible connection URL (e.g., Render Key Value Free) in your server environment.',
    );
  }
  return validateRedisUrl(env.redisUrl);
}

/**
 * Validates and returns the server JWT signing secret.
 * Never falls back to a hardcoded string or weak secret.
 */
export function requireJwtSecret(env: Pick<ServerEnv, 'jwtSecret'>): string {
  const secret = env.jwtSecret;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured. Set a strong secret in your server environment.');
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET is too weak. Minimum length is ${MIN_JWT_SECRET_LENGTH} characters.`);
  }
  return secret;
}
