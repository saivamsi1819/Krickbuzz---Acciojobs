/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type pg from 'pg';
import { createApp } from '../server/app.ts';
import { hashPassword, signAccessToken, verifyAccessToken, verifyPassword } from '../server/auth/index.ts';
import { loadServerEnv, requireJwtSecret } from '../server/config/env.ts';
import { DEMO_MATCH_ID } from '../shared/constants.ts';
import type { AuthResponse, UserRole } from '../shared/contracts.ts';

interface StoredUser {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  created_at: Date;
  updated_at: Date;
}

function createFakeAuthPool(): { pool: pg.Pool; users: Map<string, StoredUser> } {
  const users = new Map<string, StoredUser>();

  const query = async (text: string, params: unknown[] = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('INSERT INTO users')) {
      const [id, email, name, passwordHash] = params as [string, string, string, string];
      for (const existing of users.values()) {
        if (existing.email === email) {
          const err = new Error('duplicate') as Error & { code: string };
          err.code = '23505';
          throw err;
        }
      }
      const now = new Date();
      const row: StoredUser = {
        id,
        email,
        name,
        password_hash: passwordHash,
        role: 'fan',
        created_at: now,
        updated_at: now,
      };
      users.set(id, row);
      return {
        rows: [
          {
            id: row.id,
            email: row.email,
            name: row.name,
            role: row.role,
            created_at: row.created_at,
            updated_at: row.updated_at,
          },
        ],
      };
    }

    if (sql.includes('FROM users WHERE email = $1')) {
      const email = params[0] as string;
      const found = [...users.values()].find((u) => u.email === email);
      return { rows: found ? [found] : [] };
    }

    if (sql.includes('FROM users WHERE id = $1')) {
      const id = params[0] as string;
      const found = users.get(id);
      return {
        rows: found
          ? [
              {
                id: found.id,
                email: found.email,
                name: found.name,
                role: found.role,
                created_at: found.created_at,
                updated_at: found.updated_at,
              },
            ]
          : [],
      };
    }

    throw new Error(`Unexpected fake pool query: ${sql}`);
  };

  return {
    pool: { query } as unknown as pg.Pool,
    users,
  };
}

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-thirty-two-chars-long';

describe('Auth, JWT, password hashing, and role enforcement', () => {
  const { pool, users } = createFakeAuthPool();
  const env = loadServerEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    JWT_EXPIRES_IN: '1h',
    DEMO_MATCH_ID,
  });

  const server = createServer(createApp({ env, pool }));
  let baseUrl = '';

  before(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('rejects missing or weak JWT_SECRET without hardcoded fallback', () => {
    assert.throws(() => requireJwtSecret({ jwtSecret: undefined }), /JWT_SECRET/);
    assert.throws(() => requireJwtSecret({ jwtSecret: 'too-short' }), /weak/i);
    assert.equal(requireJwtSecret({ jwtSecret: TEST_JWT_SECRET }), TEST_JWT_SECRET);
  });

  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass!123');
    assert.notEqual(hash, 'StrongPass!123');
    assert.match(hash, /^\$2[aby]\$/);
    assert.equal(await verifyPassword('StrongPass!123', hash), true);
    assert.equal(await verifyPassword('WrongPassword', hash), false);
  });

  it('signs and verifies HS256 JWT tokens', () => {
    const token = signAccessToken({ userId: 'u-1', role: 'fan' }, env);
    const claims = verifyAccessToken(token, env);
    assert.equal(claims.sub, 'u-1');
    assert.equal(claims.role, 'fan');
    assert.throws(() => verifyAccessToken(token, { jwtSecret: 'x'.repeat(40) }));
  });

  it('normalizes email, ignores requested admin role on signup, and never returns password hash', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: '  Fan.User@Example.COM  ',
        password: 'ValidPassword123',
        name: 'Fan User',
        role: 'admin',
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as AuthResponse & { user: Record<string, unknown> };
    assert.equal(typeof body.token, 'string');
    assert.equal(body.user.email, 'fan.user@example.com');
    assert.equal(body.user.name, 'Fan User');
    assert.equal(body.user.role, 'fan');
    assert.equal('password_hash' in body.user, false);
    assert.equal('passwordHash' in body.user, false);

    // Duplicate email rejected
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan.user@example.com',
        password: 'ValidPassword123',
        name: 'Duplicate',
      }),
    });
    assert.equal(dupRes.status, 409);
  });

  it('supports login and rejects invalid credentials', async () => {
    const badRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan.user@example.com',
        password: 'WrongPassword123',
      }),
    });
    assert.equal(badRes.status, 401);

    const okRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'FAN.USER@example.com',
        password: 'ValidPassword123',
      }),
    });
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as AuthResponse;
    assert.equal(body.user.role, 'fan');
    assert.equal(typeof body.token, 'string');
  });

  it('rejects unauthenticated and non-admin callers on POST /api/matches/:id/simulate', async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const badToken = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer not-a-valid-jwt' },
    });
    assert.equal(badToken.status, 401);

    const [storedFan] = [...users.values()];
    const fanToken = signAccessToken({ userId: storedFan.id, role: 'fan' }, env);
    const forbidden = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(forbidden.status, 403);
  });

  it('never leaks raw database errors from API routes', async () => {
    const failingPool = {
      query: async () => {
        throw new Error('postgresql://secret_user:secret_pass@db.internal:5432/postgres failed');
      },
    } as unknown as pg.Pool;

    const failServer = createServer(createApp({ env, pool: failingPool }));
    await new Promise<void>((resolve) => failServer.listen(0, '127.0.0.1', resolve));
    const addr = failServer.address() as AddressInfo;

    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/matches`);
      assert.equal(res.status, 500);
      const rawText = await res.text();
      assert.equal(rawText.includes('secret_pass'), false);
      assert.equal(rawText.includes('db.internal'), false);
      assert.match(rawText, /INTERNAL_ERROR/);
    } finally {
      await new Promise<void>((resolve, reject) => failServer.close((e) => (e ? reject(e) : resolve())));
    }
  });
});
