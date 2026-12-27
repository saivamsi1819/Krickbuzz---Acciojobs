/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type pg from 'pg';
import type {
  DeliveryRecord,
  ExtraType,
  MatchSnapshot,
  MatchStatus,
  WicketType,
} from '../../../shared/contracts.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import {
  applyDeliveryToMatch,
  createInitialMatchState,
  DEFAULT_AWAY_LINEUP,
  DEFAULT_HOME_LINEUP,
  toMatchSnapshot,
} from './scoring.ts';
import type { DeliveryInput, MatchDomainState, MatchStateJson } from './scoring.ts';

interface MatchRow {
  id: string;
  title: string;
  status: MatchStatus;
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
  last_seq: string | number;
  result_summary: string | null;
  state_json: Partial<MatchStateJson> | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface DeliveryRow {
  id: string | number;
  match_id: string;
  seq: string | number;
  innings: 1 | 2;
  over_number: number;
  ball_in_over: number;
  is_legal: boolean;
  batter_name: string;
  bowler_name: string;
  batter_runs: number;
  extra_type: ExtraType | null;
  extra_runs: number;
  total_runs: number;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  short_summary: string;
  created_at: Date | string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function normalizeStateJson(raw: Partial<MatchStateJson> | null): MatchStateJson {
  return {
    homeLineup: Array.isArray(raw?.homeLineup) && raw.homeLineup.length >= 2
      ? raw.homeLineup
      : DEFAULT_HOME_LINEUP,
    awayLineup: Array.isArray(raw?.awayLineup) && raw.awayLineup.length >= 2
      ? raw.awayLineup
      : DEFAULT_AWAY_LINEUP,
    strikerIndex: typeof raw?.strikerIndex === 'number' ? raw.strikerIndex : 0,
    nonStrikerIndex: typeof raw?.nonStrikerIndex === 'number' ? raw.nonStrikerIndex : 1,
    nextBatterIndex: typeof raw?.nextBatterIndex === 'number' ? raw.nextBatterIndex : 2,
    bowlerIndex: typeof raw?.bowlerIndex === 'number' ? raw.bowlerIndex : 6,
    innings1Summary: raw?.innings1Summary ?? null,
  };
}

function rowToDomainState(row: MatchRow): MatchDomainState {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    teamHome: row.team_home,
    teamAway: row.team_away,
    formatOvers: Number(row.format_overs),
    currentInnings: Number(row.current_innings) === 2 ? 2 : 1,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: Number(row.runs),
    wickets: Number(row.wickets),
    legalBalls: Number(row.legal_balls),
    targetRuns: row.target_runs === null ? null : Number(row.target_runs),
    lastSeq: Number(row.last_seq),
    resultSummary: row.result_summary,
    stateJson: normalizeStateJson(row.state_json),
  };
}

function rowToMatchSnapshot(row: MatchRow): MatchSnapshot {
  return toMatchSnapshot(rowToDomainState(row), {
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  });
}

function rowToDeliveryRecord(row: DeliveryRow): DeliveryRecord {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    seq: Number(row.seq),
    innings: Number(row.innings) === 2 ? 2 : 1,
    overNumber: Number(row.over_number),
    ballInOver: Number(row.ball_in_over),
    isLegal: Boolean(row.is_legal),
    batterName: row.batter_name,
    bowlerName: row.bowler_name,
    batterRuns: Number(row.batter_runs),
    extraType: row.extra_type,
    extraRuns: Number(row.extra_runs),
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type,
    shortSummary: row.short_summary,
    createdAt: toIso(row.created_at),
  };
}

/**
 * Strictly identifies matches created by the demo lifecycle.
 * Matches only the exact base ID (e.g., "demo"), legacy sequential IDs ("demo-2"),
 * or timestamped unique demo IDs ("demo-1766583800000-a3f1").
 * Never matches real/unrelated matches such as "demo-cup-final" or "ind-vs-aus".
 */
export function isDemoMatchId(matchId: string, baseMatchId: string): boolean {
  if (matchId === baseMatchId) {
    return true;
  }
  const escaped = baseMatchId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}-(?:\\d+|\\d{10,}-[a-f0-9]{4,8})$`).test(matchId);
}

/**
 * Generates a unique demo match ID that matches isDemoMatchId().
 */
export function generateDemoMatchId(baseMatchId: string): string {
  return `${baseMatchId}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
}

async function insertFreshDemoMatch(
  queryable: Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>,
  matchId: string,
): Promise<MatchSnapshot> {
  const initial = createInitialMatchState(
    matchId,
    'Royal Strikers vs Coastal Titans',
    'Royal Strikers',
    'Coastal Titans',
    20,
  );

  const inserted = await queryable.query<MatchRow>(
    `INSERT INTO matches (
      id, title, status, team_home, team_away, format_overs,
      current_innings, batting_team, bowling_team, runs, wickets,
      legal_balls, target_runs, last_seq, result_summary, state_json
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb)
    ON CONFLICT (id) DO NOTHING
    RETURNING
      id, title, status, team_home, team_away, format_overs,
      current_innings, batting_team, bowling_team, runs, wickets,
      legal_balls, target_runs, last_seq, result_summary, state_json,
      created_at, updated_at`,
    [
      initial.id,
      initial.title,
      initial.status,
      initial.teamHome,
      initial.teamAway,
      initial.formatOvers,
      initial.currentInnings,
      initial.battingTeam,
      initial.bowlingTeam,
      initial.runs,
      initial.wickets,
      initial.legalBalls,
      initial.targetRuns,
      initial.lastSeq,
      initial.resultSummary,
      JSON.stringify(initial.stateJson),
    ],
  );

  if (inserted.rows[0]) {
    return rowToMatchSnapshot(inserted.rows[0]);
  }

  const existing = await queryable.query<MatchRow>(
    `SELECT
      id, title, status, team_home, team_away, format_overs,
      current_innings, batting_team, bowling_team, runs, wickets,
      legal_balls, target_runs, last_seq, result_summary, state_json,
      created_at, updated_at
     FROM matches
     WHERE id = $1
     LIMIT 1`,
    [matchId],
  );
  if (!existing.rows[0]) {
    throw new Error(`Failed to initialize match "${matchId}".`);
  }
  return rowToMatchSnapshot(existing.rows[0]);
}

/**
 * Ensures the persistent match row exists without resetting any existing score or sequence.
 */
export async function ensureMatchExists(pool: pg.Pool, matchId: string): Promise<MatchSnapshot> {
  return insertFreshDemoMatch(pool, matchId);
}

/**
 * Single-current-demo-match lifecycle resolver used on server startup:
 * - If a demo match already exists (live, innings_break, pending, OR completed),
 *   returns it as-is without resetting, deleting, or creating another match.
 * - Only when ZERO demo matches exist does it create exactly ONE fresh demo match at seq = 0.
 * - If multiple legacy demo matches happen to exist, picks the active one (or newest)
 *   without performing any destructive deletion during startup.
 */
export async function resolveActiveMatch(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<MatchSnapshot> {
  const matches = await listMatches(pool);
  const demoMatches = matches.filter((m) => isDemoMatchId(m.id, baseMatchId));

  if (demoMatches.length === 1) {
    return demoMatches[0];
  }

  if (demoMatches.length > 1) {
    const active = demoMatches.find((m) => m.status !== 'completed');
    return active ?? demoMatches[demoMatches.length - 1];
  }

  const freshId = generateDemoMatchId(baseMatchId);
  return insertFreshDemoMatch(pool, freshId);
}

/**
 * Transactionally deletes all demo matches and their associated deliveries.
 * Leaves unrelated matches, users, and other database records untouched.
 */
export async function deleteDemoMatchesAndDeliveries(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<{ deletedMatchIds: string[]; deletedDeliveriesCount: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const allRes = await client.query<{ id: string }>('SELECT id FROM matches FOR UPDATE');
    const demoIds = allRes.rows.map((r) => r.id).filter((id) => isDemoMatchId(id, baseMatchId));

    let deletedDeliveriesCount = 0;
    if (demoIds.length > 0) {
      const delBalls = await client.query(
        'DELETE FROM deliveries WHERE match_id = ANY($1::text[])',
        [demoIds],
      );
      deletedDeliveriesCount = delBalls.rowCount ?? 0;

      await client.query('DELETE FROM matches WHERE id = ANY($1::text[])', [demoIds]);
    }

    await client.query('COMMIT');
    return {
      deletedMatchIds: demoIds,
      deletedDeliveriesCount,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transactionally removes any previous demo match(es) and their deliveries,
 * then creates exactly ONE fresh active demo match beginning at seq = 0.
 * Never touches real/unrelated matches or users.
 */
export async function replaceDemoMatch(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<{
  newMatch: MatchSnapshot;
  deletedMatchIds: string[];
  deletedDeliveriesCount: number;
}> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const allRes = await client.query<{ id: string }>('SELECT id FROM matches FOR UPDATE');
    const demoIds = allRes.rows.map((r) => r.id).filter((id) => isDemoMatchId(id, baseMatchId));

    let deletedDeliveriesCount = 0;
    if (demoIds.length > 0) {
      const delBalls = await client.query(
        'DELETE FROM deliveries WHERE match_id = ANY($1::text[])',
        [demoIds],
      );
      deletedDeliveriesCount = delBalls.rowCount ?? 0;

      await client.query('DELETE FROM matches WHERE id = ANY($1::text[])', [demoIds]);
    }

    const freshId = generateDemoMatchId(baseMatchId);
    const newMatch = await insertFreshDemoMatch(client, freshId);

    await client.query('COMMIT');
    return {
      newMatch,
      deletedMatchIds: demoIds,
      deletedDeliveriesCount,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listMatches(pool: pg.Pool): Promise<MatchSnapshot[]> {
  const res = await pool.query<MatchRow>(
    `SELECT
      id, title, status, team_home, team_away, format_overs,
      current_innings, batting_team, bowling_team, runs, wickets,
      legal_balls, target_runs, last_seq, result_summary, state_json,
      created_at, updated_at
     FROM matches
     ORDER BY created_at ASC, id ASC`,
  );
  return res.rows.map(rowToMatchSnapshot);
}

/**
 * Returns all non-demo matches plus at most ONE current demo match so the
 * selector never shows stale/historical demo matches.
 */
export async function listVisibleMatches(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<MatchSnapshot[]> {
  const all = await listMatches(pool);
  const nonDemo = all.filter((m) => !isDemoMatchId(m.id, baseMatchId));
  const demo = all.filter((m) => isDemoMatchId(m.id, baseMatchId));
  if (demo.length === 0) {
    return nonDemo;
  }
  const currentDemo = demo.find((m) => m.status !== 'completed') ?? demo[demo.length - 1];
  return [...nonDemo, currentDemo];
}

export async function getMatchById(pool: pg.Pool, matchId: string): Promise<MatchSnapshot | null> {
  const res = await pool.query<MatchRow>(
    `SELECT
      id, title, status, team_home, team_away, format_overs,
      current_innings, batting_team, bowling_team, runs, wickets,
      legal_balls, target_runs, last_seq, result_summary, state_json,
      created_at, updated_at
     FROM matches
     WHERE id = $1
     LIMIT 1`,
    [matchId],
  );
  return res.rows[0] ? rowToMatchSnapshot(res.rows[0]) : null;
}

export async function getMatchDeliveries(
  pool: pg.Pool,
  matchId: string,
  sinceSeq: number,
  limit: number,
): Promise<DeliveryRecord[]> {
  const existsRes = await pool.query<{ id: string }>(
    'SELECT id FROM matches WHERE id = $1 LIMIT 1',
    [matchId],
  );
  if (existsRes.rows.length === 0) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const res = await pool.query<DeliveryRow>(
    `SELECT
      id, match_id, seq, innings, over_number, ball_in_over, is_legal,
      batter_name, bowler_name, batter_runs, extra_type, extra_runs,
      total_runs, is_wicket, wicket_type, short_summary, created_at
     FROM deliveries
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq ASC
     LIMIT $3`,
    [matchId, sinceSeq, limit],
  );
  return res.rows.map(rowToDeliveryRecord);
}

/**
 * Generates, scores, and persists exactly one delivery atomically inside a
 * single PostgreSQL transaction (SELECT ... FOR UPDATE -> INSERT delivery -> UPDATE match -> COMMIT).
 * Both the automatic simulator and the admin manual endpoint share this exact path.
 */
export async function recordDeliveryTransaction(
  pool: pg.Pool,
  matchId: string,
  chooseDelivery: (state: MatchDomainState) => DeliveryInput,
): Promise<{ match: MatchSnapshot; ball: DeliveryRecord }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<MatchRow>(
      `SELECT
        id, title, status, team_home, team_away, format_overs,
        current_innings, batting_team, bowling_team, runs, wickets,
        legal_balls, target_runs, last_seq, result_summary, state_json,
        created_at, updated_at
       FROM matches
       WHERE id = $1
       FOR UPDATE`,
      [matchId],
    );
    const matchRow = lockRes.rows[0];
    if (!matchRow) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    const currentState = rowToDomainState(matchRow);
    if (currentState.status === 'completed') {
      throw new AppError(409, 'MATCH_COMPLETED', `Match "${matchId}" has already completed.`);
    }

    const deliveryInput = chooseDelivery(currentState);
    const { nextState, delivery } = applyDeliveryToMatch(currentState, deliveryInput);

    const insertDeliveryRes = await client.query<DeliveryRow>(
      `INSERT INTO deliveries (
        match_id, seq, innings, over_number, ball_in_over, is_legal,
        batter_name, bowler_name, batter_runs, extra_type, extra_runs,
        total_runs, is_wicket, wicket_type, short_summary
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING
        id, match_id, seq, innings, over_number, ball_in_over, is_legal,
        batter_name, bowler_name, batter_runs, extra_type, extra_runs,
        total_runs, is_wicket, wicket_type, short_summary, created_at`,
      [
        matchId,
        delivery.seq,
        delivery.innings,
        delivery.overNumber,
        delivery.ballInOver,
        delivery.isLegal,
        delivery.batterName,
        delivery.bowlerName,
        delivery.batterRuns,
        delivery.extraType,
        delivery.extraRuns,
        delivery.totalRuns,
        delivery.isWicket,
        delivery.wicketType,
        delivery.shortSummary,
      ],
    );

    const updateMatchRes = await client.query<MatchRow>(
      `UPDATE matches
       SET
         status = $2,
         current_innings = $3,
         batting_team = $4,
         bowling_team = $5,
         runs = $6,
         wickets = $7,
         legal_balls = $8,
         target_runs = $9,
         last_seq = $10,
         result_summary = $11,
         state_json = $12::jsonb,
         updated_at = NOW()
       WHERE id = $1
       RETURNING
         id, title, status, team_home, team_away, format_overs,
         current_innings, batting_team, bowling_team, runs, wickets,
         legal_balls, target_runs, last_seq, result_summary, state_json,
         created_at, updated_at`,
      [
        matchId,
        nextState.status,
        nextState.currentInnings,
        nextState.battingTeam,
        nextState.bowlingTeam,
        nextState.runs,
        nextState.wickets,
        nextState.legalBalls,
        nextState.targetRuns,
        nextState.lastSeq,
        nextState.resultSummary,
        JSON.stringify(nextState.stateJson),
      ],
    );

    await client.query('COMMIT');

    return {
      match: rowToMatchSnapshot(updateMatchRes.rows[0]),
      ball: rowToDeliveryRecord(insertDeliveryRes.rows[0]),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
