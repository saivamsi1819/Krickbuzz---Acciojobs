/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import pg from 'pg';
import type { ServerEnv } from '../config/env.ts';

const { Pool } = pg;

let poolInstance: pg.Pool | null = null;

export interface SanitizedDbError {
  readonly code: string;
  readonly category: string;
}

/**
 * Maps PostgreSQL / network errors to safe categories without leaking
 * connection strings, hostnames, usernames, or credentials.
 */
export function sanitizeDbError(err: unknown): SanitizedDbError {
  const record = typeof err === 'object' && err !== null ? (err as { code?: unknown; message?: unknown }) : {};
  const code = typeof record.code === 'string' ? record.code : 'UNKNOWN';
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';

  if (code === '28P01' || code === '28000') {
    return { code, category: 'authentication_failed' };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { code, category: 'dns_resolution_failed' };
  }
  if (code === 'ECONNREFUSED') {
    return { code, category: 'connection_refused' };
  }
  if (code === 'ETIMEDOUT' || msg.includes('timeout')) {
    return { code, category: 'connection_timeout' };
  }
  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    msg.includes('certificate') ||
    msg.includes('ssl') ||
    msg.includes('tls')
  ) {
    return { code, category: 'tls_certificate_verification_failed' };
  }
  if (code === '23505') {
    return { code, category: 'unique_violation' };
  }
  if (code === '23503') {
    return { code, category: 'foreign_key_violation' };
  }
  if (code === '23514') {
    return { code, category: 'check_violation' };
  }
  if (code === '42P01') {
    return { code, category: 'undefined_table' };
  }
  if (code === '42703') {
    return { code, category: 'undefined_column' };
  }
  if (code === '42P10') {
    return { code, category: 'invalid_conflict_target' };
  }
  if (code === '42501') {
    return { code, category: 'insufficient_privilege' };
  }
  return { code, category: 'database_error' };
}

function shouldUseSsl(connectionString: string, setting: boolean | 'auto'): boolean {
  if (typeof setting === 'boolean') {
    return setting;
  }
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';
  } catch {
    return true;
  }
}

function loadCaCertificate(
  env: Pick<ServerEnv, 'databaseSslCa' | 'databaseSslCaPath'>,
): string | undefined {
  if (env.databaseSslCa) {
    return env.databaseSslCa;
  }
  if (env.databaseSslCaPath) {
    return fs.readFileSync(env.databaseSslCaPath, 'utf8');
  }
  return undefined;
}

export function isDatabaseConfigured(env: Pick<ServerEnv, 'databaseUrl'>): boolean {
  return Boolean(env.databaseUrl);
}

export type PoolEnvConfig = Pick<
  ServerEnv,
  'databaseUrl' | 'databaseSsl' | 'databaseSslCa' | 'databaseSslCaPath' | 'databaseSslRejectUnauthorized'
>;

/**
 * Builds SSL options for PostgreSQL. Defaults strictly to certificate verification
 * (rejectUnauthorized: true). For Supabase, provide the official Supabase Root 2021 CA
 * via DATABASE_SSL_CA or DATABASE_SSL_CA_PATH rather than disabling verification.
 */
export function buildSslConfig(
  connectionString: string,
  env: PoolEnvConfig,
): pg.PoolConfig['ssl'] {
  if (!shouldUseSsl(connectionString, env.databaseSsl)) {
    return false;
  }
  const ca = loadCaCertificate(env);
  return {
    rejectUnauthorized: env.databaseSslRejectUnauthorized,
    ...(ca ? { ca } : {}),
  };
}

/**
 * Returns the lazy singleton PostgreSQL connection pool for backend-only access.
 * Pool size is kept conservative for Supabase Free tier connection limits.
 */
export function getPool(env: PoolEnvConfig): pg.Pool {
  if (poolInstance) {
    return poolInstance;
  }
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not configured. Set it in your server environment.');
  }

  poolInstance = new Pool({
    connectionString: env.databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: buildSslConfig(env.databaseUrl, env),
  });

  poolInstance.on('error', (error: Error) => {
    const safe = sanitizeDbError(error);
    console.error(`[db] Unexpected idle client error (${safe.code}: ${safe.category})`);
  });

  return poolInstance;
}

export async function closePool(): Promise<void> {
  if (!poolInstance) {
    return;
  }
  const activePool = poolInstance;
  poolInstance = null;
  await activePool.end();
}
