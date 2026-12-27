/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PREDICTION_BUCKETS, PREDICTION_WIN_POINTS } from '../../../shared/constants.ts';
import type { MatchStatus, PredictionBucket } from '../../../shared/contracts.ts';

export interface OverLockContext {
  readonly status: MatchStatus;
  readonly currentInnings: 1 | 2;
  readonly legalBalls: number;
  readonly hasAnyDeliveryInOver: boolean;
}

export interface PredictionEvaluation {
  readonly status: 'won' | 'lost';
  readonly actualRuns: number;
  readonly actualBucket: PredictionBucket;
  readonly pointsAwarded: number;
}

/** Validates whether an unknown value is a supported over prediction bucket. */
export function isValidPredictionBucket(value: unknown): value is PredictionBucket {
  return typeof value === 'string' && (PREDICTION_BUCKETS as readonly string[]).includes(value);
}

/** Maps total runs scored in an over (including extras) to its scoring bucket. */
export function runsToBucket(totalRuns: number): PredictionBucket {
  if (!Number.isInteger(totalRuns) || totalRuns < 0) {
    throw new RangeError('totalRuns must be a non-negative integer.');
  }
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Maps a 1-based cricket over number (1..formatOvers) to the 0-based
 * deliveries.over_number index stored in PostgreSQL (0..formatOvers - 1).
 */
export function toDeliveryOverIndex(overNumber: number): number {
  return overNumber - 1;
}

/**
 * Determines whether predictions for a given (innings, 1-based overNumber) are locked.
 *
 * Locking rules (strictly server-side):
 * - Any completed match locks all overs.
 * - Any innings prior to the current innings is locked.
 * - For the current innings, an over locks as soon as its first legal OR illegal ball
 *   has been recorded (so wides/no-balls on ball 1 immediately lock predictions), or if
 *   current legal balls already reached/exceeded the start of that over.
 */
export function isOverLocked(
  context: OverLockContext,
  innings: 1 | 2,
  overNumber: number,
): boolean {
  if (context.status === 'completed') {
    return true;
  }
  if (innings < context.currentInnings) {
    return true;
  }
  if (innings > context.currentInnings) {
    return false;
  }
  if (context.status === 'innings_break' && innings === 1) {
    return true;
  }
  const overStartLegalBall = toDeliveryOverIndex(overNumber) * 6;
  if (context.legalBalls > overStartLegalBall) {
    return true;
  }
  return context.hasAnyDeliveryInOver;
}

/** Deterministically evaluates a prediction against the final total runs of a completed over. */
export function evaluatePrediction(
  bucket: PredictionBucket,
  actualRuns: number,
): PredictionEvaluation {
  const actualBucket = runsToBucket(actualRuns);
  if (bucket === actualBucket) {
    return {
      status: 'won',
      actualRuns,
      actualBucket,
      pointsAwarded: PREDICTION_WIN_POINTS,
    };
  }
  return {
    status: 'lost',
    actualRuns,
    actualBucket,
    pointsAwarded: 0,
  };
}
