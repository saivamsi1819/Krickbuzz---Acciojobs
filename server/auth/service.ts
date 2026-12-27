/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type pg from 'pg';
import type { AuthResponse, PublicUser, UserRole } from '../../shared/contracts.ts';
import type { ServerEnv } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { signAccessToken } from './jwt.ts';
import { hashPassword, verifyPassword } from './password.ts';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date | string;
  updated_at: Date | string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_NAME_LENGTH = 100;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function toPublicUser(row: Omit<UserRow, 'password_hash'>): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

function validateEmail(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_EMAIL', 'Email must be a string.');
  }
  const email = normalizeEmail(raw);
  if (email.length < 3 || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new AppError(400, 'INVALID_EMAIL', 'Please provide a valid email address.');
  }
  return email;
}

function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_PASSWORD', 'Password must be a string.');
  }
  if (raw.length < MIN_PASSWORD_LENGTH || raw.length > MAX_PASSWORD_LENGTH) {
    throw new AppError(
      400,
      'INVALID_PASSWORD',
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  return raw;
}

function validateName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_NAME', 'Name must be a string.');
  }
  const name = raw.trim();
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) {
    throw new AppError(400, 'INVALID_NAME', `Name must be between 1 and ${MAX_NAME_LENGTH} characters.`);
  }
  return name;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === '23505'
  );
}

/**
 * Creates a new user account. Public signup ALWAYS assigns role = 'fan'
 * regardless of any extra fields sent in the request body.
 */
export async function signupUser(
  pool: pg.Pool,
  env: Pick<ServerEnv, 'jwtSecret' | 'jwtExpiresIn'>,
  input: { email?: unknown; password?: unknown; name?: unknown },
): Promise<AuthResponse> {
  const email = validateEmail(input.email);
  const password = validatePassword(input.password);
  const name = validateName(input.name);
  const passwordHash = await hashPassword(password);
  const userId = crypto.randomUUID();

  let row: Omit<UserRow, 'password_hash'>;
  try {
    const result = await pool.query<Omit<UserRow, 'password_hash'>>(
      `INSERT INTO users (id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'fan')
       RETURNING id, email, name, role, created_at, updated_at`,
      [userId, email, name, passwordHash],
    );
    row = result.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw err;
  }

  const user = toPublicUser(row);
  const token = signAccessToken({ userId: user.id, role: user.role }, env);
  return { token, user };
}

export async function loginUser(
  pool: pg.Pool,
  env: Pick<ServerEnv, 'jwtSecret' | 'jwtExpiresIn'>,
  input: { email?: unknown; password?: unknown },
): Promise<AuthResponse> {
  const email = validateEmail(input.email);
  if (typeof input.password !== 'string' || input.password.length === 0 || input.password.length > MAX_PASSWORD_LENGTH) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const result = await pool.query<UserRow>(
    `SELECT id, email, name, password_hash, role, created_at, updated_at
     FROM users
     WHERE email = $1
     LIMIT 1`,
    [email],
  );
  const row = result.rows[0];
  if (!row) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const passwordValid = await verifyPassword(input.password, row.password_hash);
  if (!passwordValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  const user = toPublicUser(row);
  const token = signAccessToken({ userId: user.id, role: user.role }, env);
  return { token, user };
}

export async function getUserById(pool: pg.Pool, userId: string): Promise<PublicUser | null> {
  const result = await pool.query<Omit<UserRow, 'password_hash'>>(
    `SELECT id, email, name, role, created_at, updated_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [userId],
  );
  const row = result.rows[0];
  return row ? toPublicUser(row) : null;
}

/**
 * Trusted administrative operation used strictly by the CLI script
 * (server/auth/promoteAdmin.ts). Never exposed on an HTTP endpoint.
 */
export async function promoteUserToAdminByEmail(
  pool: pg.Pool,
  rawEmail: string,
): Promise<PublicUser | null> {
  const email = validateEmail(rawEmail);
  const result = await pool.query<Omit<UserRow, 'password_hash'>>(
    `UPDATE users
     SET role = 'admin', updated_at = NOW()
     WHERE email = $1
     RETURNING id, email, name, role, created_at, updated_at`,
    [email],
  );
  const row = result.rows[0];
  return row ? toPublicUser(row) : null;
}
