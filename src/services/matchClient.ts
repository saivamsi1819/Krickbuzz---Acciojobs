/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DeliveryRecord, MatchSnapshot } from '../../shared/contracts.ts';

export type MergeBallStatus = 'added' | 'duplicate' | 'gap';

export interface MergeBallResult {
  readonly balls: DeliveryRecord[];
  readonly lastSeq: number;
  readonly status: MergeBallStatus;
  readonly gapExpectedSeq: number | null;
}

/**
 * Pure idempotent delivery merger for client-side live & replay synchronization.
 * - Rejects stale/duplicate sequences.
 * - Detects gaps when incoming.seq > currentLastSeq + 1 without fabricating deliveries.
 * - Keeps deliveries strictly sorted in ascending sequence order.
 */
export function mergeBallIntoFeed(
  existing: readonly DeliveryRecord[],
  incoming: DeliveryRecord,
  currentLastSeq: number,
): MergeBallResult {
  if (incoming.seq <= currentLastSeq) {
    return {
      balls: [...existing],
      lastSeq: currentLastSeq,
      status: 'duplicate',
      gapExpectedSeq: null,
    };
  }

  if (existing.some((item) => item.seq === incoming.seq)) {
    return {
      balls: [...existing],
      lastSeq: Math.max(currentLastSeq, incoming.seq),
      status: 'duplicate',
      gapExpectedSeq: null,
    };
  }

  if (currentLastSeq > 0 && incoming.seq > currentLastSeq + 1) {
    return {
      balls: [...existing],
      lastSeq: currentLastSeq,
      status: 'gap',
      gapExpectedSeq: currentLastSeq + 1,
    };
  }

  if (currentLastSeq === 0 && existing.length === 0 && incoming.seq > 1) {
    return {
      balls: [...existing],
      lastSeq: currentLastSeq,
      status: 'gap',
      gapExpectedSeq: 1,
    };
  }

  const next = [...existing, incoming].sort((a, b) => a.seq - b.seq);
  return {
    balls: next,
    lastSeq: incoming.seq,
    status: 'added',
    gapExpectedSeq: null,
  };
}

/**
 * Selects the active (non-completed) match by default, falling back to the
 * most recently updated match if all matches are completed.
 */
export function pickDefaultMatch(matches: readonly MatchSnapshot[]): MatchSnapshot | null {
  if (matches.length === 0) {
    return null;
  }
  const active = matches.find((match) => match.status !== 'completed');
  if (active) {
    return active;
  }
  return matches[matches.length - 1];
}

export interface ChaseRequirement {
  readonly requiredRuns: number;
  readonly ballsRemaining: number;
  readonly requiredRunRate: number;
}

export function computeChaseRequirement(match: MatchSnapshot): ChaseRequirement | null {
  if (match.currentInnings !== 2 || match.targetRuns === null || match.status === 'completed') {
    return null;
  }
  const requiredRuns = Math.max(0, match.targetRuns - match.runs);
  const totalBalls = match.formatOvers * 6;
  const ballsRemaining = Math.max(0, totalBalls - match.legalBalls);
  const requiredRunRate =
    ballsRemaining > 0 ? Number(((requiredRuns * 6) / ballsRemaining).toFixed(2)) : 0;

  return {
    requiredRuns,
    ballsRemaining,
    requiredRunRate,
  };
}

export function getBallOutcomeLabel(ball: DeliveryRecord): {
  label: string;
  tone: 'neutral' | 'boundary' | 'wicket' | 'extra';
} {
  if (ball.isWicket) {
    return { label: 'W', tone: 'wicket' };
  }
  if (ball.extraType === 'wide') {
    return { label: `${ball.extraRuns}Wd`, tone: 'extra' };
  }
  if (ball.extraType === 'no_ball') {
    return {
      label: ball.batterRuns > 0 ? `${ball.batterRuns}+Nb` : 'Nb',
      tone: 'extra',
    };
  }
  if (ball.extraType === 'bye') {
    return { label: `${ball.extraRuns}B`, tone: 'extra' };
  }
  if (ball.extraType === 'leg_bye') {
    return { label: `${ball.extraRuns}Lb`, tone: 'extra' };
  }
  if (ball.batterRuns === 4) {
    return { label: '4', tone: 'boundary' };
  }
  if (ball.batterRuns === 6) {
    return { label: '6', tone: 'boundary' };
  }
  return { label: String(ball.batterRuns), tone: 'neutral' };
}
