/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import { loadServerEnv } from '../config/env.ts';
import { closePool, getPool, sanitizeDbError } from '../db/pool.ts';
import { promoteUserToAdminByEmail } from './service.ts';

/**
 * Trusted one-time CLI tool to promote an existing registered user to 'admin'.
 * Usage: npm run admin:promote -- user@example.com
 *
 * Security safeguards:
 * - Never accessible over HTTP.
 * - Requires direct server environment access with DATABASE_URL.
 * - Updates only an already-registered email; does not create accounts or accept passwords.
 */
async function main(): Promise<void> {
  const emailArg = process.argv[2];
  if (!emailArg || emailArg.trim().length === 0) {
    console.error('[admin:promote] Usage: npm run admin:promote -- <existing-user-email>');
    process.exitCode = 1;
    return;
  }

  const env = loadServerEnv();
  const pool = getPool(env);
  try {
    const updated = await promoteUserToAdminByEmail(pool, emailArg);
    if (!updated) {
      console.error('[admin:promote] No user found matching that email address.');
      process.exitCode = 1;
      return;
    }
    console.log(`[admin:promote] User promoted successfully (id=${updated.id}, role=${updated.role}).`);
  } catch (err) {
    if (err instanceof Error && err.name === 'AppError') {
      console.error(`[admin:promote] Rejected: ${err.message}`);
    } else {
      const safe = sanitizeDbError(err);
      console.error(`[admin:promote] Failed (${safe.code}: ${safe.category})`);
    }
    process.exitCode = 1;
  } finally {
    await closePool().catch(() => {});
  }
}

void main();
