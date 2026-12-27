/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import type pg from 'pg';
import { MAX_RETAINED_COMPLETED_DEMO_MATCHES } from '../../../shared/constants.ts';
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
  DEMO_FIXTURES,
  pickNextDemoFixture,
  toMatchSnapshot,
} from './scoring.ts';
import type { DeliveryInput, DemoFixture, MatchDomainState, MatchStateJson } from './scoring.ts';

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

export interface DemoMatchDependentCounts {
  readonly deliveries: number;
  readonly deliveryCommentary: number;
  readonly predictions: number;
  readonly chatMessages: number;
  readonly aiRequestLogUnlinked: number;
}

export interface DemoCleanupAudit {
  readonly baseMatchId: string;
  readonly totalMatchesInDb: number;
  readonly nonDemoMatchCount: number;
  readonly demoMatchCount: number;
  readonly activeDemoMatchCount: number;
  readonly completedDemoMatchCount: number;
  readonly demoMatchIds: readonly string[];
  readonly activeDemoMatchIds: readonly string[];
  readonly completedDemoMatchIds: readonly string[];
  readonly dependentCounts: DemoMatchDependentCounts;
}

export interface DemoRetentionResult {
  readonly prunedMatchIds: readonly string[];
  readonly retainedCompletedMatchIds: readonly string[];
  readonly deletedCounts: DemoMatchDependentCounts;
}

function emptyDependentCounts(): DemoMatchDependentCounts {
  return {
    deliveries: 0,
    deliveryCommentary: 0,
    predictions: 0,
    chatMessages: 0,
    aiRequestLogUnlinked: 0,
  };
}

function buildDemoRotationLockKey(baseMatchId: string): string {
  return `krikbuzz:demo_rotation:${baseMatchId}`;
}

async function countDependentRowsForMatches(
  queryable: Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>,
  matchIds: readonly string[],
): Promise<DemoMatchDependentCounts> {
  if (matchIds.length === 0) {
    return emptyDependentCounts();
  }

  const [ballsRes, commentaryRes, predictionsRes, chatRes, aiLogRes] = await Promise.all([
    queryable.query<{ cnt: string | number }>(
      'SELECT COUNT(*)::int AS cnt FROM deliveries WHERE match_id = ANY($1::text[])',
      [matchIds],
    ),
    queryable.query<{ cnt: string | number }>(
      'SELECT COUNT(*)::int AS cnt FROM delivery_commentary WHERE match_id = ANY($1::text[])',
      [matchIds],
    ),
    queryable.query<{ cnt: string | number }>(
      'SELECT COUNT(*)::int AS cnt FROM predictions WHERE match_id = ANY($1::text[])',
      [matchIds],
    ),
    queryable.query<{ cnt: string | number }>(
      'SELECT COUNT(*)::int AS cnt FROM chat_messages WHERE match_id = ANY($1::text[])',
      [matchIds],
    ),
    queryable.query<{ cnt: string | number }>(
      'SELECT COUNT(*)::int AS cnt FROM ai_request_log WHERE match_id = ANY($1::text[])',
      [matchIds],
    ),
  ]);

  return {
    deliveries: Number(ballsRes.rows[0]?.cnt ?? 0),
    deliveryCommentary: Number(commentaryRes.rows[0]?.cnt ?? 0),
    predictions: Number(predictionsRes.rows[0]?.cnt ?? 0),
    chatMessages: Number(chatRes.rows[0]?.cnt ?? 0),
    aiRequestLogUnlinked: Number(aiLogRes.rows[0]?.cnt ?? 0),
  };
}

/**
 * Deletes demo matches and every dependent match-owned row in strict FK order.
 * Shared daily AI quota records in `ai_request_log` are safely unlinked (`match_id = NULL`,
 * matching `ON DELETE SET NULL`) rather than deleted so daily API budgets stay accurate.
 * Never touches non-demo matches, users, or unrelated records.
 */
async function deleteMatchesAndDependents(
  client: Pick<pg.PoolClient, 'query'>,
  matchIds: readonly string[],
): Promise<DemoMatchDependentCounts> {
  if (matchIds.length === 0) {
    return emptyDependentCounts();
  }

  const delCommentary = await client.query(
    'DELETE FROM delivery_commentary WHERE match_id = ANY($1::text[])',
    [matchIds],
  );
  const delPredictions = await client.query(
    'DELETE FROM predictions WHERE match_id = ANY($1::text[])',
    [matchIds],
  );
  const delChat = await client.query(
    'DELETE FROM chat_messages WHERE match_id = ANY($1::text[])',
    [matchIds],
  );
  const delBalls = await client.query(
    'DELETE FROM deliveries WHERE match_id = ANY($1::text[])',
    [matchIds],
  );
  const unlinkAiLog = await client.query(
    'UPDATE ai_request_log SET match_id = NULL WHERE match_id = ANY($1::text[])',
    [matchIds],
  );
  await client.query('DELETE FROM matches WHERE id = ANY($1::text[])', [matchIds]);

  return {
    deliveries: delBalls.rowCount ?? 0,
    deliveryCommentary: delCommentary.rowCount ?? 0,
    predictions: delPredictions.rowCount ?? 0,
    chatMessages: delChat.rowCount ?? 0,
    aiRequestLogUnlinked: unlinkAiLog.rowCount ?? 0,
  };
}

function sortCompletedNewestFirst(matches: readonly MatchSnapshot[]): MatchSnapshot[] {
  return [...matches].sort((a, b) => {
    const updatedCmp = b.updatedAt.localeCompare(a.updatedAt);
    if (updatedCmp !== 0) return updatedCmp;
    const createdCmp = b.createdAt.localeCompare(a.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return b.id.localeCompare(a.id);
  });
}

/**
 * Inspects the current database for demo matches and every dependent table count
 * without modifying any records. Used to audit cleanup scope before deletion.
 */
export async function inspectDemoMatchesAudit(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<DemoCleanupAudit> {
  const res = await pool.query<{
    id: string;
    status: MatchStatus;
    created_at: Date | string;
    updated_at: Date | string;
  }>('SELECT id, status, created_at, updated_at FROM matches ORDER BY created_at ASC, id ASC');

  const demoRows = res.rows.filter((r) => isDemoMatchId(r.id, baseMatchId));
  const activeRows = demoRows.filter((r) => r.status !== 'completed');
  const completedRows = demoRows.filter((r) => r.status === 'completed');
  const demoIds = demoRows.map((r) => r.id);
  const dependentCounts = await countDependentRowsForMatches(pool, demoIds);

  return {
    baseMatchId,
    totalMatchesInDb: res.rows.length,
    nonDemoMatchCount: res.rows.length - demoRows.length,
    demoMatchCount: demoRows.length,
    activeDemoMatchCount: activeRows.length,
    completedDemoMatchCount: completedRows.length,
    demoMatchIds: demoIds,
    activeDemoMatchIds: activeRows.map((r) => r.id),
    completedDemoMatchIds: completedRows.map((r) => r.id),
    dependentCounts,
  };
}

async function insertFreshDemoMatch(
  queryable: Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>,
  matchId: string,
  fixture: DemoFixture = DEMO_FIXTURES[0],
): Promise<MatchSnapshot> {
  const initial = createInitialMatchState(
    matchId,
    fixture.title,
    fixture.teamHome,
    fixture.teamAway,
    20,
    {
      homeLineup: fixture.homeLineup,
      awayLineup: fixture.awayLineup,
    },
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

export interface RotateDemoMatchResult {
  readonly created: boolean;
  readonly match: MatchSnapshot;
  readonly completedMatch: MatchSnapshot | null;
  readonly prunedMatchIds?: readonly string[];
  readonly retentionDeletedCounts?: DemoMatchDependentCounts;
}

const MAX_VISIBLE_COMPLETED_DEMO_MATCHES = MAX_RETAINED_COMPLETED_DEMO_MATCHES;

/**
 * Transactionally enforces the permanent demo match retention policy under the shared
 * demo rotation advisory lock:
 * - Requires at least one active (non-completed) demo match before pruning so cleanup can
 *   never leave the system without an active match.
 * - Never deletes any active demo match or any non-demo match.
 * - Retains at most `retainCompletedCount` (default 2) most recently completed demo matches.
 * - Deletes all older completed demo matches and their dependent rows in FK order.
 */
export async function pruneCompletedDemoMatches(
  pool: pg.Pool,
  baseMatchId: string,
  retainCompletedCount: number = MAX_RETAINED_COMPLETED_DEMO_MATCHES,
): Promise<DemoRetentionResult> {
  const safeRetainCount = Math.max(0, Math.trunc(retainCompletedCount));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      buildDemoRotationLockKey(baseMatchId),
    ]);

    const allRes = await client.query<MatchRow>(
      `SELECT
        id, title, status, team_home, team_away, format_overs,
        current_innings, batting_team, bowling_team, runs, wickets,
        legal_balls, target_runs, last_seq, result_summary, state_json,
        created_at, updated_at
       FROM matches
       ORDER BY created_at ASC, id ASC`,
    );
    const demoMatches = allRes.rows
      .map(rowToMatchSnapshot)
      .filter((m) => isDemoMatchId(m.id, baseMatchId));

    const activeDemoMatches = demoMatches.filter((m) => m.status !== 'completed');
    const completedNewestFirst = sortCompletedNewestFirst(
      demoMatches.filter((m) => m.status === 'completed'),
    );
    const retainedCompleted = completedNewestFirst.slice(0, safeRetainCount);

    // Safety invariant: never prune completed matches if no active demo match exists.
    if (activeDemoMatches.length === 0 || completedNewestFirst.length <= safeRetainCount) {
      await client.query('COMMIT');
      return {
        prunedMatchIds: [],
        retainedCompletedMatchIds: retainedCompleted.map((m) => m.id),
        deletedCounts: emptyDependentCounts(),
      };
    }

    const pruneIds = completedNewestFirst.slice(safeRetainCount).map((m) => m.id);
    const deletedCounts = await deleteMatchesAndDependents(client, pruneIds);

    await client.query('COMMIT');
    return {
      prunedMatchIds: pruneIds,
      retainedCompletedMatchIds: retainedCompleted.map((m) => m.id),
      deletedCounts,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Concurrency-safe automatic demo match rotation with permanent retention enforcement:
 * - Acquires a transaction-scoped PostgreSQL advisory lock so concurrent completion
 *   callbacks, restarts, or multiple instances never create duplicate active matches.
 * - Step 1 (atomic creation transaction): If no active demo match exists, inserts the next
 *   fixture first and commits. If insertion fails, rolls back without pruning anything.
 * - Step 2 (atomic retention transaction under the same advisory lock): Only after confirming
 *   an active demo match exists, retains at most the 2 most recently completed demo matches
 *   and deletes all older completed demo matches + dependent data. If retention cleanup fails,
 *   logs the error cleanly without discarding the active match so cleanup retries later.
 */
export async function rotateCompletedDemoMatch(
  pool: pg.Pool,
  baseMatchId: string,
  completedMatchId?: string,
): Promise<RotateDemoMatchResult> {
  const client = await pool.connect();
  let created = false;
  let activeMatch: MatchSnapshot;
  let completedMatch: MatchSnapshot | null = null;

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      buildDemoRotationLockKey(baseMatchId),
    ]);

    const allRes = await client.query<MatchRow>(
      `SELECT
        id, title, status, team_home, team_away, format_overs,
        current_innings, batting_team, bowling_team, runs, wickets,
        legal_balls, target_runs, last_seq, result_summary, state_json,
        created_at, updated_at
       FROM matches
       ORDER BY created_at ASC, id ASC`,
    );
    const demoMatches = allRes.rows
      .map(rowToMatchSnapshot)
      .filter((m) => isDemoMatchId(m.id, baseMatchId));

    completedMatch =
      (completedMatchId ? demoMatches.find((m) => m.id === completedMatchId) : undefined) ??
      sortCompletedNewestFirst(demoMatches.filter((m) => m.status === 'completed'))[0] ??
      null;

    const existingActive = demoMatches.find((m) => m.status !== 'completed');
    if (existingActive) {
      activeMatch = existingActive;
      await client.query('COMMIT');
    } else {
      const nextFixture = pickNextDemoFixture(completedMatch?.title);
      const freshId = generateDemoMatchId(baseMatchId);
      activeMatch = await insertFreshDemoMatch(client, freshId, nextFixture);
      created = true;
      await client.query('COMMIT');
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  let prunedMatchIds: readonly string[] = [];
  let retentionDeletedCounts: DemoMatchDependentCounts | undefined;
  try {
    const retention = await pruneCompletedDemoMatches(
      pool,
      baseMatchId,
      MAX_RETAINED_COMPLETED_DEMO_MATCHES,
    );
    prunedMatchIds = retention.prunedMatchIds;
    retentionDeletedCounts = retention.deletedCounts;
    if (prunedMatchIds.length > 0) {
      console.log(
        `[demo] Retention pruned ${prunedMatchIds.length} older completed demo match(es) (${retention.deletedCounts.deliveries} deliveries, ${retention.deletedCounts.deliveryCommentary} commentary, ${retention.deletedCounts.predictions} predictions, ${retention.deletedCounts.chatMessages} chat); retained completed=${retention.retainedCompletedMatchIds.length}`,
      );
    }
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : 'ERR';
    console.error(`[demo] Retention cleanup failed after rotation (${code}); will retry safely later.`);
  }

  return {
    created,
    match: activeMatch,
    completedMatch,
    prunedMatchIds,
    retentionDeletedCounts,
  };
}

/**
 * Transactionally deletes all demo matches and every dependent record belonging exclusively
 * to those demo matches, under the demo rotation advisory lock.
 * Leaves non-demo matches, users, and shared daily AI quota logs untouched.
 */
export async function deleteDemoMatchesAndDeliveries(
  pool: pg.Pool,
  baseMatchId: string,
): Promise<{
  deletedMatchIds: string[];
  deletedDeliveriesCount: number;
  deletedCounts: DemoMatchDependentCounts;
}> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      buildDemoRotationLockKey(baseMatchId),
    ]);
    const allRes = await client.query<{ id: string }>('SELECT id FROM matches FOR UPDATE');
    const demoIds = allRes.rows.map((r) => r.id).filter((id) => isDemoMatchId(id, baseMatchId));

    const deletedCounts = await deleteMatchesAndDependents(client, demoIds);

    await client.query('COMMIT');
    return {
      deletedMatchIds: demoIds,
      deletedDeliveriesCount: deletedCounts.deliveries,
      deletedCounts,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transactionally removes any previous demo match(es) and their dependent records,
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
  deletedCounts: DemoMatchDependentCounts;
}> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      buildDemoRotationLockKey(baseMatchId),
    ]);
    const allRes = await client.query<{ id: string }>('SELECT id FROM matches FOR UPDATE');
    const demoIds = allRes.rows.map((r) => r.id).filter((id) => isDemoMatchId(id, baseMatchId));

    const deletedCounts = await deleteMatchesAndDependents(client, demoIds);

    const freshId = generateDemoMatchId(baseMatchId);
    const newMatch = await insertFreshDemoMatch(client, freshId);

    await client.query('COMMIT');
    return {
      newMatch,
      deletedMatchIds: demoIds,
      deletedDeliveriesCount: deletedCounts.deliveries,
      deletedCounts,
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
 * Returns all non-demo matches, up to the 2 most recently completed demo matches
 * (matching permanent DB retention so scorecards, balls, commentary, and leaderboards stay accessible),
 * plus the active demo match.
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
  const activeDemo = demo.filter((m) => m.status !== 'completed');
  const completedDemo = sortCompletedNewestFirst(demo.filter((m) => m.status === 'completed'))
    .slice(0, MAX_VISIBLE_COMPLETED_DEMO_MATCHES)
    .reverse();
  const currentDemo = activeDemo.length > 0 ? activeDemo[activeDemo.length - 1] : null;
  if (!currentDemo) {
    return [...nonDemo, ...completedDemo];
  }
  return [...nonDemo, ...completedDemo, currentDemo];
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
