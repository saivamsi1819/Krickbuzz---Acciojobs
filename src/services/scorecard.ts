/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DeliveryRecord, MatchSnapshot } from '../../shared/contracts.ts';

export interface BatterScorecardRow {
  readonly name: string;
  readonly runs: number;
  readonly balls: number;
  readonly fours: number;
  readonly sixes: number;
  readonly strikeRate: number;
  readonly isOut: boolean;
  readonly dismissal: string | null;
}

export interface BowlerScorecardRow {
  readonly name: string;
  readonly legalBalls: number;
  readonly oversDisplay: string;
  readonly maidens: number;
  readonly runsConceded: number;
  readonly wickets: number;
  readonly economy: number;
}

export interface FallOfWicketRow {
  readonly wicketNumber: number;
  readonly score: number;
  readonly oversLabel: string;
  readonly batterName: string;
  readonly seq: number;
}

export interface ExtrasBreakdown {
  readonly total: number;
  readonly wide: number;
  readonly noBall: number;
  readonly bye: number;
  readonly legBye: number;
}

export interface InningsScorecard {
  readonly innings: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly totalRuns: number;
  readonly totalWickets: number;
  readonly legalBalls: number;
  readonly oversDisplay: string;
  readonly runRate: number;
  readonly batters: readonly BatterScorecardRow[];
  readonly bowlers: readonly BowlerScorecardRow[];
  readonly extras: ExtrasBreakdown;
  readonly fallOfWickets: readonly FallOfWicketRow[];
}

function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.trunc(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

function formatDismissal(ball: DeliveryRecord): string {
  const type = ball.wicketType ? ball.wicketType.replace('_', ' ') : 'out';
  if (ball.wicketType === 'run_out') {
    return `run out`;
  }
  return `${type} b ${ball.bowlerName}`;
}

/**
 * Computes an authoritative innings scorecard strictly from persisted deliveries
 * for the selected match, deduplicating by seq.
 */
export function buildInningsScorecard(
  match: MatchSnapshot,
  balls: readonly DeliveryRecord[],
  innings: 1 | 2,
): InningsScorecard {
  const battingTeam =
    match.currentInnings === 1
      ? innings === 1
        ? match.battingTeam
        : match.bowlingTeam
      : innings === 1
        ? match.bowlingTeam
        : match.battingTeam;
  const bowlingTeam = battingTeam === match.teamHome ? match.teamAway : match.teamHome;

  const bySeq = new Map<number, DeliveryRecord>();
  for (const ball of balls) {
    if (ball.matchId === match.id && ball.innings === innings && !bySeq.has(ball.seq)) {
      bySeq.set(ball.seq, ball);
    }
  }
  const deliveries = [...bySeq.values()].sort((a, b) => a.seq - b.seq);

  const batterMap = new Map<
    string,
    { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean; dismissal: string | null }
  >();
  const bowlerMap = new Map<
    string,
    { name: string; legalBalls: number; runsConceded: number; wickets: number; overs: Map<number, { legal: number; runs: number }> }
  >();
  const fallOfWickets: FallOfWicketRow[] = [];

  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let wide = 0;
  let noBall = 0;
  let bye = 0;
  let legBye = 0;

  for (const ball of deliveries) {
    totalRuns += ball.totalRuns;
    if (ball.isLegal) legalBalls += 1;

    if (ball.extraType === 'wide') wide += ball.extraRuns;
    else if (ball.extraType === 'no_ball') noBall += ball.extraRuns;
    else if (ball.extraType === 'bye') bye += ball.extraRuns;
    else if (ball.extraType === 'leg_bye') legBye += ball.extraRuns;

    const bEntry = batterMap.get(ball.batterName) ?? {
      name: ball.batterName,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissal: null,
    };
    bEntry.runs += ball.batterRuns;
    if (ball.extraType !== 'wide') {
      bEntry.balls += 1;
    }
    if (ball.batterRuns === 4) bEntry.fours += 1;
    if (ball.batterRuns === 6) bEntry.sixes += 1;
    if (ball.isWicket) {
      bEntry.isOut = true;
      bEntry.dismissal = formatDismissal(ball);
    }
    batterMap.set(ball.batterName, bEntry);

    const bwEntry = bowlerMap.get(ball.bowlerName) ?? {
      name: ball.bowlerName,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
      overs: new Map<number, { legal: number; runs: number }>(),
    };
    const bowlerRuns =
      ball.extraType === 'bye' || ball.extraType === 'leg_bye' ? 0 : ball.totalRuns;
    if (ball.isLegal) bwEntry.legalBalls += 1;
    bwEntry.runsConceded += bowlerRuns;
    if (ball.isWicket && ball.wicketType !== 'run_out') {
      bwEntry.wickets += 1;
    }
    const overStats = bwEntry.overs.get(ball.overNumber) ?? { legal: 0, runs: 0 };
    if (ball.isLegal) overStats.legal += 1;
    overStats.runs += bowlerRuns;
    bwEntry.overs.set(ball.overNumber, overStats);
    bowlerMap.set(ball.bowlerName, bwEntry);

    if (ball.isWicket) {
      totalWickets += 1;
      fallOfWickets.push({
        wicketNumber: totalWickets,
        score: totalRuns,
        oversLabel: formatOvers(legalBalls),
        batterName: ball.batterName,
        seq: ball.seq,
      });
    }
  }

  const batters: BatterScorecardRow[] = [...batterMap.values()].map((b) => ({
    name: b.name,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
    isOut: b.isOut,
    dismissal: b.dismissal,
  }));

  const bowlers: BowlerScorecardRow[] = [...bowlerMap.values()].map((bw) => {
    let maidens = 0;
    for (const o of bw.overs.values()) {
      if (o.legal === 6 && o.runs === 0) {
        maidens += 1;
      }
    }
    return {
      name: bw.name,
      legalBalls: bw.legalBalls,
      oversDisplay: formatOvers(bw.legalBalls),
      maidens,
      runsConceded: bw.runsConceded,
      wickets: bw.wickets,
      economy: bw.legalBalls > 0 ? Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)) : 0,
    };
  });

  return {
    innings,
    battingTeam,
    bowlingTeam,
    totalRuns,
    totalWickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: legalBalls > 0 ? Number(((totalRuns * 6) / legalBalls).toFixed(2)) : 0,
    batters,
    bowlers,
    extras: {
      total: wide + noBall + bye + legBye,
      wide,
      noBall,
      bye,
      legBye,
    },
    fallOfWickets,
  };
}
