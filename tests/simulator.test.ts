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
import { signAccessToken } from '../server/auth/index.ts';
import { loadServerEnv } from '../server/config/env.ts';
import { createInitialMatchState } from '../server/services/match/scoring.ts';
import { DemoMatchSimulator } from '../server/services/simulator/index.ts';
import { DEMO_MATCH_ID } from '../shared/constants.ts';
import type { BallsResponse, MatchesResponse, SimulateResponse } from '../shared/contracts.ts';

interface FakeMatchRow {
  id: string;
  title: string;
  status: 'pending' | 'live' | 'innings_break' | 'completed';
  team_home: string;
  team_away: string;
  format_overs: number;
  current_innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  target_runs: number | null;
  last_seq: number;
  result_summary: string | null;
  state_json: unknown;
  created_at: Date;
  updated_at: Date;
}

interface FakeDeliveryRow {
  id: number;
  match_id: string;
  seq: number;
  innings: 1 | 2;
  over_number: number;
  ball_in_over: number;
  is_legal: boolean;
  batter_name: string;
  bowler_name: string;
  batter_runs: number;
  extra_type: string | null;
  extra_runs: number;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: string | null;
  short_summary: string;
  created_at: Date;
}

function createFakeMatchPool() {
  const init = createInitialMatchState(
    DEMO_MATCH_ID,
    'Royal Strikers vs Coastal Titans',
    'Royal Strikers',
    'Coastal Titans',
    20,
  );
  const now = new Date();
  const matches = new Map<string, FakeMatchRow>([
    [
      DEMO_MATCH_ID,
      {
        id: init.id,
        title: init.title,
        status: init.status,
        team_home: init.teamHome,
        team_away: init.teamAway,
        format_overs: init.formatOvers,
        current_innings: init.currentInnings,
        batting_team: init.battingTeam,
        bowling_team: init.bowlingTeam,
        runs: init.runs,
        wickets: init.wickets,
        legal_balls: init.legalBalls,
        target_runs: init.targetRuns,
        last_seq: init.lastSeq,
        result_summary: init.resultSummary,
        state_json: init.stateJson,
        created_at: now,
        updated_at: now,
      },
    ],
  ]);
  const deliveries: FakeDeliveryRow[] = [];
  let failNextInsert = false;

  const users = new Map([
    [
      'admin-1',
      {
        id: 'admin-1',
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin' as const,
        created_at: now,
        updated_at: now,
      },
    ],
  ]);

  const runQuery = async (text: string, params: unknown[] = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] };
    }

    if (sql.includes('FROM users WHERE id = $1')) {
      const u = users.get(params[0] as string);
      return { rows: u ? [u] : [] };
    }

    if (sql.startsWith('INSERT INTO matches')) {
      const id = params[0] as string;
      if (!matches.has(id)) {
        matches.set(id, {
          id,
          title: params[1] as string,
          status: params[2] as FakeMatchRow['status'],
          team_home: params[3] as string,
          team_away: params[4] as string,
          format_overs: params[5] as number,
          current_innings: params[6] as 1 | 2,
          batting_team: params[7] as string,
          bowling_team: params[8] as string,
          runs: params[9] as number,
          wickets: params[10] as number,
          legal_balls: params[11] as number,
          target_runs: params[12] as number | null,
          last_seq: params[13] as number,
          result_summary: params[14] as string | null,
          state_json: JSON.parse(params[15] as string),
          created_at: new Date(),
          updated_at: new Date(),
        });
      }
      return { rows: [] };
    }

    if (sql.startsWith('SELECT id FROM matches WHERE id = $1')) {
      return { rows: matches.has(params[0] as string) ? [{ id: params[0] }] : [] };
    }

    if (sql.includes('FROM matches ORDER BY')) {
      return { rows: [...matches.values()] };
    }

    if (sql.includes('FROM matches WHERE id = $1')) {
      const m = matches.get(params[0] as string);
      return { rows: m ? [{ ...m }] : [] };
    }

    if (sql.startsWith('INSERT INTO deliveries')) {
      if (failNextInsert) {
        failNextInsert = false;
        const err = new Error('simulated failure') as Error & { code: string };
        err.code = '08006';
        throw err;
      }
      const row: FakeDeliveryRow = {
        id: deliveries.length + 1,
        match_id: params[0] as string,
        seq: params[1] as number,
        innings: params[2] as 1 | 2,
        over_number: params[3] as number,
        ball_in_over: params[4] as number,
        is_legal: params[5] as boolean,
        batter_name: params[6] as string,
        bowler_name: params[7] as string,
        batter_runs: params[8] as number,
        extra_type: params[9] as string | null,
        extra_runs: params[10] as number,
        total_runs: params[11] as number,
        is_wicket: params[12] as boolean,
        wicket_type: params[13] as string | null,
        short_summary: params[14] as string,
        created_at: new Date(),
      };
      deliveries.push(row);
      return { rows: [row] };
    }

    if (sql.startsWith('UPDATE matches SET')) {
      const id = params[0] as string;
      const existing = matches.get(id)!;
      const updated: FakeMatchRow = {
        ...existing,
        status: params[1] as FakeMatchRow['status'],
        current_innings: params[2] as 1 | 2,
        batting_team: params[3] as string,
        bowling_team: params[4] as string,
        runs: params[5] as number,
        wickets: params[6] as number,
        legal_balls: params[7] as number,
        target_runs: params[8] as number | null,
        last_seq: params[9] as number,
        result_summary: params[10] as string | null,
        state_json: JSON.parse(params[11] as string),
        updated_at: new Date(),
      };
      matches.set(id, updated);
      return { rows: [updated] };
    }

    if (sql.includes('FROM deliveries WHERE match_id = $1 AND seq > $2')) {
      const [matchId, since, limit] = params as [string, number, number];
      const filtered = deliveries
        .filter((d) => d.match_id === matchId && d.seq > since)
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit);
      return { rows: filtered };
    }

    throw new Error(`Unexpected query: ${sql}`);
  };

  const pool = {
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  } as unknown as pg.Pool;

  return {
    pool,
    deliveries,
    setFailNextInsert: (v: boolean) => {
      failNextInsert = v;
    },
  };
}

const TEST_JWT_SECRET = 'simulator-test-jwt-secret-key-at-least-thirty-two-chars';

describe('Simulator, restart recovery, and match APIs', () => {
  const fakeDb = createFakeMatchPool();
  const env = loadServerEnv({
    NODE_ENV: 'test',
    JWT_SECRET: TEST_JWT_SECRET,
    DEMO_MATCH_ID,
  });

  const sim1 = new DemoMatchSimulator({
    pool: fakeDb.pool,
    matchId: DEMO_MATCH_ID,
    intervalMs: 60_000,
    onError: () => {},
  });

  const server = createServer(
    createApp({
      env,
      pool: fakeDb.pool,
      getSimulator: () => sim1,
    }),
  );
  let baseUrl = '';

  before(async () => {
    await sim1.restore();
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await sim1.stop();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('prevents duplicate timers when start() is called repeatedly', () => {
    sim1.start();
    assert.equal(sim1.isRunning(), true);
    sim1.start();
    assert.equal(sim1.isRunning(), true);
  });

  it('does not advance sequence when persistence fails', async () => {
    const beforeStatus = sim1.getStatus();
    fakeDb.setFailNextInsert(true);
    const failedTick = await sim1.tick();
    assert.equal(failedTick, null);
    assert.equal(sim1.getStatus().lastSeq, beforeStatus.lastSeq);
    assert.equal(fakeDb.deliveries.length, 0);
  });

  it('generates persisted deliveries via admin simulate endpoint and automatic tick', async () => {
    const adminToken = signAccessToken({ userId: 'admin-1', role: 'admin' }, env);

    const tickResult = await sim1.tick();
    assert.ok(tickResult);
    assert.equal(tickResult.ball.seq, 1);

    const manualRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(manualRes.status, 201);
    const manualBody = (await manualRes.json()) as SimulateResponse;
    assert.equal(manualBody.ball.seq, 2);
    assert.equal(manualBody.match.seq, 2);

    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesBody = (await matchesRes.json()) as MatchesResponse;
    assert.equal(matchesBody.matches.length, 1);
    assert.equal(matchesBody.matches[0].id, 'demo');
    assert.equal(matchesBody.matches[0].seq, 2);

    const ballsAllRes = await fetch(`${baseUrl}/api/matches/demo/balls`);
    assert.equal(ballsAllRes.status, 200);
    const ballsAll = (await ballsAllRes.json()) as BallsResponse;
    assert.deepEqual(
      ballsAll.balls.map((b) => b.seq),
      [1, 2],
    );

    const ballsSinceRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(ballsSinceRes.status, 200);
    const ballsSince = (await ballsSinceRes.json()) as BallsResponse;
    assert.deepEqual(
      ballsSince.balls.map((b) => b.seq),
      [2],
    );

    const invalidSinceRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=-5`);
    assert.equal(invalidSinceRes.status, 400);

    const notFoundRes = await fetch(`${baseUrl}/api/matches/unknown-match/balls`);
    assert.equal(notFoundRes.status, 404);
  });

  it('restores persisted state on simulated server restart without resetting or backfilling', async () => {
    await sim1.stop();

    const simAfterRestart = new DemoMatchSimulator({
      pool: fakeDb.pool,
      matchId: DEMO_MATCH_ID,
      intervalMs: 60_000,
    });
    const restored = await simAfterRestart.restore();
    assert.equal(restored.seq, 2);
    assert.equal(fakeDb.deliveries.length, 2);

    const nextTick = await simAfterRestart.tick();
    assert.ok(nextTick);
    assert.equal(nextTick.ball.seq, 3);
    await simAfterRestart.stop();
  });
});
