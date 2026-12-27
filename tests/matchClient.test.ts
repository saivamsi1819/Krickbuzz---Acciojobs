/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type pg from 'pg';
import { resolveActiveMatch } from '../server/services/match/repository.ts';
import type { DeliveryRecord, MatchSnapshot } from '../shared/contracts.ts';
import {
  computeChaseRequirement,
  getBallOutcomeLabel,
  mergeBallIntoFeed,
  pickDefaultMatch,
} from '../src/services/matchClient.ts';

function makeMatch(id: string, overrides: Partial<MatchSnapshot> = {}): MatchSnapshot {
  const now = '2026-12-24T00:00:00.000Z';
  return {
    id,
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live',
    teamHome: 'Royal Strikers',
    teamAway: 'Coastal Titans',
    formatOvers: 20,
    currentInnings: 1,
    battingTeam: 'Royal Strikers',
    bowlingTeam: 'Coastal Titans',
    runs: 50,
    wickets: 2,
    legalBalls: 30,
    oversDisplay: '5.0',
    runRate: 10,
    targetRuns: null,
    seq: 30,
    strikerName: 'A. Sharma',
    nonStrikerName: 'R. Verma',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBall(seq: number, overrides: Partial<DeliveryRecord> = {}): DeliveryRecord {
  return {
    id: seq,
    matchId: 'demo-2',
    seq,
    innings: 1,
    overNumber: 0,
    ballInOver: seq,
    isLegal: true,
    batterName: 'A. Sharma',
    bowlerName: 'M. Patel',
    batterRuns: 1,
    extraType: null,
    extraRuns: 0,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    shortSummary: `Ball ${seq}`,
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('matchClient scoreboard and feed synchronization helpers', () => {
  it('merges sequential balls, suppresses duplicates, and detects gaps', () => {
    const first = mergeBallIntoFeed([], makeBall(1), 0);
    assert.equal(first.status, 'added');
    assert.equal(first.lastSeq, 1);
    assert.deepEqual(first.balls.map((b) => b.seq), [1]);

    const duplicate = mergeBallIntoFeed(first.balls, makeBall(1), first.lastSeq);
    assert.equal(duplicate.status, 'duplicate');
    assert.equal(duplicate.balls.length, 1);

    const gap = mergeBallIntoFeed(first.balls, makeBall(3), first.lastSeq);
    assert.equal(gap.status, 'gap');
    assert.equal(gap.gapExpectedSeq, 2);
    assert.equal(gap.balls.length, 1);

    const initialGap = mergeBallIntoFeed([], makeBall(4), 0);
    assert.equal(initialGap.status, 'gap');
    assert.equal(initialGap.gapExpectedSeq, 1);

    const second = mergeBallIntoFeed(first.balls, makeBall(2), first.lastSeq);
    assert.equal(second.status, 'added');
    assert.equal(second.lastSeq, 2);
    assert.deepEqual(second.balls.map((b) => b.seq), [1, 2]);
  });

  it('prefers active matches over completed matches by default', () => {
    const completed = makeMatch('demo', { status: 'completed', seq: 249 });
    const live = makeMatch('demo-2', { status: 'live', seq: 12 });

    assert.equal(pickDefaultMatch([completed, live])?.id, 'demo-2');
    assert.equal(pickDefaultMatch([completed])?.id, 'demo');
    assert.equal(pickDefaultMatch([]), null);
  });

  it('computes accurate 2nd-innings chase requirements', () => {
    assert.equal(computeChaseRequirement(makeMatch('demo-2', { currentInnings: 1 })), null);
    assert.equal(
      computeChaseRequirement(makeMatch('demo', { status: 'completed', currentInnings: 2, targetRuns: 193 })),
      null,
    );

    const chase = computeChaseRequirement(
      makeMatch('demo-2', {
        status: 'live',
        currentInnings: 2,
        targetRuns: 180,
        runs: 150,
        legalBalls: 108, // 18.0 overs -> 12 balls left
      }),
    );
    assert.deepEqual(chase, {
      requiredRuns: 30,
      ballsRemaining: 12,
      requiredRunRate: 15,
    });
  });

  it('formats outcome labels for runs, boundaries, wickets, and extras', () => {
    assert.deepEqual(getBallOutcomeLabel(makeBall(1, { batterRuns: 0 })), { label: '0', tone: 'neutral' });
    assert.deepEqual(getBallOutcomeLabel(makeBall(2, { batterRuns: 4 })), { label: '4', tone: 'boundary' });
    assert.deepEqual(getBallOutcomeLabel(makeBall(3, { batterRuns: 6 })), { label: '6', tone: 'boundary' });
    assert.deepEqual(getBallOutcomeLabel(makeBall(4, { isWicket: true, wicketType: 'bowled' })), {
      label: 'W',
      tone: 'wicket',
    });
    assert.deepEqual(
      getBallOutcomeLabel(makeBall(5, { extraType: 'wide', extraRuns: 1, batterRuns: 0, isLegal: false })),
      { label: '1Wd', tone: 'extra' },
    );
    assert.deepEqual(
      getBallOutcomeLabel(makeBall(6, { extraType: 'no_ball', extraRuns: 1, batterRuns: 2, isLegal: false })),
      { label: '2+Nb', tone: 'extra' },
    );
    assert.deepEqual(
      getBallOutcomeLabel(makeBall(7, { extraType: 'leg_bye', extraRuns: 1, batterRuns: 0 })),
      { label: '1Lb', tone: 'extra' },
    );
  });
});

describe('resolveActiveMatch lifecycle (single demo match policy)', () => {
  it('reuses existing completed demo match on restart without creating another match', async () => {
    interface FakeRow {
      id: string;
      title: string;
      status: string;
      team_home: string;
      team_away: string;
      format_overs: number;
      current_innings: number;
      batting_team: string;
      bowling_team: string;
      runs: number;
      wickets: number;
      legal_balls: number;
      target_runs: number | null;
      last_seq: number;
      result_summary: string | null;
      state_json: Record<string, unknown>;
      created_at: string;
      updated_at: string;
    }

    const rows: FakeRow[] = [
      {
        id: 'demo',
        title: 'Royal Strikers vs Coastal Titans',
        status: 'completed',
        team_home: 'Royal Strikers',
        team_away: 'Coastal Titans',
        format_overs: 20,
        current_innings: 2,
        batting_team: 'Coastal Titans',
        bowling_team: 'Royal Strikers',
        runs: 188,
        wickets: 8,
        legal_balls: 120,
        target_runs: 193,
        last_seq: 249,
        result_summary: 'Royal Strikers won by 4 runs',
        state_json: {},
        created_at: '2026-12-23T00:00:00.000Z',
        updated_at: '2026-12-23T01:00:00.000Z',
      },
    ];

    const fakePool = {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('ORDER BY created_at ASC')) {
          return { rows: [...rows] };
        }
        if (sql.includes('INSERT INTO matches')) {
          throw new Error('Must not insert a new demo match when one already exists');
        }
        if (sql.includes('WHERE id = $1')) {
          const found = rows.find((r) => r.id === params[0]);
          return { rows: found ? [found] : [] };
        }
        throw new Error(`Unexpected SQL in fake pool: ${sql}`);
      },
    } as unknown as pg.Pool;

    const first = await resolveActiveMatch(fakePool, 'demo');
    assert.equal(first.id, 'demo');
    assert.equal(first.status, 'completed');
    assert.equal(first.seq, 249);
    assert.equal(rows.length, 1);

    const second = await resolveActiveMatch(fakePool, 'demo');
    assert.equal(second.id, 'demo');
    assert.equal(rows.length, 1);
  });
});
