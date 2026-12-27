/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type pg from 'pg';
import { createRedisPubSubBus } from '../server/redis/pubsub.ts';
import type { RedisClientLike } from '../server/redis/pubsub.ts';
import {
  deleteDemoMatchesAndDeliveries,
  DEMO_FIXTURES,
  inspectDemoMatchesAudit,
  isDemoMatchId,
  listVisibleMatches,
  pickNextDemoFixture,
  pruneCompletedDemoMatches,
  replaceDemoMatch,
  resolveActiveMatch,
  rotateCompletedDemoMatch,
} from '../server/services/match/index.ts';
import {
  MAX_RETAINED_COMPLETED_DEMO_MATCHES,
  REDIS_DEMO_ROTATED_CHANNEL,
} from '../shared/constants.ts';
import type { MatchSnapshot, WsDemoRotatedPayload } from '../shared/contracts.ts';

interface FakeMatchRow {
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

interface FakeRotationOptions {
  failInsert?: boolean;
  failDeleteMatches?: boolean;
  deliveries?: Array<{ match_id: string; seq: number }>;
  commentary?: Array<{ match_id: string; seq: number }>;
  predictions?: Array<{ match_id: string; user_id: string }>;
  chatMessages?: Array<{ match_id: string; user_id: string }>;
  aiLogs?: Array<{ id: number; match_id: string | null; usage_date: string }>;
}

function createFakeRotationPool(initialMatches: FakeMatchRow[] = [], options?: FakeRotationOptions) {
  const matches: FakeMatchRow[] = initialMatches.map((m) => ({ ...m }));
  const deliveries = [...(options?.deliveries ?? [])];
  const commentary = [...(options?.commentary ?? [])];
  const predictions = [...(options?.predictions ?? [])];
  const chatMessages = [...(options?.chatMessages ?? [])];
  const aiLogs = (options?.aiLogs ?? []).map((row) => ({ ...row }));
  let lockChain: Promise<void> = Promise.resolve();
  let rollbackCount = 0;

  const execQuery = async (sql: string, params: unknown[] = []) => {
    const trimmed = sql.trim();

    if (trimmed === 'BEGIN' || trimmed === 'COMMIT') {
      return { rows: [], rowCount: 0 };
    }
    if (trimmed === 'ROLLBACK') {
      rollbackCount += 1;
      return { rows: [], rowCount: 0 };
    }
    if (trimmed.includes('pg_advisory_xact_lock')) {
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }
    if (trimmed.includes('SELECT COUNT(*)::int AS cnt FROM deliveries')) {
      const ids = new Set(params[0] as string[]);
      return { rows: [{ cnt: deliveries.filter((d) => ids.has(d.match_id)).length }], rowCount: 1 };
    }
    if (trimmed.includes('SELECT COUNT(*)::int AS cnt FROM delivery_commentary')) {
      const ids = new Set(params[0] as string[]);
      return { rows: [{ cnt: commentary.filter((d) => ids.has(d.match_id)).length }], rowCount: 1 };
    }
    if (trimmed.includes('SELECT COUNT(*)::int AS cnt FROM predictions')) {
      const ids = new Set(params[0] as string[]);
      return { rows: [{ cnt: predictions.filter((d) => ids.has(d.match_id)).length }], rowCount: 1 };
    }
    if (trimmed.includes('SELECT COUNT(*)::int AS cnt FROM chat_messages')) {
      const ids = new Set(params[0] as string[]);
      return { rows: [{ cnt: chatMessages.filter((d) => ids.has(d.match_id)).length }], rowCount: 1 };
    }
    if (trimmed.includes('SELECT COUNT(*)::int AS cnt FROM ai_request_log')) {
      const ids = new Set(params[0] as string[]);
      return {
        rows: [{ cnt: aiLogs.filter((d) => d.match_id !== null && ids.has(d.match_id)).length }],
        rowCount: 1,
      };
    }
    if (trimmed.includes('SELECT id FROM matches FOR UPDATE')) {
      return { rows: matches.map((m) => ({ id: m.id })), rowCount: matches.length };
    }
    if (trimmed.startsWith('SELECT') && trimmed.includes('FROM matches') && !trimmed.includes('WHERE id = $1')) {
      return {
        rows: [...matches]
          .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
          .map((m) => ({ ...m })),
        rowCount: matches.length,
      };
    }
    if (trimmed.startsWith('DELETE FROM delivery_commentary WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = commentary.length;
      for (let i = commentary.length - 1; i >= 0; i -= 1) {
        if (ids.has(commentary[i].match_id)) commentary.splice(i, 1);
      }
      return { rows: [], rowCount: before - commentary.length };
    }
    if (trimmed.startsWith('DELETE FROM predictions WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = predictions.length;
      for (let i = predictions.length - 1; i >= 0; i -= 1) {
        if (ids.has(predictions[i].match_id)) predictions.splice(i, 1);
      }
      return { rows: [], rowCount: before - predictions.length };
    }
    if (trimmed.startsWith('DELETE FROM chat_messages WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = chatMessages.length;
      for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
        if (ids.has(chatMessages[i].match_id)) chatMessages.splice(i, 1);
      }
      return { rows: [], rowCount: before - chatMessages.length };
    }
    if (trimmed.startsWith('DELETE FROM deliveries WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = deliveries.length;
      for (let i = deliveries.length - 1; i >= 0; i -= 1) {
        if (ids.has(deliveries[i].match_id)) deliveries.splice(i, 1);
      }
      return { rows: [], rowCount: before - deliveries.length };
    }
    if (trimmed.startsWith('UPDATE ai_request_log SET match_id = NULL WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      let changed = 0;
      for (const row of aiLogs) {
        if (row.match_id !== null && ids.has(row.match_id)) {
          row.match_id = null;
          changed += 1;
        }
      }
      return { rows: [], rowCount: changed };
    }
    if (trimmed.startsWith('DELETE FROM matches WHERE id = ANY')) {
      if (options?.failDeleteMatches) {
        throw new Error('DB_DELETE_FAILED');
      }
      const ids = new Set(params[0] as string[]);
      const before = matches.length;
      for (let i = matches.length - 1; i >= 0; i -= 1) {
        if (ids.has(matches[i].id)) matches.splice(i, 1);
      }
      return { rows: [], rowCount: before - matches.length };
    }
    if (trimmed.startsWith('INSERT INTO matches')) {
      if (options?.failInsert) {
        throw new Error('DB_WRITE_FAILED');
      }
      const id = String(params[0]);
      if (matches.some((m) => m.id === id)) {
        return { rows: [], rowCount: 0 };
      }
      const now = new Date(Date.now() + matches.length * 1000).toISOString();
      const row: FakeMatchRow = {
        id,
        title: String(params[1]),
        status: String(params[2]),
        team_home: String(params[3]),
        team_away: String(params[4]),
        format_overs: Number(params[5]),
        current_innings: Number(params[6]),
        batting_team: String(params[7]),
        bowling_team: String(params[8]),
        runs: Number(params[9]),
        wickets: Number(params[10]),
        legal_balls: Number(params[11]),
        target_runs: params[12] === null ? null : Number(params[12]),
        last_seq: Number(params[13]),
        result_summary: params[14] === null ? null : String(params[14]),
        state_json: JSON.parse(String(params[15])) as Record<string, unknown>,
        created_at: now,
        updated_at: now,
      };
      matches.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (trimmed.includes('FROM matches') && trimmed.includes('WHERE id = $1')) {
      const found = matches.find((m) => m.id === String(params[0]));
      return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
    }
    throw new Error(`Unexpected SQL in fake rotation pool: ${trimmed}`);
  };

  const pool = {
    query: execQuery,
    connect: async () => {
      // Serialize clients across advisory lock acquisitions just like PostgreSQL does.
      let releaseLock: () => void = () => {};
      let inTx = false;
      const client = {
        query: async (sql: string, params: unknown[] = []) => {
          const trimmed = sql.trim();
          if (trimmed.includes('pg_advisory_xact_lock')) {
            const prev = lockChain;
            let nextResolve!: () => void;
            lockChain = new Promise<void>((resolve) => {
              nextResolve = resolve;
            });
            await prev;
            releaseLock = nextResolve;
            inTx = true;
            return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
          }
          const result = await execQuery(sql, params);
          if ((trimmed === 'COMMIT' || trimmed === 'ROLLBACK') && inTx) {
            inTx = false;
            releaseLock();
          }
          return result;
        },
        release: () => {
          if (inTx) {
            inTx = false;
            releaseLock();
          }
        },
      };
      return client as unknown as pg.PoolClient;
    },
  } as unknown as pg.Pool;

  return {
    pool,
    matches,
    deliveries,
    commentary,
    predictions,
    chatMessages,
    aiLogs,
    getRollbackCount: () => rollbackCount,
  };
}

function makeCompletedDemoRow(id: string, title = DEMO_FIXTURES[0].title): FakeMatchRow {
  return {
    id,
    title,
    status: 'completed',
    team_home: DEMO_FIXTURES[0].teamHome,
    team_away: DEMO_FIXTURES[0].teamAway,
    format_overs: 20,
    current_innings: 2,
    batting_team: DEMO_FIXTURES[0].teamAway,
    bowling_team: DEMO_FIXTURES[0].teamHome,
    runs: 155,
    wickets: 9,
    legal_balls: 120,
    target_runs: 162,
    last_seq: 248,
    result_summary: 'Royal Strikers won by 6 runs',
    state_json: {
      homeLineup: DEMO_FIXTURES[0].homeLineup,
      awayLineup: DEMO_FIXTURES[0].awayLineup,
    },
    created_at: '2026-12-27T00:00:00.000Z',
    updated_at: '2026-12-27T01:00:00.000Z',
  };
}

function makeSnapshotFromRow(row: FakeMatchRow): MatchSnapshot {
  return {
    id: row.id,
    title: row.title,
    status: row.status as MatchSnapshot['status'],
    teamHome: row.team_home,
    teamAway: row.team_away,
    formatOvers: row.format_overs,
    currentInnings: row.current_innings === 2 ? 2 : 1,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    oversDisplay: '20.0',
    runRate: 7.75,
    targetRuns: row.target_runs,
    seq: row.last_seq,
    strikerName: 'L. Brooks',
    nonStrikerName: 'H. Reed',
    bowlerName: 'D. Nair',
    resultSummary: row.result_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

describe('Automatic demo match rotation', () => {
  it('rotates fixtures so consecutive matches have different teams and players', () => {
    const first = DEMO_FIXTURES[0];
    const next = pickNextDemoFixture(first.title);
    assert.notEqual(next.title, first.title);
    assert.notEqual(next.teamHome, first.teamHome);
    assert.notEqual(next.teamAway, first.teamAway);
    assert.equal(next.homeLineup.length, 11);
    assert.equal(next.awayLineup.length, 11);
  });

  it('creates a fresh live demo match when completed while preserving the completed match in PostgreSQL and listVisibleMatches', async () => {
    const completed = makeCompletedDemoRow('demo-1766583800000-a1b2');
    const unrelated: FakeMatchRow = {
      ...completed,
      id: 'club-final-2026',
      title: 'City Club Final',
      status: 'live',
      last_seq: 12,
    };
    const fake = createFakeRotationPool([unrelated, completed]);

    const rotated = await rotateCompletedDemoMatch(fake.pool, 'demo', completed.id);

    assert.equal(rotated.created, true);
    assert.equal(isDemoMatchId(rotated.match.id, 'demo'), true);
    assert.notEqual(rotated.match.id, completed.id);
    assert.equal(rotated.match.status, 'live');
    assert.equal(rotated.match.seq, 0);
    assert.equal(rotated.match.runs, 0);
    assert.equal(rotated.match.wickets, 0);
    assert.notEqual(rotated.match.title, completed.title);
    assert.equal(rotated.completedMatch?.id, completed.id);

    // Completed match & unrelated match are completely untouched.
    assert.equal(fake.matches.length, 3);
    const savedCompleted = fake.matches.find((m) => m.id === completed.id);
    assert.equal(savedCompleted?.status, 'completed');
    assert.equal(savedCompleted?.last_seq, 248);

    // Visible list exposes unrelated match, preserved completed demo match, AND the new active demo match.
    const visible = await listVisibleMatches(fake.pool, 'demo');
    assert.deepEqual(
      visible.map((m) => m.id),
      ['club-final-2026', completed.id, rotated.match.id],
    );
  });

  it('prevents duplicate next matches under concurrent rotation calls and restarts', async () => {
    const completed = makeCompletedDemoRow('demo-1766583800000-c3d4');
    const fake = createFakeRotationPool([completed]);

    const [r1, r2, r3] = await Promise.all([
      rotateCompletedDemoMatch(fake.pool, 'demo', completed.id),
      rotateCompletedDemoMatch(fake.pool, 'demo', completed.id),
      rotateCompletedDemoMatch(fake.pool, 'demo', completed.id),
    ]);

    const createdCount = [r1, r2, r3].filter((r) => r.created).length;
    assert.equal(createdCount, 1);
    assert.equal(r1.match.id, r2.match.id);
    assert.equal(r2.match.id, r3.match.id);

    const activeDemoMatches = fake.matches.filter(
      (m) => isDemoMatchId(m.id, 'demo') && m.status !== 'completed',
    );
    assert.equal(activeDemoMatches.length, 1);
    assert.equal(fake.matches.length, 2);

    // Calling again after restart reuses the single active demo match without inserting.
    const afterRestart = await rotateCompletedDemoMatch(fake.pool, 'demo', completed.id);
    assert.equal(afterRestart.created, false);
    assert.equal(afterRestart.match.id, r1.match.id);
    assert.equal(fake.matches.length, 2);
  });

  it('rolls back cleanly without altering the completed match when DB insert fails', async () => {
    const completed = makeCompletedDemoRow('demo-1766583800000-e5f6');
    const fake = createFakeRotationPool([completed], { failInsert: true });

    await assert.rejects(
      () => rotateCompletedDemoMatch(fake.pool, 'demo', completed.id),
      /DB_WRITE_FAILED/,
    );
    assert.equal(fake.getRollbackCount(), 1);
    assert.equal(fake.matches.length, 1);
    assert.equal(fake.matches[0].status, 'completed');
    assert.equal(fake.matches[0].last_seq, 248);
  });

  it('publishes and deduplicates krikbuzz:demo:rotated events across Redis Pub/Sub', async () => {
    const channelHandlers = new Map<string, (msg: string, ch: string) => void>();
    const received: WsDemoRotatedPayload[] = [];
    const makeClient = (isPub: boolean): RedisClientLike => ({
      isReady: true,
      isOpen: true,
      on: () => {},
      connect: async () => {},
      quit: async () => {},
      publish: async (channel, message) => {
        if (isPub) {
          channelHandlers.get(channel)?.(message, channel);
        }
        return 1;
      },
      pSubscribe: async () => {},
      subscribe: async (ch, listener) => {
        const channels = Array.isArray(ch) ? ch : [ch];
        for (const c of channels) {
          channelHandlers.set(c, listener);
        }
      },
    });

    const bus = createRedisPubSubBus({
      redisUrl: 'redis://localhost:6379',
      createClientPair: () => ({
        publisher: makeClient(true),
        subscriber: makeClient(false),
      }),
      handlers: {
        onDemoRotated: (event) => received.push(event.payload),
      },
    });

    await bus.start();
    const completed = makeSnapshotFromRow(makeCompletedDemoRow('demo-1766583800000-aaaa'));
    const nextMatch: MatchSnapshot = {
      ...completed,
      id: 'demo-1766583899999-bbbb',
      title: DEMO_FIXTURES[1].title,
      status: 'live',
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      oversDisplay: '0.0',
      seq: 0,
      resultSummary: null,
    };

    const firstPub = await bus.publishDemoRotated({ completedMatch: completed, match: nextMatch });
    const dupPub = await bus.publishDemoRotated({ completedMatch: completed, match: nextMatch });

    assert.equal(firstPub.published, true);
    assert.equal(dupPub.published, true);
    assert.equal(channelHandlers.has(REDIS_DEMO_ROTATED_CHANNEL), true);
    assert.equal(received.length, 1);
    assert.equal(received[0].completedMatch.id, completed.id);
    assert.equal(received[0].match.id, nextMatch.id);

    await bus.close();
  });

  it('audits and removes all existing demo matches and dependent data while preserving non-demo matches and creating 1 fresh active demo match', async () => {
    const nonDemo: FakeMatchRow = {
      ...makeCompletedDemoRow('ind-vs-aus-2026', 'India vs Australia'),
      status: 'live',
      last_seq: 18,
    };
    const oldCompleted = {
      ...makeCompletedDemoRow('demo-1766583800000-0001'),
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T01:00:00.000Z',
    };
    const activeOld = {
      ...makeCompletedDemoRow('demo-1766583900000-0002'),
      status: 'live',
      last_seq: 44,
      created_at: '2026-12-26T00:00:00.000Z',
      updated_at: '2026-12-26T00:30:00.000Z',
    };

    const fake = createFakeRotationPool([nonDemo, oldCompleted, activeOld], {
      deliveries: [
        { match_id: 'ind-vs-aus-2026', seq: 1 },
        { match_id: oldCompleted.id, seq: 1 },
        { match_id: activeOld.id, seq: 1 },
        { match_id: activeOld.id, seq: 2 },
      ],
      commentary: [
        { match_id: 'ind-vs-aus-2026', seq: 1 },
        { match_id: oldCompleted.id, seq: 1 },
        { match_id: activeOld.id, seq: 2 },
      ],
      predictions: [
        { match_id: 'ind-vs-aus-2026', user_id: 'u1' },
        { match_id: oldCompleted.id, user_id: 'u1' },
      ],
      chatMessages: [
        { match_id: 'ind-vs-aus-2026', user_id: 'u1' },
        { match_id: activeOld.id, user_id: 'u1' },
      ],
      aiLogs: [
        { id: 1, match_id: 'ind-vs-aus-2026', usage_date: '2026-12-27' },
        { id: 2, match_id: oldCompleted.id, usage_date: '2026-12-27' },
      ],
    });

    const auditBefore = await inspectDemoMatchesAudit(fake.pool, 'demo');
    assert.equal(auditBefore.nonDemoMatchCount, 1);
    assert.equal(auditBefore.demoMatchCount, 2);
    assert.equal(auditBefore.activeDemoMatchCount, 1);
    assert.equal(auditBefore.completedDemoMatchCount, 1);
    assert.deepEqual(auditBefore.dependentCounts, {
      deliveries: 3,
      deliveryCommentary: 2,
      predictions: 1,
      chatMessages: 1,
      aiRequestLogUnlinked: 1,
    });

    const replaced = await replaceDemoMatch(fake.pool, 'demo');
    assert.deepEqual(replaced.deletedMatchIds.sort(), [oldCompleted.id, activeOld.id].sort());
    assert.equal(replaced.deletedDeliveriesCount, 3);
    assert.deepEqual(replaced.deletedCounts, {
      deliveries: 3,
      deliveryCommentary: 2,
      predictions: 1,
      chatMessages: 1,
      aiRequestLogUnlinked: 1,
    });
    assert.equal(isDemoMatchId(replaced.newMatch.id, 'demo'), true);
    assert.equal(replaced.newMatch.status, 'live');
    assert.equal(replaced.newMatch.seq, 0);

    // Non-demo match + its dependent records + shared AI quota rows preserved; old demo data purged.
    assert.deepEqual(
      fake.matches.map((m) => m.id),
      ['ind-vs-aus-2026', replaced.newMatch.id],
    );
    assert.deepEqual(fake.deliveries, [{ match_id: 'ind-vs-aus-2026', seq: 1 }]);
    assert.deepEqual(fake.commentary, [{ match_id: 'ind-vs-aus-2026', seq: 1 }]);
    assert.deepEqual(fake.predictions, [{ match_id: 'ind-vs-aus-2026', user_id: 'u1' }]);
    assert.deepEqual(fake.chatMessages, [{ match_id: 'ind-vs-aus-2026', user_id: 'u1' }]);
    assert.equal(fake.aiLogs.length, 2);
    assert.equal(fake.aiLogs[0].match_id, 'ind-vs-aus-2026');
    assert.equal(fake.aiLogs[1].match_id, null);

    // Simulated backend restart creates no duplicates.
    const resolved = await resolveActiveMatch(fake.pool, 'demo');
    assert.equal(resolved.id, replaced.newMatch.id);
    assert.equal(fake.matches.filter((m) => isDemoMatchId(m.id, 'demo')).length, 1);
  });

  it('retains 1 active + at most 2 newest completed demo matches and deletes 3rd-oldest+ completed demo matches and dependents', async () => {
    assert.equal(MAX_RETAINED_COMPLETED_DEMO_MATCHES, 2);
    const nonDemo: FakeMatchRow = {
      ...makeCompletedDemoRow('club-league-01', 'Club League Final'),
      status: 'completed',
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T01:00:00.000Z',
    };
    const completed1 = {
      ...makeCompletedDemoRow('demo-1766583800001-0001', DEMO_FIXTURES[0].title),
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T01:00:00.000Z',
    };
    const completed2 = {
      ...makeCompletedDemoRow('demo-1766583800002-0002', DEMO_FIXTURES[1].title),
      created_at: '2026-12-26T00:00:00.000Z',
      updated_at: '2026-12-26T01:00:00.000Z',
    };
    const completed3 = {
      ...makeCompletedDemoRow('demo-1766583800003-0003', DEMO_FIXTURES[2].title),
      created_at: '2026-12-27T00:00:00.000Z',
      updated_at: '2026-12-27T01:00:00.000Z',
    };

    const fake = createFakeRotationPool([nonDemo, completed1, completed2, completed3], {
      deliveries: [
        { match_id: nonDemo.id, seq: 1 },
        { match_id: completed1.id, seq: 1 },
        { match_id: completed2.id, seq: 1 },
        { match_id: completed3.id, seq: 1 },
      ],
      commentary: [
        { match_id: completed1.id, seq: 1 },
        { match_id: completed3.id, seq: 1 },
      ],
      predictions: [
        { match_id: completed1.id, user_id: 'u1' },
        { match_id: completed2.id, user_id: 'u1' },
      ],
      chatMessages: [
        { match_id: completed1.id, user_id: 'u1' },
        { match_id: completed3.id, user_id: 'u1' },
      ],
    });

    const rotated = await rotateCompletedDemoMatch(fake.pool, 'demo', completed3.id);
    assert.equal(rotated.created, true);
    assert.equal(rotated.match.status, 'live');
    assert.deepEqual(rotated.prunedMatchIds, [completed1.id]);

    // Total demo matches = 3 (completed2, completed3, new active); completed1 and its dependents deleted; nonDemo untouched.
    const remainingIds = fake.matches.map((m) => m.id);
    assert.equal(remainingIds.includes(nonDemo.id), true);
    assert.equal(remainingIds.includes(completed1.id), false);
    assert.equal(remainingIds.includes(completed2.id), true);
    assert.equal(remainingIds.includes(completed3.id), true);
    assert.equal(remainingIds.includes(rotated.match.id), true);
    assert.equal(
      fake.matches.filter((m) => isDemoMatchId(m.id, 'demo')).length,
      3,
    );
    assert.equal(fake.deliveries.some((d) => d.match_id === completed1.id), false);
    assert.equal(fake.commentary.some((c) => c.match_id === completed1.id), false);
    assert.equal(fake.predictions.some((p) => p.match_id === completed1.id), false);
    assert.equal(fake.chatMessages.some((m) => m.match_id === completed1.id), false);
    assert.equal(fake.deliveries.some((d) => d.match_id === completed2.id), true);
    assert.equal(fake.deliveries.some((d) => d.match_id === completed3.id), true);
    assert.equal(fake.deliveries.some((d) => d.match_id === nonDemo.id), true);

    const visible = await listVisibleMatches(fake.pool, 'demo');
    assert.deepEqual(
      visible.map((m) => m.id),
      [nonDemo.id, completed2.id, completed3.id, rotated.match.id],
    );
  });

  it('never runs destructive retention cleanup when active match creation fails or when no active match exists, and preserves new active match if cleanup fails', async () => {
    const c1 = {
      ...makeCompletedDemoRow('demo-1766583800001-a111'),
      created_at: '2026-12-25T00:00:00.000Z',
      updated_at: '2026-12-25T01:00:00.000Z',
    };
    const c2 = {
      ...makeCompletedDemoRow('demo-1766583800002-b222'),
      created_at: '2026-12-26T00:00:00.000Z',
      updated_at: '2026-12-26T01:00:00.000Z',
    };
    const c3 = {
      ...makeCompletedDemoRow('demo-1766583800003-c333'),
      created_at: '2026-12-27T00:00:00.000Z',
      updated_at: '2026-12-27T01:00:00.000Z',
    };

    // 1. Insert fails -> rotation rejects and zero completed matches are deleted.
    const failInsertPool = createFakeRotationPool([c1, c2, c3], { failInsert: true });
    await assert.rejects(
      () => rotateCompletedDemoMatch(failInsertPool.pool, 'demo', c3.id),
      /DB_WRITE_FAILED/,
    );
    assert.equal(failInsertPool.matches.length, 3);

    // 2. Prune called directly with zero active matches -> safety guard refuses to delete anything.
    const noPrune = await pruneCompletedDemoMatches(failInsertPool.pool, 'demo');
    assert.deepEqual(noPrune.prunedMatchIds, []);
    assert.equal(failInsertPool.matches.length, 3);

    // 3. Delete fails during retention -> new active match is still created and returned safely.
    const failDeletePool = createFakeRotationPool([c1, c2, c3], { failDeleteMatches: true });
    const rotated = await rotateCompletedDemoMatch(failDeletePool.pool, 'demo', c3.id);
    assert.equal(rotated.created, true);
    assert.equal(rotated.match.status, 'live');
    assert.deepEqual(rotated.prunedMatchIds, []);
    assert.equal(failDeletePool.matches.filter((m) => m.status !== 'completed').length, 1);

    // 4. deleteDemoMatchesAndDeliveries cleanly removes all demo matches when requested.
    const cleanPool = createFakeRotationPool([c1, c2]);
    const deletedAll = await deleteDemoMatchesAndDeliveries(cleanPool.pool, 'demo');
    assert.equal(deletedAll.deletedMatchIds.length, 2);
    assert.equal(cleanPool.matches.length, 0);
  });
});
