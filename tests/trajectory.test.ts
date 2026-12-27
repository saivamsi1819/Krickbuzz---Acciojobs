/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildInningsScorecard } from '../src/services/scorecard.ts';
import {
  buildInningsTrajectory,
  buildMatchTrajectories,
} from '../src/services/trajectory.ts';
import type { DeliveryRecord, MatchSnapshot } from '../shared/contracts.ts';

function makeMatch(overrides: Partial<MatchSnapshot> = {}): MatchSnapshot {
  const now = '2026-12-27T00:00:00.000Z';
  return {
    id: 'match-traj-1',
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live',
    teamHome: 'Royal Strikers',
    teamAway: 'Coastal Titans',
    formatOvers: 20,
    currentInnings: 1,
    battingTeam: 'Royal Strikers',
    bowlingTeam: 'Coastal Titans',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    oversDisplay: '0.0',
    runRate: 0,
    targetRuns: null,
    seq: 0,
    strikerName: 'A. Sharma',
    nonStrikerName: 'S. Gill',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeDelivery(
  seq: number,
  overrides: Partial<DeliveryRecord> = {},
): DeliveryRecord {
  return {
    id: seq,
    matchId: 'match-traj-1',
    seq,
    innings: 1,
    overNumber: 0,
    ballInOver: Math.min(seq, 6),
    isLegal: true,
    batterName: 'A. Sharma',
    bowlerName: 'M. Patel',
    batterRuns: 1,
    extraType: null,
    extraRuns: 0,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    shortSummary: 'Single taken.',
    createdAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

describe('Innings score trajectory & worm graph builder', () => {
  it('starts an empty innings at 0.0 overs, 0 runs, 0 wickets with no wicket markers', () => {
    const match = makeMatch();
    const trajectory = buildInningsTrajectory(match, [], 1);

    assert.equal(trajectory.innings, 1);
    assert.equal(trajectory.teamName, 'Royal Strikers');
    assert.equal(trajectory.deliveryCount, 0);
    assert.equal(trajectory.totalRuns, 0);
    assert.equal(trajectory.totalWickets, 0);
    assert.equal(trajectory.legalBalls, 0);
    assert.equal(trajectory.oversDisplay, '0.0');
    assert.equal(trajectory.points.length, 1);
    assert.equal(trajectory.points[0].oversLabel, '0.0');
    assert.equal(trajectory.points[0].oversFloat, 0);
    assert.equal(trajectory.points[0].runs, 0);
    assert.equal(trajectory.points[0].wickets, 0);
    assert.equal(trajectory.wicketPoints.length, 0);
    assert.equal(trajectory.overSummaries.length, 0);
  });

  it('tracks a single legal delivery accurately from the 0.0 origin', () => {
    const match = makeMatch({ runs: 4, legalBalls: 1, oversDisplay: '0.1', seq: 1 });
    const balls = [
      makeDelivery(1, { batterRuns: 4, totalRuns: 4, shortSummary: 'FOUR!' }),
    ];

    const traj = buildInningsTrajectory(match, balls, 1);
    assert.equal(traj.points.length, 2);
    assert.equal(traj.points[0].runs, 0);
    assert.equal(traj.points[1].seq, 1);
    assert.equal(traj.points[1].legalBalls, 1);
    assert.equal(traj.points[1].oversLabel, '0.1');
    assert.ok(Math.abs(traj.points[1].oversFloat - 1 / 6) < 1e-9);
    assert.equal(traj.points[1].runs, 4);
    assert.equal(traj.points[1].runRate, 24);
    assert.equal(traj.overSummaries.length, 1);
    assert.equal(traj.overSummaries[0].overNumber, 1);
    assert.equal(traj.overSummaries[0].runs, 4);
  });

  it('computes a completed over as 1.0 overs with accurate cumulative run rate', () => {
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { overNumber: 0, ballInOver: 1, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(2, { overNumber: 0, ballInOver: 2, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(3, { overNumber: 0, ballInOver: 3, batterRuns: 1, totalRuns: 1 }),
      makeDelivery(4, { overNumber: 0, ballInOver: 4, batterRuns: 2, totalRuns: 2 }),
      makeDelivery(5, { overNumber: 0, ballInOver: 5, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(6, { overNumber: 0, ballInOver: 6, batterRuns: 2, totalRuns: 2 }),
    ];

    const traj = buildInningsTrajectory(makeMatch(), balls, 1);
    assert.equal(traj.legalBalls, 6);
    assert.equal(traj.oversDisplay, '1.0');
    assert.equal(traj.totalRuns, 9);
    assert.equal(traj.points.at(-1)?.oversFloat, 1);
    assert.equal(traj.points.at(-1)?.runRate, 9);
    assert.equal(traj.overSummaries.length, 1);
    assert.equal(traj.overSummaries[0].legalBalls, 6);
    assert.equal(traj.overSummaries[0].runs, 9);
    assert.equal(traj.overSummaries[0].runRate, 9);
  });

  it('records wicket deliveries as distinct markers with cumulative wicket counts', () => {
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { ballInOver: 1, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(2, {
        ballInOver: 2,
        batterRuns: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: 'bowled',
        batterName: 'A. Sharma',
        bowlerName: 'M. Patel',
      }),
      makeDelivery(3, {
        ballInOver: 3,
        batterRuns: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: 'caught',
        batterName: 'P. Roy',
        bowlerName: 'M. Patel',
      }),
    ];

    const traj = buildInningsTrajectory(makeMatch(), balls, 1);
    assert.equal(traj.totalWickets, 2);
    assert.equal(traj.wicketPoints.length, 2);
    assert.equal(traj.wicketPoints[0].seq, 2);
    assert.equal(traj.wicketPoints[0].runs, 4);
    assert.equal(traj.wicketPoints[0].wickets, 1);
    assert.equal(traj.wicketPoints[0].oversLabel, '0.2');
    assert.equal(traj.wicketPoints[0].wicketType, 'bowled');
    assert.equal(traj.wicketPoints[1].seq, 3);
    assert.equal(traj.wicketPoints[1].wickets, 2);
    assert.equal(traj.wicketPoints[1].oversLabel, '0.3');
    assert.equal(traj.overSummaries[0].wickets, 2);
  });

  it('does not advance legal balls or over position on wides and no-balls', () => {
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { ballInOver: 1, batterRuns: 1, totalRuns: 1, isLegal: true }),
      makeDelivery(2, {
        ballInOver: 2,
        isLegal: false,
        batterRuns: 0,
        extraType: 'wide',
        extraRuns: 1,
        totalRuns: 1,
      }),
      makeDelivery(3, {
        ballInOver: 2,
        isLegal: false,
        batterRuns: 4,
        extraType: 'no_ball',
        extraRuns: 1,
        totalRuns: 5,
      }),
      makeDelivery(4, { ballInOver: 2, batterRuns: 0, totalRuns: 0, isLegal: true }),
      makeDelivery(5, {
        ballInOver: 3,
        isLegal: true,
        batterRuns: 0,
        extraType: 'leg_bye',
        extraRuns: 2,
        totalRuns: 2,
      }),
    ];

    const traj = buildInningsTrajectory(makeMatch(), balls, 1);
    assert.equal(traj.totalRuns, 9);
    assert.equal(traj.legalBalls, 3);
    assert.equal(traj.oversDisplay, '0.3');

    // Origin is index 0; legal ball 1 -> seq 1 (0.1), wide -> seq 2 (still 0.1), no-ball -> seq 3 (still 0.1)
    assert.equal(traj.points[1].oversLabel, '0.1');
    assert.equal(traj.points[2].oversLabel, '0.1');
    assert.equal(traj.points[2].runs, 2);
    assert.equal(traj.points[2].isLegal, false);
    assert.equal(traj.points[2].extraType, 'wide');

    assert.equal(traj.points[3].oversLabel, '0.1');
    assert.equal(traj.points[3].runs, 7);
    assert.equal(traj.points[3].oversFloat, traj.points[1].oversFloat);
    assert.equal(traj.points[3].extraType, 'no_ball');

    assert.equal(traj.points[4].oversLabel, '0.2');
    assert.equal(traj.points[5].oversLabel, '0.3');
    assert.equal(traj.points[5].runs, 9);
  });

  it('handles innings transitions and resolves team names correctly in innings 2', () => {
    const matchInInnings2 = makeMatch({
      currentInnings: 2,
      battingTeam: 'Coastal Titans',
      bowlingTeam: 'Royal Strikers',
      targetRuns: 15,
    });
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { innings: 1, overNumber: 0, ballInOver: 1, batterRuns: 6, totalRuns: 6 }),
      makeDelivery(2, { innings: 1, overNumber: 0, ballInOver: 2, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(3, { innings: 1, overNumber: 0, ballInOver: 3, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(4, { innings: 2, overNumber: 0, ballInOver: 1, batterRuns: 2, totalRuns: 2 }),
      makeDelivery(5, { innings: 2, overNumber: 0, ballInOver: 2, batterRuns: 6, totalRuns: 6 }),
    ];

    const data = buildMatchTrajectories(matchInInnings2, balls);
    assert.equal(data.matchId, 'match-traj-1');
    assert.equal(data.formatOvers, 20);
    assert.equal(data.innings1.teamName, 'Royal Strikers');
    assert.equal(data.innings1.totalRuns, 14);
    assert.equal(data.innings1.oversDisplay, '0.3');

    assert.ok(data.innings2 !== null);
    assert.equal(data.innings2.teamName, 'Coastal Titans');
    assert.equal(data.innings2.totalRuns, 8);
    assert.equal(data.innings2.oversDisplay, '0.2');
  });

  it('reconstructs trajectory cleanly from out-of-order deliveries (reload/replay)', () => {
    const balls: DeliveryRecord[] = [
      makeDelivery(3, { overNumber: 0, ballInOver: 3, batterRuns: 6, totalRuns: 6 }),
      makeDelivery(1, { overNumber: 0, ballInOver: 1, batterRuns: 1, totalRuns: 1 }),
      makeDelivery(4, { overNumber: 1, ballInOver: 1, batterRuns: 2, totalRuns: 2 }),
      makeDelivery(2, { overNumber: 0, ballInOver: 2, batterRuns: 4, totalRuns: 4 }),
    ];

    const traj = buildInningsTrajectory(makeMatch(), balls, 1);
    assert.deepEqual(
      traj.points.map((p) => p.seq),
      [0, 1, 2, 3, 4],
    );
    assert.deepEqual(
      traj.points.map((p) => p.runs),
      [0, 1, 5, 11, 13],
    );
    assert.deepEqual(
      traj.overSummaries.map((o) => o.overNumber),
      [1, 2],
    );
  });

  it('deduplicates replayed deliveries with matching seq values', () => {
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { ballInOver: 1, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(1, { ballInOver: 1, batterRuns: 4, totalRuns: 4 }),
      makeDelivery(2, { ballInOver: 2, batterRuns: 0, totalRuns: 0, isWicket: true, wicketType: 'lbw' }),
      makeDelivery(2, { ballInOver: 2, batterRuns: 0, totalRuns: 0, isWicket: true, wicketType: 'lbw' }),
    ];

    const traj = buildInningsTrajectory(makeMatch(), balls, 1);
    assert.equal(traj.deliveryCount, 2);
    assert.equal(traj.points.length, 3);
    assert.equal(traj.totalRuns, 4);
    assert.equal(traj.totalWickets, 1);
    assert.equal(traj.wicketPoints.length, 1);
  });

  it('isolates deliveries strictly by matchId when a fresh demo match replaces an old one', () => {
    const freshMatch = makeMatch({ id: 'fresh-demo-match' });
    const mixedBalls: DeliveryRecord[] = [
      makeDelivery(1, { matchId: 'old-demo-match', batterRuns: 6, totalRuns: 6 }),
      makeDelivery(2, { matchId: 'old-demo-match', batterRuns: 4, totalRuns: 4, isWicket: true, wicketType: 'caught' }),
      makeDelivery(1, { matchId: 'fresh-demo-match', batterRuns: 2, totalRuns: 2 }),
    ];

    const traj = buildMatchTrajectories(freshMatch, mixedBalls);
    assert.equal(traj.innings1.deliveryCount, 1);
    assert.equal(traj.innings1.totalRuns, 2);
    assert.equal(traj.innings1.totalWickets, 0);
    assert.equal(traj.innings2, null);
  });
});

describe('Innings scorecard builder sanity checks', () => {
  it('excludes byes/leg-byes from bowler runs, counts maidens, and deduplicates by seq', () => {
    const match = makeMatch();
    const balls: DeliveryRecord[] = [
      makeDelivery(1, { overNumber: 0, ballInOver: 1, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(2, { overNumber: 0, ballInOver: 2, batterRuns: 0, extraType: 'leg_bye', extraRuns: 2, totalRuns: 2 }),
      makeDelivery(3, { overNumber: 0, ballInOver: 3, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(4, { overNumber: 0, ballInOver: 4, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(5, { overNumber: 0, ballInOver: 5, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(6, { overNumber: 0, ballInOver: 6, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(6, { overNumber: 0, ballInOver: 6, batterRuns: 0, totalRuns: 0 }),
      makeDelivery(7, {
        overNumber: 1,
        ballInOver: 1,
        bowlerName: 'S. Khan',
        batterRuns: 0,
        extraType: 'wide',
        extraRuns: 1,
        totalRuns: 1,
        isLegal: false,
      }),
      makeDelivery(8, {
        overNumber: 1,
        ballInOver: 1,
        bowlerName: 'S. Khan',
        batterRuns: 4,
        totalRuns: 4,
      }),
      makeDelivery(9, {
        overNumber: 1,
        ballInOver: 2,
        bowlerName: 'S. Khan',
        batterRuns: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: 'run_out',
      }),
    ];

    const sc = buildInningsScorecard(match, balls, 1);
    assert.equal(sc.totalRuns, 7);
    assert.equal(sc.totalWickets, 1);
    assert.equal(sc.oversDisplay, '1.2');
    assert.equal(sc.extras.total, 3);
    assert.equal(sc.extras.legBye, 2);
    assert.equal(sc.extras.wide, 1);

    const patel = sc.bowlers.find((b) => b.name === 'M. Patel');
    assert.ok(patel);
    assert.equal(patel.runsConceded, 0);
    assert.equal(patel.maidens, 1);
    assert.equal(patel.oversDisplay, '1.0');

    const khan = sc.bowlers.find((b) => b.name === 'S. Khan');
    assert.ok(khan);
    assert.equal(khan.runsConceded, 5);
    assert.equal(khan.wickets, 0); // run out not credited to bowler
    assert.equal(khan.oversDisplay, '0.2');

    const batter = sc.batters.find((b) => b.name === 'A. Sharma');
    assert.ok(batter);
    assert.equal(batter.runs, 4);
    assert.equal(batter.balls, 8); // wide excluded from balls faced
    assert.equal(batter.fours, 1);
    assert.equal(batter.isOut, true);
    assert.equal(batter.dismissal, 'run out');
    assert.equal(sc.fallOfWickets.length, 1);
  });
});
