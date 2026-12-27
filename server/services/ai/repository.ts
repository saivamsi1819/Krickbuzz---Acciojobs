/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import { MAX_BALLS_PAGE_LIMIT } from '../../../shared/constants.ts';
import type {
  CommentaryRecord,
  CommentarySource,
  DeliveryRecord,
  MatchSnapshot,
} from '../../../shared/contracts.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { getMatchById } from '../match/index.ts';
import type {
  BatterStatsSummary,
  BowlerStatsSummary,
  LastWicketSummary,
  MatchQaContext,
} from './fallback.ts';

interface CommentaryRow {
  id: string | number;
  match_id: string;
  seq: string | number;
  commentary: string;
  source: CommentarySource;
  model: string | null;
  created_at: Date | string;
}

interface DeliveryStatsRow {
  seq: string | number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  is_legal: boolean;
  batter_name: string;
  bowler_name: string;
  batter_runs: number;
  extra_type: DeliveryRecord['extraType'];
  extra_runs: number;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: DeliveryRecord['wicketType'];
  short_summary: string;
}

export interface SaveCommentaryInput {
  readonly matchId: string;
  readonly seq: number;
  readonly commentary: string;
  readonly source: CommentarySource;
  readonly model: string | null;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCommentaryRow(row: CommentaryRow): CommentaryRecord {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    seq: Number(row.seq),
    commentary: row.commentary,
    source: row.source,
    model: row.model,
    createdAt: toIsoString(row.created_at),
  };
}

/**
 * Idempotently persists commentary for a committed delivery.
 * Returns null if commentary already exists for (match_id, seq) so duplicate
 * broadcasts never occur on retries or restarts.
 */
export async function saveDeliveryCommentary(
  pool: pg.Pool,
  input: SaveCommentaryInput,
): Promise<CommentaryRecord | null> {
  const result = await pool.query<CommentaryRow>(
    `INSERT INTO delivery_commentary (match_id, seq, commentary, source, model)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (match_id, seq) DO NOTHING
     RETURNING id, match_id, seq, commentary, source, model, created_at`,
    [input.matchId, input.seq, input.commentary, input.source, input.model],
  );
  const row = result.rows[0];
  return row ? mapCommentaryRow(row) : null;
}

/**
 * Upgrades an existing deterministic fallback row to Gemini commentary in place
 * without creating duplicate commentary rows or overwriting an existing Gemini entry.
 */
export async function upgradeDeliveryCommentaryToGemini(
  pool: pg.Pool,
  input: { matchId: string; seq: number; commentary: string; model: string },
): Promise<CommentaryRecord | null> {
  const result = await pool.query<CommentaryRow>(
    `UPDATE delivery_commentary
     SET commentary = $3, source = 'gemini', model = $4
     WHERE match_id = $1 AND seq = $2 AND source = 'fallback'
     RETURNING id, match_id, seq, commentary, source, model, created_at`,
    [input.matchId, input.seq, input.commentary, input.model],
  );
  const row = result.rows[0];
  return row ? mapCommentaryRow(row) : null;
}

/** Returns the batter's cumulative batter_runs in this innings up through maxSeq (used for 50/100 milestones). */
export async function getBatterRunsInInnings(
  pool: pg.Pool,
  matchId: string,
  innings: 1 | 2,
  batterName: string,
  maxSeq: number,
): Promise<number> {
  const result = await pool.query<{ runs: string | number }>(
    `SELECT COALESCE(SUM(batter_runs), 0)::int AS runs
     FROM deliveries
     WHERE match_id = $1 AND innings = $2 AND batter_name = $3 AND seq <= $4`,
    [matchId, innings, batterName, maxSeq],
  );
  return Number(result.rows[0]?.runs ?? 0);
}

/**
 * Fetches persisted commentary for a match strictly ordered ascending by seq.
 */
export async function getMatchCommentary(
  pool: pg.Pool,
  matchId: string,
  sinceSeq = 0,
  limit = MAX_BALLS_PAGE_LIMIT,
): Promise<CommentaryRecord[]> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists`,
    [matchId],
  );
  if (!existsResult.rows[0]?.exists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const boundedLimit = Math.min(Math.max(1, limit), MAX_BALLS_PAGE_LIMIT);
  const result = await pool.query<CommentaryRow>(
    `SELECT id, match_id, seq, commentary, source, model, created_at
     FROM delivery_commentary
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq ASC
     LIMIT $3`,
    [matchId, sinceSeq, boundedLimit],
  );
  return result.rows.map(mapCommentaryRow);
}

/**
 * Builds a strictly match-isolated MatchQaContext directly from PostgreSQL.
 * Never reads rows from any other match.
 */
export async function getMatchQaContext(
  pool: pg.Pool,
  matchId: string,
): Promise<MatchQaContext> {
  const match: MatchSnapshot | null = await getMatchById(pool, matchId);
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const result = await pool.query<DeliveryStatsRow>(
    `SELECT seq, innings, over_number, ball_in_over, is_legal, batter_name, bowler_name,
            batter_runs, extra_type, extra_runs, total_runs, is_wicket, wicket_type, short_summary
     FROM deliveries
     WHERE match_id = $1
     ORDER BY seq ASC`,
    [matchId],
  );

  const batterMap = new Map<
    string,
    { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }
  >();
  const bowlerMap = new Map<
    string,
    { name: string; legalBalls: number; runsConceded: number; wickets: number }
  >();
  let lastWicket: LastWicketSummary | null = null;

  for (const row of result.rows) {
    // Batter stats scoped to deliveries faced
    const bCur = batterMap.get(row.batter_name) ?? {
      name: row.batter_name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
    };
    bCur.runs += row.batter_runs;
    if (row.extra_type !== 'wide') {
      bCur.balls += 1;
    }
    if (row.batter_runs === 4) bCur.fours += 1;
    if (row.batter_runs === 6) bCur.sixes += 1;
    if (row.is_wicket) bCur.isOut = true;
    batterMap.set(row.batter_name, bCur);

    // Bowler stats (byes/leg-byes not charged to bowler)
    const bwCur = bowlerMap.get(row.bowler_name) ?? {
      name: row.bowler_name,
      legalBalls: 0,
      runsConceded: 0,
      wickets: 0,
    };
    if (row.is_legal) bwCur.legalBalls += 1;
    if (row.extra_type !== 'bye' && row.extra_type !== 'leg_bye') {
      bwCur.runsConceded += row.total_runs;
    }
    if (row.is_wicket && row.wicket_type !== 'run_out') {
      bwCur.wickets += 1;
    }
    bowlerMap.set(row.bowler_name, bwCur);

    if (row.is_wicket) {
      lastWicket = {
        seq: Number(row.seq),
        innings: row.innings === 2 ? 2 : 1,
        overBall: `${row.over_number}.${row.ball_in_over}`,
        batterName: row.batter_name,
        bowlerName: row.bowler_name,
        wicketType: row.wicket_type,
      };
    }
  }

  const batters: BatterStatsSummary[] = [...batterMap.values()].sort(
    (a, b) => b.runs - a.runs || a.balls - b.balls,
  );
  const bowlers: BowlerStatsSummary[] = [...bowlerMap.values()].sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
  );

  const recentDeliveries = result.rows.slice(-18).map((row) => ({
    seq: Number(row.seq),
    innings: (row.innings === 2 ? 2 : 1) as 1 | 2,
    overNumber: row.over_number,
    ballInOver: row.ball_in_over,
    batterName: row.batter_name,
    bowlerName: row.bowler_name,
    totalRuns: row.total_runs,
    extraType: row.extra_type,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    shortSummary: row.short_summary,
  }));

  return {
    match,
    totalBallsRecorded: result.rows.length,
    batters,
    bowlers,
    lastWicket,
    recentDeliveries,
  };
}
