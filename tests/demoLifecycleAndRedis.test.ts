/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type pg from 'pg';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.ts';
import { loadServerEnv, requireRedisUrl, validateRedisUrl } from '../server/config/env.ts';
import { createRedisPubSubBus } from '../server/redis/index.ts';
import type { RedisBallEventMessage, RedisClientLike } from '../server/redis/index.ts';
import {
  isDemoMatchId,
  listVisibleMatches,
  replaceDemoMatch,
  resolveActiveMatch,
} from '../server/services/match/repository.ts';
import { attachWebSocketHub } from '../server/ws/hub.ts';
import { WS_PATH } from '../shared/constants.ts';
import type { DeliveryRecord, MatchSnapshot, WsBallEvent } from '../shared/contracts.ts';

function makeMatch(id: string, overrides: Partial<MatchSnapshot> = {}): MatchSnapshot {
  const now = '2026-12-24T00:00:00.000Z';
  return {
    id,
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
    nonStrikerName: 'R. Verma',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBall(matchId: string, seq: number): DeliveryRecord {
  const z = Math.max(0, seq - 1);
  return {
    id: seq,
    matchId,
    seq,
    innings: 1,
    overNumber: Math.floor(z / 6),
    ballInOver: (z % 6) + 1,
    isLegal: true,
    batterName: 'A. Sharma',
    bowlerName: 'M. Patel',
    batterRuns: 1,
    extraType: null,
    extraRuns: 0,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    shortSummary: `Ball ${seq}`,
    createdAt: '2026-12-24T00:00:00.000Z',
  };
}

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

function createFakeLifecyclePool(initialMatches: FakeMatchRow[], initialDeliveries: Array<{ match_id: string; seq: number }>) {
  const matches = [...initialMatches];
  const deliveries = [...initialDeliveries];
  const commentary: Array<{ match_id: string; seq: number }> = [];
  const predictions: Array<{ match_id: string; user_id: string }> = [];
  const chatMessages: Array<{ match_id: string; user_id: string }> = [];
  const aiLogs: Array<{ id: number; match_id: string | null }> = [];
  const users = [{ id: 'u1', email: 'fan@example.com' }];

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.trim();
    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes('pg_advisory_xact_lock')) {
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }
    if (normalized.includes('SELECT id FROM matches FOR UPDATE')) {
      return { rows: matches.map((m) => ({ id: m.id })), rowCount: matches.length };
    }
    if (normalized.includes('DELETE FROM delivery_commentary WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = commentary.length;
      for (let i = commentary.length - 1; i >= 0; i -= 1) {
        if (ids.has(commentary[i].match_id)) commentary.splice(i, 1);
      }
      return { rows: [], rowCount: before - commentary.length };
    }
    if (normalized.includes('DELETE FROM predictions WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = predictions.length;
      for (let i = predictions.length - 1; i >= 0; i -= 1) {
        if (ids.has(predictions[i].match_id)) predictions.splice(i, 1);
      }
      return { rows: [], rowCount: before - predictions.length };
    }
    if (normalized.includes('DELETE FROM chat_messages WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = chatMessages.length;
      for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
        if (ids.has(chatMessages[i].match_id)) chatMessages.splice(i, 1);
      }
      return { rows: [], rowCount: before - chatMessages.length };
    }
    if (normalized.includes('DELETE FROM deliveries WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = deliveries.length;
      for (let i = deliveries.length - 1; i >= 0; i -= 1) {
        if (ids.has(deliveries[i].match_id)) deliveries.splice(i, 1);
      }
      return { rows: [], rowCount: before - deliveries.length };
    }
    if (normalized.includes('UPDATE ai_request_log SET match_id = NULL WHERE match_id = ANY')) {
      const ids = new Set(params[0] as string[]);
      let changed = 0;
      for (const log of aiLogs) {
        if (log.match_id !== null && ids.has(log.match_id)) {
          log.match_id = null;
          changed += 1;
        }
      }
      return { rows: [], rowCount: changed };
    }
    if (normalized.includes('DELETE FROM matches WHERE id = ANY')) {
      const ids = new Set(params[0] as string[]);
      const before = matches.length;
      for (let i = matches.length - 1; i >= 0; i -= 1) {
        if (ids.has(matches[i].id)) matches.splice(i, 1);
      }
      return { rows: [], rowCount: before - matches.length };
    }
    if (normalized.includes('INSERT INTO matches')) {
      const id = String(params[0]);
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
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      matches.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (normalized.includes('ORDER BY created_at ASC')) {
      return { rows: [...matches], rowCount: matches.length };
    }
    if (normalized.includes('WHERE id = $1')) {
      const found = matches.find((m) => m.id === params[0]);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }
    throw new Error(`Unhandled SQL: ${normalized}`);
  };

  const pool = {
    query,
    async connect() {
      return { query, release() {} };
    },
  } as unknown as pg.Pool;

  return { pool, matches, deliveries, users };
}

class MockRedisBroker {
  private readonly patternHandlers: Array<{
    prefix: string;
    handler: (msg: string, ch: string) => void;
  }> = [];
  private readonly channelHandlers = new Map<string, Array<(msg: string, ch: string) => void>>();

  createClientPair(): {
    publisher: RedisClientLike & { forceDrop: () => void; forceReconnect: () => void };
    subscriber: RedisClientLike;
  } {
    const broker = this;
    const pubEmitter = new EventEmitter();
    const subEmitter = new EventEmitter();
    let pubReady = false;
    let subReady = false;

    const publisher: RedisClientLike & { forceDrop: () => void; forceReconnect: () => void } = {
      get isReady() {
        return pubReady;
      },
      get isOpen() {
        return pubReady;
      },
      on: (event, listener) => pubEmitter.on(event, listener),
      async connect() {
        pubReady = true;
        pubEmitter.emit('ready');
      },
      async quit() {
        pubReady = false;
        pubEmitter.emit('end');
      },
      destroy() {
        pubReady = false;
        pubEmitter.emit('end');
      },
      async publish(channel, message) {
        if (!pubReady) throw new Error('Redis disconnected');
        let delivered = 0;
        for (const h of broker.channelHandlers.get(channel) ?? []) {
          h(message, channel);
          delivered += 1;
        }
        for (const entry of broker.patternHandlers) {
          if (channel.startsWith(entry.prefix)) {
            entry.handler(message, channel);
            delivered += 1;
          }
        }
        return delivered;
      },
      async pSubscribe() {},
      async subscribe() {},
      forceDrop() {
        pubReady = false;
        pubEmitter.emit('error', Object.assign(new Error('dropped'), { code: 'ECONNRESET' }));
      },
      forceReconnect() {
        pubReady = true;
        pubEmitter.emit('ready');
      },
    };

    const subscriber: RedisClientLike = {
      get isReady() {
        return subReady;
      },
      get isOpen() {
        return subReady;
      },
      on: (event, listener) => subEmitter.on(event, listener),
      async connect() {
        subReady = true;
        subEmitter.emit('ready');
      },
      async quit() {
        subReady = false;
        subEmitter.emit('end');
      },
      destroy() {
        subReady = false;
        subEmitter.emit('end');
      },
      async publish() {
        return 0;
      },
      async pSubscribe(patterns, listener) {
        const list = Array.isArray(patterns) ? patterns : [patterns];
        for (const pattern of list) {
          broker.patternHandlers.push({ prefix: pattern.replace(/\*$/, ''), handler: listener });
        }
      },
      async subscribe(channels, listener) {
        const list = Array.isArray(channels) ? channels : [channels];
        for (const ch of list) {
          const arr = broker.channelHandlers.get(ch) ?? [];
          arr.push(listener);
          broker.channelHandlers.set(ch, arr);
        }
      },
    };

    return { publisher, subscriber };
  }
}

describe('Single-current-demo-match lifecycle', () => {
  it('strictly distinguishes demo match IDs from unrelated real matches', () => {
    assert.equal(isDemoMatchId('demo', 'demo'), true);
    assert.equal(isDemoMatchId('demo-2', 'demo'), true);
    assert.equal(isDemoMatchId('demo-1766583800000-a3f1', 'demo'), true);
    assert.equal(isDemoMatchId('demo-cup-final', 'demo'), false);
    assert.equal(isDemoMatchId('ind-vs-aus-2026', 'demo'), false);
    assert.equal(isDemoMatchId('real-match-1', 'demo'), false);
  });

  it('creates exactly one fresh demo match when empty, reuses it on restart, and preserves unrelated data on replacement', async () => {
    const unrelated: FakeMatchRow = {
      id: 'ind-vs-aus-2026',
      title: 'India vs Australia',
      status: 'live',
      team_home: 'India',
      team_away: 'Australia',
      format_overs: 20,
      current_innings: 1,
      batting_team: 'India',
      bowling_team: 'Australia',
      runs: 42,
      wickets: 1,
      legal_balls: 24,
      target_runs: null,
      last_seq: 24,
      result_summary: null,
      state_json: {},
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:10:00.000Z',
    };
    const fake = createFakeLifecyclePool([unrelated], [{ match_id: 'ind-vs-aus-2026', seq: 1 }]);

    // Initial boot: creates exactly ONE demo match starting at seq=0.
    const created = await resolveActiveMatch(fake.pool, 'demo');
    assert.equal(isDemoMatchId(created.id, 'demo'), true);
    assert.equal(created.seq, 0);
    assert.equal(fake.matches.length, 2);

    // Simulate restart: reuses the exact same demo match.
    const reused = await resolveActiveMatch(fake.pool, 'demo');
    assert.equal(reused.id, created.id);
    assert.equal(fake.matches.length, 2);

    // Add deliveries for the demo match, then explicitly replace it.
    fake.deliveries.push({ match_id: created.id, seq: 1 }, { match_id: created.id, seq: 2 });
    const replaced = await replaceDemoMatch(fake.pool, 'demo');

    assert.deepEqual(replaced.deletedMatchIds, [created.id]);
    assert.equal(replaced.deletedDeliveriesCount, 2);
    assert.notEqual(replaced.newMatch.id, created.id);
    assert.equal(replaced.newMatch.seq, 0);

    // Unrelated match, its deliveries, and users remain completely untouched.
    assert.equal(fake.matches.some((m) => m.id === 'ind-vs-aus-2026'), true);
    assert.equal(fake.matches.some((m) => m.id === created.id), false);
    assert.equal(fake.deliveries.filter((d) => d.match_id === created.id).length, 0);
    assert.equal(fake.deliveries.filter((d) => d.match_id === 'ind-vs-aus-2026').length, 1);
    assert.equal(fake.users.length, 1);

    // Visible match list shows only unrelated + the single new demo match.
    const visible = await listVisibleMatches(fake.pool, 'demo');
    assert.deepEqual(
      visible.map((m) => m.id),
      ['ind-vs-aus-2026', replaced.newMatch.id],
    );
  });

  it('mounts POST /api/dev/demo-match/reset only outside production and hides secrets in /api/realtime/status', async () => {
    const prodEnv = loadServerEnv({ NODE_ENV: 'production', REDIS_URL: 'redis://user:secret@example.com:6379' });
    const prodApp = createApp({
      env: prodEnv,
      startNewDemoMatch: async () => ({
        match: makeMatch('demo-new'),
        deletedMatchIds: ['demo-old'],
        deletedDeliveriesCount: 5,
      }),
      getRealtimeStatus: () => ({
        configured: true,
        status: 'connected',
        publisherConnected: true,
        subscriberConnected: true,
        crossInstanceReady: true,
        degraded: false,
        instanceId: 'inst-1',
      }),
    });

    const prodServer = createServer(prodApp);
    await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', () => resolve()));
    const prodPort = (prodServer.address() as AddressInfo).port;
    try {
      const auditRes = await fetch(`http://127.0.0.1:${prodPort}/api/dev/demo-match/audit`);
      assert.equal(auditRes.status, 404);

      const resetRes = await fetch(`http://127.0.0.1:${prodPort}/api/dev/demo-match/reset`, {
        method: 'POST',
      });
      assert.equal(resetRes.status, 404);

      const statusRes = await fetch(`http://127.0.0.1:${prodPort}/api/realtime/status`);
      assert.equal(statusRes.status, 200);
      const rawText = await statusRes.text();
      assert.equal(rawText.includes('secret'), false);
      assert.equal(rawText.includes('redis://'), false);
    } finally {
      await new Promise<void>((resolve) => prodServer.close(() => resolve()));
    }
  });
});

describe('Redis Pub/Sub cross-instance broadcasting (mock broker)', () => {
  it('validates REDIS_URL format and rejects missing/insecure protocols without echoing credentials', () => {
    assert.equal(validateRedisUrl('redis://127.0.0.1:6379'), 'redis://127.0.0.1:6379');
    assert.equal(validateRedisUrl('rediss://default:pass@host:6380'), 'rediss://default:pass@host:6380');
    assert.throws(() => validateRedisUrl('http://user:topsecret@host:6379'), (err: Error) => {
      assert.equal(err.message.includes('topsecret'), false);
      return true;
    });
    assert.throws(() => requireRedisUrl({ redisUrl: undefined }), /REDIS_URL/);
  });

  it('fans out committed events across two backend instances, suppresses duplicates, and handles disconnects safely', async () => {
    const broker = new MockRedisBroker();
    const receivedA: RedisBallEventMessage[] = [];
    const receivedB: RedisBallEventMessage[] = [];
    let pairA!: { publisher: RedisClientLike & { forceDrop: () => void; forceReconnect: () => void }; subscriber: RedisClientLike };

    const busA = createRedisPubSubBus({
      redisUrl: 'redis://mock-local:6379',
      instanceId: 'instance-a',
      createClientPair: () => {
        pairA = broker.createClientPair() as typeof pairA;
        return pairA;
      },
      handlers: { onBallEvent: (ev) => receivedA.push(ev) },
    });

    const busB = createRedisPubSubBus({
      redisUrl: 'redis://mock-local:6379',
      instanceId: 'instance-b',
      createClientPair: () => broker.createClientPair(),
      handlers: { onBallEvent: (ev) => receivedB.push(ev) },
    });

    await Promise.all([busA.start(), busB.start()]);
    assert.equal(busA.getStatus().crossInstanceReady, true);
    assert.equal(busB.getStatus().crossInstanceReady, true);

    const match = makeMatch('demo-100', { seq: 1 });
    const ball1 = makeBall('demo-100', 1);

    // Publish once: both instance-a and instance-b receive seq=1 exactly once.
    const pub1 = await busA.publishBall(match, ball1);
    assert.equal(pub1.published, true);
    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 1);
    assert.equal(receivedB[0].seq, 1);

    // Duplicate publish of the same (matchId, seq): suppressed by dedup window.
    await busA.publishBall(match, ball1);
    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 1);

    // Simulate Redis disconnect: reports degraded state honestly and never throws.
    pairA.publisher.forceDrop();
    assert.equal(busA.getStatus().degraded, true);
    assert.equal(busA.getStatus().crossInstanceReady, false);

    const dropped = await busA.publishBall(makeMatch('demo-100', { seq: 2 }), makeBall('demo-100', 2));
    assert.equal(dropped.published, false);
    assert.equal(dropped.reason, 'redis_unavailable');

    // Reconnect restores cross-instance readiness cleanly.
    pairA.publisher.forceReconnect();
    assert.equal(busA.getStatus().crossInstanceReady, true);
    assert.equal(busA.getStatus().degraded, false);

    await Promise.all([busA.close(), busB.close()]);
  });

  it('reports missing_config degraded status honestly when REDIS_URL is absent', async () => {
    const bus = createRedisPubSubBus({ redisUrl: undefined });
    await bus.start();
    const status = bus.getStatus();
    assert.equal(status.configured, false);
    assert.equal(status.status, 'missing_config');
    assert.equal(status.degraded, true);
    assert.equal(status.crossInstanceReady, false);
    const outcome = await bus.publishBall(makeMatch('demo-1', { seq: 1 }), makeBall('demo-1', 1));
    assert.equal(outcome.published, false);
    assert.equal(outcome.reason, 'missing_config');
  });

  it('handles internal-only Render hostname ENOTFOUND without duplicate console.error or stale client state overwrite', async () => {
    const errors: unknown[][] = [];
    const warns: unknown[][] = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    console.warn = (...args: unknown[]) => {
      warns.push(args);
    };

    const statusEvents: Array<{ status: string; diagnosticHint?: string | null }> = [];
    const pubEmitter = new EventEmitter();
    const subEmitter = new EventEmitter();
    const enotfound = Object.assign(new Error('getaddrinfo ENOTFOUND red-example'), {
      code: 'ENOTFOUND',
    });

    const makeFailingClient = (emitter: EventEmitter): RedisClientLike => ({
      isReady: false,
      isOpen: false,
      on: (event, listener) => emitter.on(event, listener),
      async connect() {
        emitter.emit('error', enotfound);
        throw enotfound;
      },
      async quit() {
        emitter.emit('end');
      },
      destroy() {
        emitter.emit('end');
      },
      async publish() {
        return 0;
      },
      async pSubscribe() {},
      async subscribe() {},
    });

    try {
      const bus = createRedisPubSubBus({
        redisUrl: 'redis://red-c123abc456:6379',
        createClientPair: () => ({
          publisher: makeFailingClient(pubEmitter),
          subscriber: makeFailingClient(subEmitter),
        }),
        onStatusChange: (s) => statusEvents.push({ status: s.status, diagnosticHint: s.diagnosticHint }),
      });

      await bus.start();

      // Detached client emitting late end/error must NOT overwrite status to 'disconnected'.
      pubEmitter.emit('end');
      subEmitter.emit('error', new Error('late noise'));

      const finalStatus = bus.getStatus();
      assert.equal(finalStatus.configured, true);
      assert.equal(finalStatus.status, 'error');
      assert.equal(finalStatus.degraded, true);
      assert.equal(finalStatus.crossInstanceReady, false);
      assert.equal(finalStatus.lastErrorCode, 'ENOTFOUND');
      assert.match(finalStatus.diagnosticHint ?? '', /internal-only Render hostname/i);
      assert.equal(errors.length, 0);
      assert.equal(warns.length, 1);

      const errEvent = statusEvents.find((e) => e.status === 'error');
      assert.ok(errEvent);
      assert.match(errEvent.diagnosticHint ?? '', /internal-only Render hostname/i);
      assert.equal(
        statusEvents.some((e) => e.status === 'disconnected'),
        false,
      );
    } finally {
      console.error = origError;
      console.warn = origWarn;
    }
  });

  it('still logs console.error for non-Render hostname ENOTFOUND failures', async () => {
    const errors: unknown[][] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };

    const enotfound = Object.assign(new Error('getaddrinfo ENOTFOUND missing.example.com'), {
      code: 'ENOTFOUND',
    });
    const makeFailingClient = (): RedisClientLike => {
      const emitter = new EventEmitter();
      return {
        isReady: false,
        isOpen: false,
        on: (event, listener) => emitter.on(event, listener),
        async connect() {
          emitter.emit('error', enotfound);
          throw enotfound;
        },
        async quit() {},
        async publish() {
          return 0;
        },
        async pSubscribe() {},
        async subscribe() {},
      };
    };

    try {
      const bus = createRedisPubSubBus({
        redisUrl: 'rediss://missing.example.com:6379',
        createClientPair: () => ({
          publisher: makeFailingClient(),
          subscriber: makeFailingClient(),
        }),
      });

      await bus.start();
      assert.equal(bus.getStatus().status, 'error');
      assert.equal(bus.getStatus().lastErrorCode, 'ENOTFOUND');
      assert.equal(bus.getStatus().degraded, true);
      assert.equal(errors.length >= 1, true);
    } finally {
      console.error = origError;
    }
  });

  it('isolates matches across two separate WebSocket hubs driven by the same mock Redis broker', async () => {
    const broker = new MockRedisBroker();
    const serverA = createServer();
    const serverB = createServer();
    const store = [makeBall('match-a', 1)];

    const hubA = attachWebSocketHub(serverA, {
      defaultMatchId: 'match-a',
      dataAccess: {
        getMatchById: async (id) => (id === 'match-a' || id === 'match-b' ? makeMatch(id, { seq: 1 }) : null),
        getDeliveriesSince: async (id, since) => store.filter((b) => b.matchId === id && b.seq > since),
      },
    });
    const hubB = attachWebSocketHub(serverB, {
      defaultMatchId: 'match-a',
      dataAccess: {
        getMatchById: async (id) => (id === 'match-a' || id === 'match-b' ? makeMatch(id, { seq: 1 }) : null),
        getDeliveriesSince: async (id, since) => store.filter((b) => b.matchId === id && b.seq > since),
      },
    });

    const busA = createRedisPubSubBus({
      redisUrl: 'redis://mock-local:6379',
      instanceId: 'hub-a',
      createClientPair: () => broker.createClientPair(),
      handlers: { onBallEvent: (ev) => hubA.deliverBallToLocalRoom(ev.match, ev.ball) },
    });
    const busB = createRedisPubSubBus({
      redisUrl: 'redis://mock-local:6379',
      instanceId: 'hub-b',
      createClientPair: () => broker.createClientPair(),
      handlers: { onBallEvent: (ev) => hubB.deliverBallToLocalRoom(ev.match, ev.ball) },
    });

    await Promise.all([
      busA.start(),
      busB.start(),
      new Promise<void>((resolve) => serverA.listen(0, '127.0.0.1', () => resolve())),
      new Promise<void>((resolve) => serverB.listen(0, '127.0.0.1', () => resolve())),
    ]);

    const wsA = new WebSocket(`ws://127.0.0.1:${(serverA.address() as AddressInfo).port}${WS_PATH}?matchId=match-a&since=1`);
    const wsB = new WebSocket(`ws://127.0.0.1:${(serverB.address() as AddressInfo).port}${WS_PATH}?matchId=match-a&since=1`);
    const wsBOther = new WebSocket(`ws://127.0.0.1:${(serverB.address() as AddressInfo).port}${WS_PATH}?matchId=match-b&since=1`);

    const ballsOnB: WsBallEvent[] = [];
    const ballsOnBOther: WsBallEvent[] = [];

    const waitReady = (ws: WebSocket, ballBucket?: WsBallEvent[]) =>
      new Promise<void>((resolve) => {
        ws.on('message', (data) => {
          const parsed = JSON.parse(data.toString('utf8')) as { type: string };
          if (parsed.type === 'ball' && ballBucket) ballBucket.push(parsed as WsBallEvent);
          if (parsed.type === 'replay:complete') resolve();
        });
      });

    await Promise.all([waitReady(wsA), waitReady(wsB, ballsOnB), waitReady(wsBOther, ballsOnBOther)]);

    // Publish seq=2 for match-a from instance A -> instance B client in match-a receives it; match-b does not.
    await busA.publishBall(makeMatch('match-a', { seq: 2 }), makeBall('match-a', 2));
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(ballsOnB.length, 1);
    assert.equal(ballsOnB[0].seq, 2);
    assert.equal(ballsOnBOther.length, 0);

    wsA.close();
    wsB.close();
    wsBOther.close();
    await Promise.all([busA.close(), busB.close(), hubA.close(), hubB.close()]);
    await Promise.all([
      new Promise<void>((resolve) => serverA.close(() => resolve())),
      new Promise<void>((resolve) => serverB.close(() => resolve())),
    ]);
  });
});
