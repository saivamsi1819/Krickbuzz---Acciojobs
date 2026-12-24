/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import pg from 'pg';
import type { ServerEnv } from '../config/env.ts';

const { Pool } = pg;

let poolInstance: pg.Pool | null = null;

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

export function isDatabaseConfigured(env: Pick<ServerEnv, 'databaseUrl'>): boolean {
  return Boolean(env.databaseUrl);
}

/**
 * Returns the lazy singleton PostgreSQL connection pool for backend-only access.
 * Pool size is kept conservative for Supabase Free tier connection limits.
 */
export function getPool(env: Pick<ServerEnv, 'databaseUrl' | 'databaseSsl'>): pg.Pool {
  if (poolInstance) {
    return poolInstance;
  }
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL is not configured. Set it in your server environment.');
  }

  const useSsl = shouldUseSsl(env.databaseUrl, env.databaseSsl);

  poolInstance = new Pool({
    connectionString: env.databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  });

  poolInstance.on('error', (error: Error) => {
    console.error('[db] Unexpected idle client error:', error.message);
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
