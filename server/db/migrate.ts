/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { loadServerEnv } from '../config/env.ts';
import { closePool, getPool, sanitizeDbError } from './pool.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, 'migrations');
const MIGRATION_LOCK_ID = 4815162342;

export interface MigrationResult {
  readonly applied: string[];
  readonly skipped: string[];
}

function listSqlMigrationFiles(migrationsDir: string): string[] {
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }
  return fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_[a-z0-9_]+\.sql$/i.test(name))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Runs unapplied versioned SQL migrations sequentially, each inside its own
 * transaction, guarded by a PostgreSQL advisory lock.
 */
export async function runMigrations(
  pool: pg.Pool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationResult> {
  const files = listSqlMigrationFiles(migrationsDir);
  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

    // Ensure tracking table exists before checking applied versions.
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');

    const existingRes = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations ORDER BY version ASC',
    );
    const alreadyApplied = new Set(existingRes.rows.map((row) => row.version));

    for (const fileName of files) {
      if (alreadyApplied.has(fileName)) {
        skipped.push(fileName);
        continue;
      }

      const fullPath = path.resolve(migrationsDir, fileName);
      if (!fullPath.startsWith(path.resolve(migrationsDir) + path.sep)) {
        throw new Error(`Invalid migration path rejected: ${fileName}`);
      }

      const sql = fs.readFileSync(fullPath, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (version) VALUES ($1)',
          [fileName],
        );
        await client.query('COMMIT');
        applied.push(fileName);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }

    return { applied, skipped };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}

async function main(): Promise<void> {
  const env = loadServerEnv();
  const pool = getPool(env);
  try {
    const result = await runMigrations(pool);
    console.log(
      `[migrate] Done. Applied: ${result.applied.length} (${result.applied.join(', ') || 'none'}), Skipped: ${result.skipped.length}`,
    );
  } catch (err) {
    const safe = sanitizeDbError(err);
    console.error(`[migrate] Failed (${safe.code}: ${safe.category})`);
    process.exitCode = 1;
  } finally {
    await closePool().catch(() => {});
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  void main();
}
