/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type pg from 'pg';
import { createApp } from '../server/app.ts';
import { signAccessToken } from '../server/auth/jwt.ts';
import type { ServerEnv } from '../server/config/env.ts';
import {
  evaluatePrediction,
  isOverLocked,
  runsToBucket,
  settleCompletedOver,
  voidIncompleteOvers,
} from '../server/services/predictions/index.ts';
import type {
  LeaderboardResponse,
  MatchStatus,
  MyPredictionsResponse,
  PredictionBucket,
  PredictionResponse,
  PredictionStatus,
} from '../shared/contracts.ts';

const TEST_ENV: ServerEnv = {
  port: 0,
  nodeEnv: 'test',
  appUrl: undefined,
  databaseUrl: undefined,
  databaseSsl: false,
  databaseSslCa: undefined,
  databaseSslCaPath: undefined,
  databaseSslRejectUnauthorized: true,
  redisUrl: undefined,
  jwtSecret: 'stage3-predictions-test-secret-minimum-32-chars!!',
  jwtExpiresIn: '1h',
  geminiApiKey: undefined,
  geminiModel: 'gemini-helium',
  geminiCommentaryModel: 'gemini-3.5-flash-lite',
  geminiCommentaryFallbackModels: [],
  geminiQaModel: 'gemini-helium',
  geminiQaFallbackModels: [],
  aiPolicy: {
    commentaryEnabled: true,
    overSummariesEnabled: false,
    maxCommentaryPerMatch: 30,
    maxQaPerMatch: 15,
    maxDailyRequests: 150,
    maxDailyCommentaryRequests: 100,
    maxDailyQaRequests: 50,
    minIntervalMs: 10_000,
    commentaryMaxOutputTokens: 96,
    qaMaxOutputTokens: 256,
    maxFallbackAttempts: 2,
  },
  demoMatchId: 'demo-stage3',
};

interface FakeUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  created_at: string;
  updated_at: string;
}

interface FakeMatch {
  id: string;
  status: MatchStatus;
  format_overs: number;
  current_innings: 1 | 2;
  legal_balls: number;
}

interface FakeDelivery {
  match_id: string;
  innings: 1 | 2;
  over_number: number; // 0-based
  is_legal: boolean;
  total_runs: number;
}

interface FakePrediction {
  id: number;
  match_id: string;
  user_id: string;
  innings: 1 | 2;
  over_number: number; // 1-based
  bucket: PredictionBucket;
  status: PredictionStatus;
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
  points_awarded: number;
  created_at: string;
  settled_at: string | null;
}

function createFakePredictionsPool(seed?: {
  users?: FakeUser[];
  matches?: FakeMatch[];
  deliveries?: FakeDelivery[];
  predictions?: FakePrediction[];
}) {
  const users = new Map<string, FakeUser>((seed?.users ?? []).map((u) => [u.id, { ...u }]));
  const matches = new Map<string, FakeMatch>((seed?.matches ?? []).map((m) => [m.id, { ...m }]));
  const deliveries: FakeDelivery[] = (seed?.deliveries ?? []).map((d) => ({ ...d }));
  const predictions: FakePrediction[] = (seed?.predictions ?? []).map((p) => ({ ...p }));
  let nextPredId = predictions.reduce((max, p) => Math.max(max, p.id), 0) + 1;

  const query = async (sql: string, params: unknown[] = []) => {
    const q = sql.trim();

    if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }

    // Auth middleware lookup
    if (q.includes('FROM users') && q.includes('WHERE id = $1')) {
      const user = users.get(String(params[0]));
      return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
    }

    // Match existence check
    if (q.includes('SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1)')) {
      const exists = matches.has(String(params[0]));
      return { rows: [{ exists }], rowCount: 1 };
    }

    // Match FOR UPDATE lookup
    if (q.includes('FROM matches') && q.includes('WHERE id = $1') && q.includes('FOR UPDATE')) {
      const match = matches.get(String(params[0]));
      return { rows: match ? [{ ...match }] : [], rowCount: match ? 1 : 0 };
    }

    // Delivery existence check for over lock (0-based over_number)
    if (q.includes('SELECT EXISTS') && q.includes('FROM deliveries')) {
      const [matchId, innings, overIdx] = params as [string, number, number];
      const exists = deliveries.some(
        (d) => d.match_id === matchId && d.innings === innings && d.over_number === overIdx,
      );
      return { rows: [{ exists }], rowCount: 1 };
    }

    // Insert prediction
    if (q.includes('INSERT INTO predictions')) {
      const [matchId, userId, innings, overNumber, bucket] = params as [
        string,
        string,
        1 | 2,
        number,
        PredictionBucket,
      ];
      const duplicate = predictions.some(
        (p) =>
          p.user_id === userId &&
          p.match_id === matchId &&
          p.innings === innings &&
          p.over_number === overNumber,
      );
      if (duplicate) {
        const err = new Error('duplicate key value violates unique constraint') as Error & {
          code: string;
        };
        err.code = '23505';
        throw err;
      }
      const row: FakePrediction = {
        id: nextPredId++,
        match_id: matchId,
        user_id: userId,
        innings,
        over_number: overNumber,
        bucket,
        status: 'pending',
        actual_runs: null,
        actual_bucket: null,
        points_awarded: 0,
        created_at: new Date().toISOString(),
        settled_at: null,
      };
      predictions.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }

    // Get user predictions for match
    if (q.includes('FROM predictions') && q.includes('WHERE match_id = $1 AND user_id = $2')) {
      const [matchId, userId] = params as [string, string];
      const rows = predictions
        .filter((p) => p.match_id === matchId && p.user_id === userId)
        .sort((a, b) => a.innings - b.innings || a.over_number - b.over_number || a.id - b.id)
        .map((p) => ({ ...p }));
      return { rows, rowCount: rows.length };
    }

    // Over stats for settlement
    if (q.includes('COUNT(*) FILTER (WHERE is_legal = TRUE)')) {
      const [matchId, innings, overIdx] = params as [string, number, number];
      const overBalls = deliveries.filter(
        (d) => d.match_id === matchId && d.innings === innings && d.over_number === overIdx,
      );
      const legalCount = overBalls.filter((d) => d.is_legal).length;
      const totalRuns = overBalls.reduce((sum, d) => sum + d.total_runs, 0);
      return { rows: [{ legal_count: legalCount, total_runs: totalRuns }], rowCount: 1 };
    }

    // Lock pending predictions for settlement
    if (q.includes('SELECT id, bucket') && q.includes('FROM predictions') && q.includes('FOR UPDATE')) {
      const [matchId, innings, overNumber] = params as [string, number, number];
      const rows = predictions
        .filter(
          (p) =>
            p.match_id === matchId &&
            p.innings === innings &&
            p.over_number === overNumber &&
            p.status === 'pending',
        )
        .map((p) => ({ id: p.id, bucket: p.bucket }));
      return { rows, rowCount: rows.length };
    }

    // Update single prediction settlement
    if (q.includes('UPDATE predictions') && q.includes('WHERE id = $5 AND status = \'pending\'')) {
      const [status, actualRuns, actualBucket, pointsAwarded, id] = params as [
        PredictionStatus,
        number,
        PredictionBucket,
        number,
        number,
      ];
      const target = predictions.find((p) => p.id === id && p.status === 'pending');
      if (!target) return { rows: [], rowCount: 0 };
      target.status = status;
      target.actual_runs = actualRuns;
      target.actual_bucket = actualBucket;
      target.points_awarded = pointsAwarded;
      target.settled_at = new Date().toISOString();
      return { rows: [], rowCount: 1 };
    }

    // Void incomplete overs
    if (q.includes('UPDATE predictions') && q.includes('SET status = \'void\'')) {
      const matchId = String(params[0]);
      const filterInnings = params.length > 1 ? Number(params[1]) : null;
      const updated: Array<{ innings: number; over_number: number }> = [];
      for (const p of predictions) {
        if (p.match_id !== matchId || p.status !== 'pending') continue;
        if (filterInnings !== null && p.innings !== filterInnings) continue;
        p.status = 'void';
        p.actual_runs = null;
        p.actual_bucket = null;
        p.points_awarded = 0;
        p.settled_at = new Date().toISOString();
        updated.push({ innings: p.innings, over_number: p.over_number });
      }
      return { rows: updated, rowCount: updated.length };
    }

    // Leaderboard count
    if (q.includes('COUNT(DISTINCT user_id) AS total')) {
      const matchId = String(params[0]);
      const distinct = new Set(
        predictions
          .filter((p) => p.match_id === matchId && (p.status === 'won' || p.status === 'lost'))
          .map((p) => p.user_id),
      );
      return { rows: [{ total: distinct.size }], rowCount: 1 };
    }

    // Leaderboard aggregation with competition RANK()
    if (q.includes('WITH user_totals AS')) {
      const [matchId, limit, offset] = params as [string, number, number];
      const byUser = new Map<
        string,
        { user_id: string; name: string; points: number; won: number; lost: number; total_settled: number }
      >();
      for (const p of predictions) {
        if (p.match_id !== matchId || (p.status !== 'won' && p.status !== 'lost')) continue;
        const user = users.get(p.user_id);
        if (!user) continue;
        const cur = byUser.get(p.user_id) ?? {
          user_id: p.user_id,
          name: user.name,
          points: 0,
          won: 0,
          lost: 0,
          total_settled: 0,
        };
        cur.points += p.points_awarded;
        if (p.status === 'won') cur.won += 1;
        else cur.lost += 1;
        cur.total_settled += 1;
        byUser.set(p.user_id, cur);
      }

      const sorted = [...byUser.values()].sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.won !== a.won) return b.won - a.won;
        if (a.total_settled !== b.total_settled) return a.total_settled - b.total_settled;
        const nameCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        if (nameCmp !== 0) return nameCmp;
        return a.user_id.localeCompare(b.user_id);
      });

      const ranked = sorted.map((row, idx) => {
        const prev = idx > 0 ? sorted[idx - 1] : null;
        const isTie =
          prev !== null &&
          prev.points === row.points &&
          prev.won === row.won &&
          prev.total_settled === row.total_settled;
        return {
          ...row,
          rank: isTie ? -1 : idx + 1,
        };
      });
      for (let i = 1; i < ranked.length; i += 1) {
        if (ranked[i]!.rank === -1) {
          ranked[i]!.rank = ranked[i - 1]!.rank;
        }
      }

      const paged = ranked.slice(offset, offset + limit);
      return { rows: paged, rowCount: paged.length };
    }

    throw new Error(`Unhandled fake SQL query: ${q}`);
  };

  const client = {
    query,
    release: () => undefined,
  };

  return {
    pool: {
      query,
      connect: async () => client,
    } as unknown as pg.Pool,
    matches,
    deliveries,
    predictions,
  };
}

async function startTestServer(pool: pg.Pool): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApp({ env: TEST_ENV, pool });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function makeUser(id: string, name: string, email: string): FakeUser {
  const now = '2026-12-25T00:00:00.000Z';
  return { id, email, name, role: 'fan', created_at: now, updated_at: now };
}

describe('Stage 3 prediction scoring & locking rules', () => {
  it('maps total runs to exact buckets and evaluates win/loss points', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');
    assert.equal(runsToBucket(24), '11+');

    assert.deepEqual(evaluatePrediction('0-5', 5), {
      status: 'won',
      actualRuns: 5,
      actualBucket: '0-5',
      pointsAwarded: 10,
    });
    assert.deepEqual(evaluatePrediction('0-5', 6), {
      status: 'lost',
      actualRuns: 6,
      actualBucket: '6-10',
      pointsAwarded: 0,
    });
    assert.deepEqual(evaluatePrediction('11+', 14), {
      status: 'won',
      actualRuns: 14,
      actualBucket: '11+',
      pointsAwarded: 10,
    });
  });

  it('locks overs when match completes, innings passes, legal balls pass, or illegal ball occurs', () => {
    assert.equal(
      isOverLocked({ status: 'completed', currentInnings: 2, legalBalls: 0, hasAnyDeliveryInOver: false }, 2, 1),
      true,
    );
    assert.equal(
      isOverLocked({ status: 'live', currentInnings: 2, legalBalls: 0, hasAnyDeliveryInOver: false }, 1, 20),
      true,
    );
    assert.equal(
      isOverLocked({ status: 'innings_break', currentInnings: 1, legalBalls: 120, hasAnyDeliveryInOver: false }, 1, 20),
      true,
    );
    assert.equal(
      isOverLocked({ status: 'innings_break', currentInnings: 1, legalBalls: 120, hasAnyDeliveryInOver: false }, 2, 1),
      false,
    );
    // Wide/no-ball on ball 1 keeps legalBalls === 0, but hasAnyDeliveryInOver === true -> LOCKED!
    assert.equal(
      isOverLocked({ status: 'live', currentInnings: 1, legalBalls: 0, hasAnyDeliveryInOver: true }, 1, 1),
      true,
    );
    assert.equal(
      isOverLocked({ status: 'live', currentInnings: 1, legalBalls: 6, hasAnyDeliveryInOver: false }, 1, 2),
      false,
    );
    assert.equal(
      isOverLocked({ status: 'live', currentInnings: 1, legalBalls: 7, hasAnyDeliveryInOver: false }, 1, 2),
      true,
    );
  });
});

describe('Stage 3 predictions & leaderboard API and settlement', () => {
  it('enforces auth, validation, duplicate prevention, and server-side over locking', async () => {
    const userA = makeUser('u-a', 'Aarav', 'aarav@example.com');
    const tokenA = signAccessToken({ userId: userA.id, role: 'fan' }, TEST_ENV);
    const fake = createFakePredictionsPool({
      users: [userA],
      matches: [
        { id: 'match-live', status: 'live', format_overs: 20, current_innings: 1, legal_balls: 6 },
        { id: 'match-done', status: 'completed', format_overs: 20, current_innings: 2, legal_balls: 120 },
      ],
      deliveries: [
        // Wide bowled on ball 1 of Over 2 (0-based over_number = 1) -> Over 2 MUST be locked even though legal_balls === 6
        { match_id: 'match-live', innings: 1, over_number: 1, is_legal: false, total_runs: 1 },
      ],
    });
    const srv = await startTestServer(fake.pool);

    try {
      // Unauthenticated -> 401
      const unauthGet = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions/me`);
      assert.equal(unauthGet.status, 401);
      const unauthPost = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ innings: 1, overNumber: 3, bucket: '6-10' }),
      });
      assert.equal(unauthPost.status, 401);

      // Invalid bucket / innings / over / match
      const badBucket = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 1, overNumber: 3, bucket: '99+' }),
      });
      assert.equal(badBucket.status, 400);

      const badInnings = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 3, overNumber: 3, bucket: '0-5' }),
      });
      assert.equal(badInnings.status, 400);

      const overRange = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 1, overNumber: 21, bucket: '0-5' }),
      });
      assert.equal(overRange.status, 400);

      const missingMatch = await fetch(`${srv.baseUrl}/api/matches/does-not-exist/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 1, overNumber: 3, bucket: '0-5' }),
      });
      assert.equal(missingMatch.status, 404);

      // Locked over (wide already bowled in over 2) -> 409 OVER_LOCKED
      const lockedOver = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 1, overNumber: 2, bucket: '6-10' }),
      });
      assert.equal(lockedOver.status, 409);

      // Completed match -> 409 MATCH_COMPLETED
      const completedRes = await fetch(`${srv.baseUrl}/api/matches/match-done/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 2, overNumber: 1, bucket: '6-10' }),
      });
      assert.equal(completedRes.status, 409);

      // Valid submission (attempting to spoof userId, status, pointsAwarded)
      const createdRes = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          innings: 1,
          overNumber: 3,
          bucket: '11+',
          userId: 'spoofed-user',
          status: 'won',
          pointsAwarded: 999,
        }),
      });
      assert.equal(createdRes.status, 201);
      const created = (await createdRes.json()) as PredictionResponse;
      assert.equal(created.prediction.userId, userA.id);
      assert.equal(created.prediction.status, 'pending');
      assert.equal(created.prediction.pointsAwarded, 0);

      // Duplicate prediction -> 409 DUPLICATE_PREDICTION
      const dupRes = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ innings: 1, overNumber: 3, bucket: '0-5' }),
      });
      assert.equal(dupRes.status, 409);

      // Own predictions fetch returns created prediction
      const meRes = await fetch(`${srv.baseUrl}/api/matches/match-live/predictions/me`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as MyPredictionsResponse;
      assert.equal(meBody.predictions.length, 1);
      assert.equal(meBody.predictions[0]!.overNumber, 3);
    } finally {
      await srv.close();
    }
  });

  it('settles completed overs idempotently including extras, voids incomplete overs, and computes deterministic tie ranks', async () => {
    const u1 = makeUser('u-1', 'Zara', 'zara@example.com');
    const u2 = makeUser('u-2', 'Arjun', 'arjun@example.com');
    const u3 = makeUser('u-3', 'Maya', 'maya@example.com');

    const fake = createFakePredictionsPool({
      users: [u1, u2, u3],
      matches: [{ id: 'm1', status: 'live', format_overs: 5, current_innings: 1, legal_balls: 0 }],
      predictions: [
        // Over 1 (1-based): total will be 12 (includes 2 wide runs + 10 batter runs) => bucket '11+'
        { id: 1, match_id: 'm1', user_id: 'u-1', innings: 1, over_number: 1, bucket: '11+', status: 'pending', actual_runs: null, actual_bucket: null, points_awarded: 0, created_at: '2026-12-25T00:00:00Z', settled_at: null },
        { id: 2, match_id: 'm1', user_id: 'u-2', innings: 1, over_number: 1, bucket: '11+', status: 'pending', actual_runs: null, actual_bucket: null, points_awarded: 0, created_at: '2026-12-25T00:00:00Z', settled_at: null },
        { id: 3, match_id: 'm1', user_id: 'u-3', innings: 1, over_number: 1, bucket: '6-10', status: 'pending', actual_runs: null, actual_bucket: null, points_awarded: 0, created_at: '2026-12-25T00:00:00Z', settled_at: null },
        // Over 2 (1-based): will be incomplete -> voided when innings finishes
        { id: 4, match_id: 'm1', user_id: 'u-3', innings: 1, over_number: 2, bucket: '0-5', status: 'pending', actual_runs: null, actual_bucket: null, points_awarded: 0, created_at: '2026-12-25T00:00:00Z', settled_at: null },
      ],
      deliveries: [
        // Only 5 legal balls + 1 wide so far -> MUST NOT settle prematurely
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: false, total_runs: 2 },
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 4 },
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 0 },
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 2 },
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 4 },
        { match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 0 },
      ],
    });

    // Incomplete over must not settle
    assert.equal(await settleCompletedOver(fake.pool, 'm1', 1, 1), null);

    // Add 6th legal ball (0 runs; total stays 12 including extras)
    fake.deliveries.push({ match_id: 'm1', innings: 1, over_number: 0, is_legal: true, total_runs: 0 });
    const firstSettle = await settleCompletedOver(fake.pool, 'm1', 1, 1);
    assert.ok(firstSettle);
    assert.equal(firstSettle.settledCount, 3);
    assert.equal(firstSettle.actualRuns, 12);
    assert.equal(firstSettle.actualBucket, '11+');
    assert.equal(firstSettle.outcome, 'scored');

    // Duplicate settlement is strictly idempotent (no double-awarding)
    assert.equal(await settleCompletedOver(fake.pool, 'm1', 1, 1), null);

    // Void incomplete over 2 on innings end
    const voided = await voidIncompleteOvers(fake.pool, 'm1', 1);
    assert.equal(voided.length, 1);
    assert.equal(voided[0]!.outcome, 'voided');
    assert.equal(voided[0]!.overNumber, 2);
    assert.equal(fake.predictions.find((p) => p.id === 4)?.status, 'void');

    // Restart consistency: start a fresh app instance reading the same pool
    const srv = await startTestServer(fake.pool);
    try {
      const res = await fetch(`${srv.baseUrl}/api/matches/m1/leaderboard`);
      assert.equal(res.status, 200);
      const lb = (await res.json()) as LeaderboardResponse;
      assert.equal(lb.total, 3);
      // Arjun and Zara tied at rank 1 (10 pts, 1 win); alphabetical tie-breaker puts Arjun before Zara.
      // Maya gets competition rank 3 (0 pts, 0 wins, 1 loss; voided prediction excluded from W/L & accuracy).
      assert.equal(lb.entries[0]!.rank, 1);
      assert.equal(lb.entries[0]!.name, 'Arjun');
      assert.equal(lb.entries[0]!.points, 10);
      assert.equal(lb.entries[0]!.accuracyPct, 100);

      assert.equal(lb.entries[1]!.rank, 1);
      assert.equal(lb.entries[1]!.name, 'Zara');
      assert.equal(lb.entries[1]!.points, 10);

      assert.equal(lb.entries[2]!.rank, 3);
      assert.equal(lb.entries[2]!.name, 'Maya');
      assert.equal(lb.entries[2]!.points, 0);
      assert.equal(lb.entries[2]!.lost, 1);
      assert.equal(lb.entries[2]!.totalSettled, 1);
      assert.equal(lb.entries[2]!.accuracyPct, 0);
    } finally {
      await srv.close();
    }
  });
});
