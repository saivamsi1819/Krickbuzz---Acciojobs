/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  MatchStatus,
  PredictionBucket,
  PredictionRecord,
  PredictionStatus,
  WsPredictionSettledPayload,
} from '../../../shared/contracts.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { evaluatePrediction, isOverLocked, toDeliveryOverIndex } from './scoring.ts';

interface PredictionRow {
  id: string | number;
  match_id: string;
  user_id: string;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
  points_awarded: number;
  created_at: Date | string;
  settled_at: Date | string | null;
}

interface LockedMatchRow {
  id: string;
  status: MatchStatus;
  format_overs: number;
  current_innings: number;
  legal_balls: number;
}

interface LeaderboardRow {
  rank: string | number;
  user_id: string;
  name: string;
  points: string | number;
  won: string | number;
  lost: string | number;
  total_settled: string | number;
}

export interface CreatePredictionInput {
  readonly matchId: string;
  readonly userId: string;
  readonly innings: 1 | 2;
  readonly overNumber: number;
  readonly bucket: PredictionBucket;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPredictionRow(row: PredictionRow): PredictionRecord {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    userId: row.user_id,
    innings: row.innings === 2 ? 2 : 1,
    overNumber: row.over_number,
    bucket: row.bucket,
    status: row.status,
    actualRuns: row.actual_runs,
    actualBucket: row.actual_bucket,
    pointsAwarded: row.points_awarded,
    createdAt: toIsoString(row.created_at),
    settledAt: row.settled_at ? toIsoString(row.settled_at) : null,
  };
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === '23505'
  );
}

/**
 * Inserts a new prediction inside a locked match transaction.
 * Enforces:
 * - match exists and is not completed
 * - innings in {1, 2} and overNumber in 1..format_overs
 * - over has not started (including wide/no-ball deliveries)
 * - one prediction per (user_id, match_id, innings, over_number)
 */
export async function createPrediction(
  pool: pg.Pool,
  input: CreatePredictionInput,
): Promise<PredictionRecord> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const matchResult = await client.query<LockedMatchRow>(
      `SELECT id, status, format_overs, current_innings, legal_balls
       FROM matches
       WHERE id = $1
       FOR UPDATE`,
      [input.matchId],
    );

    const match = matchResult.rows[0];
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${input.matchId}" was not found.`);
    }

    if (match.status === 'completed') {
      throw new AppError(
        409,
        'MATCH_COMPLETED',
        'Predictions are closed because this match has completed.',
      );
    }

    if (input.overNumber < 1 || input.overNumber > match.format_overs) {
      throw new AppError(
        400,
        'INVALID_OVER_NUMBER',
        `Over number must be between 1 and ${match.format_overs}.`,
      );
    }

    const deliveryOverIndex = toDeliveryOverIndex(input.overNumber);
    const deliveryCheck = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM deliveries
         WHERE match_id = $1 AND innings = $2 AND over_number = $3
       ) AS exists`,
      [input.matchId, input.innings, deliveryOverIndex],
    );

    const hasAnyDeliveryInOver = Boolean(deliveryCheck.rows[0]?.exists);
    const locked = isOverLocked(
      {
        status: match.status,
        currentInnings: match.current_innings === 2 ? 2 : 1,
        legalBalls: match.legal_balls,
        hasAnyDeliveryInOver,
      },
      input.innings,
      input.overNumber,
    );

    if (locked) {
      throw new AppError(
        409,
        'OVER_LOCKED',
        `Over ${input.overNumber} of innings ${input.innings} has already started and is locked.`,
      );
    }

    let inserted: pg.QueryResult<PredictionRow>;
    try {
      inserted = await client.query<PredictionRow>(
        `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_id, innings, over_number, bucket, status,
                   actual_runs, actual_bucket, points_awarded, created_at, settled_at`,
        [input.matchId, input.userId, input.innings, input.overNumber, input.bucket],
      );
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new AppError(
          409,
          'DUPLICATE_PREDICTION',
          `You have already submitted a prediction for innings ${input.innings}, over ${input.overNumber}.`,
        );
      }
      throw err;
    }

    await client.query('COMMIT');
    return mapPredictionRow(inserted.rows[0]!);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Returns all predictions belonging to the authenticated user for a given match. */
export async function getUserPredictions(
  pool: pg.Pool,
  matchId: string,
  userId: string,
): Promise<PredictionRecord[]> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists`,
    [matchId],
  );
  if (!existsResult.rows[0]?.exists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const result = await pool.query<PredictionRow>(
    `SELECT id, match_id, user_id, innings, over_number, bucket, status,
            actual_runs, actual_bucket, points_awarded, created_at, settled_at
     FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY innings ASC, over_number ASC, id ASC`,
    [matchId, userId],
  );

  return result.rows.map(mapPredictionRow);
}

/**
 * Idempotently settles all pending predictions for a completed over.
 *
 * Requires exactly 6 legal deliveries recorded in `deliveries` for (matchId, innings, overNumber - 1).
 * Uses `SELECT ... FOR UPDATE` + `WHERE status = 'pending'` so duplicate or concurrent settlement
 * calls never double-award points.
 */
export async function settleCompletedOver(
  pool: pg.Pool,
  matchId: string,
  innings: 1 | 2,
  overNumber: number,
): Promise<WsPredictionSettledPayload | null> {
  if (overNumber < 1) {
    return null;
  }
  const deliveryOverIndex = toDeliveryOverIndex(overNumber);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const overStats = await client.query<{ legal_count: string | number; total_runs: string | number }>(
      `SELECT
         COUNT(*) FILTER (WHERE is_legal = TRUE) AS legal_count,
         COALESCE(SUM(total_runs), 0) AS total_runs
       FROM deliveries
       WHERE match_id = $1 AND innings = $2 AND over_number = $3`,
      [matchId, innings, deliveryOverIndex],
    );

    const legalCount = Number(overStats.rows[0]?.legal_count ?? 0);
    if (legalCount !== 6) {
      await client.query('ROLLBACK');
      return null;
    }

    const totalRuns = Number(overStats.rows[0]?.total_runs ?? 0);

    const pendingRows = await client.query<{ id: string | number; bucket: PredictionBucket }>(
      `SELECT id, bucket
       FROM predictions
       WHERE match_id = $1 AND innings = $2 AND over_number = $3 AND status = 'pending'
       FOR UPDATE`,
      [matchId, innings, overNumber],
    );

    if (pendingRows.rows.length === 0) {
      await client.query('COMMIT');
      return null;
    }

    let settledCount = 0;
    let actualBucket: PredictionBucket | null = null;

    for (const row of pendingRows.rows) {
      const evalResult = evaluatePrediction(row.bucket, totalRuns);
      actualBucket = evalResult.actualBucket;
      const updateResult = await client.query(
        `UPDATE predictions
         SET status = $1,
             actual_runs = $2,
             actual_bucket = $3,
             points_awarded = $4,
             settled_at = NOW()
         WHERE id = $5 AND status = 'pending'`,
        [
          evalResult.status,
          evalResult.actualRuns,
          evalResult.actualBucket,
          evalResult.pointsAwarded,
          row.id,
        ],
      );
      settledCount += updateResult.rowCount ?? 0;
    }

    await client.query('COMMIT');

    if (settledCount === 0) {
      return null;
    }

    return {
      matchId,
      innings,
      overNumber,
      settledCount,
      actualRuns: totalRuns,
      actualBucket,
      outcome: 'scored',
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Voids pending predictions for incomplete or unplayed overs when an innings finishes
 * or the match completes. Idempotent (touches only `status = 'pending'`).
 */
export async function voidIncompleteOvers(
  pool: pg.Pool,
  matchId: string,
  finishedInnings: 1 | 2 | 'all',
): Promise<WsPredictionSettledPayload[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updated =
      finishedInnings === 'all'
        ? await client.query<{ innings: number; over_number: number }>(
            `UPDATE predictions
             SET status = 'void',
                 actual_runs = NULL,
                 actual_bucket = NULL,
                 points_awarded = 0,
                 settled_at = NOW()
             WHERE match_id = $1 AND status = 'pending'
             RETURNING innings, over_number`,
            [matchId],
          )
        : await client.query<{ innings: number; over_number: number }>(
            `UPDATE predictions
             SET status = 'void',
                 actual_runs = NULL,
                 actual_bucket = NULL,
                 points_awarded = 0,
                 settled_at = NOW()
             WHERE match_id = $1 AND innings = $2 AND status = 'pending'
             RETURNING innings, over_number`,
            [matchId, finishedInnings],
          );

    await client.query('COMMIT');

    const counts = new Map<string, { innings: 1 | 2; overNumber: number; settledCount: number }>();
    for (const row of updated.rows) {
      const inn: 1 | 2 = row.innings === 2 ? 2 : 1;
      const key = `${inn}:${row.over_number}`;
      const existing = counts.get(key);
      if (existing) {
        existing.settledCount += 1;
      } else {
        counts.set(key, { innings: inn, overNumber: row.over_number, settledCount: 1 });
      }
    }

    return [...counts.values()].map((item) => ({
      matchId,
      innings: item.innings,
      overNumber: item.overNumber,
      settledCount: item.settledCount,
      actualRuns: null,
      actualBucket: null,
      outcome: 'voided' as const,
    }));
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Computes the match-specific leaderboard directly from persisted settled (`won`/`lost`)
 * predictions joined with `users`. Uses standard competition ranking (`RANK()`),
 * deterministic secondary sorting, and returns zero fabricated rows.
 */
export async function getMatchLeaderboard(
  pool: pg.Pool,
  matchId: string,
  limit = 50,
  offset = 0,
): Promise<LeaderboardResponse> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists`,
    [matchId],
  );
  if (!existsResult.rows[0]?.exists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const countResult = await pool.query<{ total: string | number }>(
    `SELECT COUNT(DISTINCT user_id) AS total
     FROM predictions
     WHERE match_id = $1 AND status IN ('won', 'lost')`,
    [matchId],
  );
  const total = Number(countResult.rows[0]?.total ?? 0);

  const rowsResult = await pool.query<LeaderboardRow>(
    `WITH user_totals AS (
       SELECT
         p.user_id,
         u.name,
         SUM(p.points_awarded)::INTEGER AS points,
         COUNT(*) FILTER (WHERE p.status = 'won')::INTEGER AS won,
         COUNT(*) FILTER (WHERE p.status = 'lost')::INTEGER AS lost,
         COUNT(*)::INTEGER AS total_settled
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 AND p.status IN ('won', 'lost')
       GROUP BY p.user_id, u.name
     )
     SELECT
       RANK() OVER (ORDER BY points DESC, won DESC, total_settled ASC)::INTEGER AS rank,
       user_id,
       name,
       points,
       won,
       lost,
       total_settled
     FROM user_totals
     ORDER BY points DESC, won DESC, total_settled ASC, LOWER(name) ASC, user_id ASC
     LIMIT $2 OFFSET $3`,
    [matchId, limit, offset],
  );

  const entries: LeaderboardEntry[] = rowsResult.rows.map((row) => {
    const won = Number(row.won);
    const lost = Number(row.lost);
    const totalSettled = Number(row.total_settled);
    const accuracyPct = totalSettled > 0 ? Math.round((won / totalSettled) * 1000) / 10 : 0;
    return {
      rank: Number(row.rank),
      userId: row.user_id,
      name: row.name,
      points: Number(row.points),
      won,
      lost,
      totalSettled,
      accuracyPct,
    };
  });

  return {
    matchId,
    entries,
    total,
  };
}
