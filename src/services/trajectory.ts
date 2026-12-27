/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DeliveryRecord, ExtraType, MatchSnapshot, WicketType } from '../../shared/contracts.ts';

export interface TrajectoryPoint {
  readonly seq: number;
  readonly innings: 1 | 2;
  /** Number of legal deliveries bowled in this innings up to this point. */
  readonly legalBalls: number;
  /** Exact over position on the X-axis using legal deliveries (wides/no-balls do not advance it). */
  readonly oversFloat: number;
  /** Cricket over notation (e.g. "0.0", "1.4", "20.0"). */
  readonly oversLabel: string;
  readonly runs: number;
  readonly wickets: number;
  readonly runRate: number;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly batterName: string | null;
  readonly bowlerName: string | null;
  readonly totalRuns: number;
  readonly extraType: ExtraType | null;
  readonly isLegal: boolean;
  readonly shortSummary: string | null;
  readonly overNumber: number;
  readonly ballInOver: number;
}

export interface OverTrajectoryPoint {
  /** 0-based internal over index from DeliveryRecord.overNumber. */
  readonly overIndex: number;
  /** 1-based human cricket over number. */
  readonly overNumber: number;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly cumulativeRuns: number;
  readonly cumulativeWickets: number;
  readonly runRate: number;
}

export interface InningsTrajectory {
  readonly innings: 1 | 2;
  readonly teamName: string;
  readonly points: readonly TrajectoryPoint[];
  readonly wicketPoints: readonly TrajectoryPoint[];
  readonly overSummaries: readonly OverTrajectoryPoint[];
  readonly totalRuns: number;
  readonly totalWickets: number;
  readonly legalBalls: number;
  readonly oversDisplay: string;
  readonly deliveryCount: number;
}

export interface MatchTrajectoryData {
  readonly matchId: string;
  readonly formatOvers: number;
  readonly innings1: InningsTrajectory;
  readonly innings2: InningsTrajectory | null;
}

function formatLegalBallsAsOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.trunc(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function resolveInningsTeamName(match: MatchSnapshot, innings: 1 | 2): string {
  if (match.currentInnings === 1) {
    return innings === 1 ? match.battingTeam : match.bowlingTeam;
  }
  // In innings 2, the currently bowling team batted first.
  return innings === 1 ? match.bowlingTeam : match.battingTeam;
}

/**
 * Deduplicates deliveries strictly by matchId + innings + seq and returns them
 * ordered ascending by seq. Prevents duplicate chart points during WS replay or reconnect.
 */
function normalizeInningsDeliveries(
  matchId: string,
  balls: readonly DeliveryRecord[],
  innings: 1 | 2,
): DeliveryRecord[] {
  const bySeq = new Map<number, DeliveryRecord>();
  for (const ball of balls) {
    if (ball.matchId !== matchId || ball.innings !== innings) {
      continue;
    }
    if (!bySeq.has(ball.seq)) {
      bySeq.set(ball.seq, ball);
    }
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Builds an authoritative cumulative innings trajectory (worm + over-by-over summary)
 * strictly from persisted deliveries.
 * - Always starts at 0.0 overs, 0 runs, 0 wickets.
 * - Advances over positioning only on legal deliveries (wides/no-balls stay at the same legal count).
 * - Tracks extras and wickets accurately without inventing deliveries.
 */
export function buildInningsTrajectory(
  match: MatchSnapshot,
  balls: readonly DeliveryRecord[],
  innings: 1 | 2,
): InningsTrajectory {
  const teamName = resolveInningsTeamName(match, innings);
  const deliveries = normalizeInningsDeliveries(match.id, balls, innings);

  const origin: TrajectoryPoint = {
    seq: 0,
    innings,
    legalBalls: 0,
    oversFloat: 0,
    oversLabel: '0.0',
    runs: 0,
    wickets: 0,
    runRate: 0,
    isWicket: false,
    wicketType: null,
    batterName: null,
    bowlerName: null,
    totalRuns: 0,
    extraType: null,
    isLegal: true,
    shortSummary: null,
    overNumber: 0,
    ballInOver: 0,
  };

  const points: TrajectoryPoint[] = [origin];
  const wicketPoints: TrajectoryPoint[] = [];
  const overMap = new Map<
    number,
    { runs: number; wickets: number; legalBalls: number; cumulativeRuns: number; cumulativeWickets: number }
  >();

  let cumulativeRuns = 0;
  let cumulativeWickets = 0;
  let cumulativeLegalBalls = 0;

  for (const ball of deliveries) {
    cumulativeRuns += Math.max(0, ball.totalRuns);
    if (ball.isWicket) {
      cumulativeWickets += 1;
    }
    if (ball.isLegal) {
      cumulativeLegalBalls += 1;
    }

    const oversFloat = cumulativeLegalBalls / 6;
    const oversLabel = formatLegalBallsAsOvers(cumulativeLegalBalls);
    const runRate = computeRunRate(cumulativeRuns, cumulativeLegalBalls);

    const point: TrajectoryPoint = {
      seq: ball.seq,
      innings,
      legalBalls: cumulativeLegalBalls,
      oversFloat,
      oversLabel,
      runs: cumulativeRuns,
      wickets: cumulativeWickets,
      runRate,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      batterName: ball.batterName,
      bowlerName: ball.bowlerName,
      totalRuns: ball.totalRuns,
      extraType: ball.extraType,
      isLegal: ball.isLegal,
      shortSummary: ball.shortSummary,
      overNumber: ball.overNumber,
      ballInOver: ball.ballInOver,
    };

    points.push(point);
    if (ball.isWicket) {
      wicketPoints.push(point);
    }

    const overEntry = overMap.get(ball.overNumber) ?? {
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      cumulativeRuns: 0,
      cumulativeWickets: 0,
    };
    overEntry.runs += Math.max(0, ball.totalRuns);
    if (ball.isWicket) overEntry.wickets += 1;
    if (ball.isLegal) overEntry.legalBalls += 1;
    overEntry.cumulativeRuns = cumulativeRuns;
    overEntry.cumulativeWickets = cumulativeWickets;
    overMap.set(ball.overNumber, overEntry);
  }

  let runningLegalForRate = 0;
  const overSummaries: OverTrajectoryPoint[] = [...overMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([overIndex, entry]) => {
      runningLegalForRate += entry.legalBalls;
      return {
        overIndex,
        overNumber: overIndex + 1,
        runs: entry.runs,
        wickets: entry.wickets,
        legalBalls: entry.legalBalls,
        cumulativeRuns: entry.cumulativeRuns,
        cumulativeWickets: entry.cumulativeWickets,
        runRate: computeRunRate(entry.cumulativeRuns, runningLegalForRate),
      };
    });

  return {
    innings,
    teamName,
    points,
    wicketPoints,
    overSummaries,
    totalRuns: cumulativeRuns,
    totalWickets: cumulativeWickets,
    legalBalls: cumulativeLegalBalls,
    oversDisplay: formatLegalBallsAsOvers(cumulativeLegalBalls),
    deliveryCount: deliveries.length,
  };
}

/**
 * Builds structured trajectory data for both innings of a match, ready for
 * single-innings or side-by-side dual-innings worm comparison.
 */
export function buildMatchTrajectories(
  match: MatchSnapshot,
  balls: readonly DeliveryRecord[],
): MatchTrajectoryData {
  const innings1 = buildInningsTrajectory(match, balls, 1);
  const hasInnings2Deliveries = balls.some((b) => b.matchId === match.id && b.innings === 2);
  const innings2 =
    match.currentInnings === 2 || hasInnings2Deliveries
      ? buildInningsTrajectory(match, balls, 2)
      : null;

  return {
    matchId: match.id,
    formatOvers: match.formatOvers,
    innings1,
    innings2,
  };
}
