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
import { signAccessToken } from '../server/auth/jwt.ts';
import type { ServerEnv } from '../server/config/env.ts';
import { createRedisPubSubBus } from '../server/redis/index.ts';
import type { RedisClientLike } from '../server/redis/index.ts';
import { ChatRateLimiter, validateAndModerateChatMessage } from '../server/services/chat/index.ts';
import { attachWebSocketHub } from '../server/ws/hub.ts';
import { WS_PATH } from '../shared/constants.ts';
import type {
  ChatHistoryResponse,
  ChatMessage,
  ChatMessageResponse,
  WsPredictionSettledPayload,
} from '../shared/contracts.ts';

const TEST_ENV: ServerEnv = {
  port: 0,
  nodeEnv: 'test',
  appUrl: undefined,
  databaseUrl: undefined,
  databaseSsl: false,
  databaseSslCa: undefined,
  databaseSslCaPath: undefined,
  databaseSslRejectUnauthorized: true,
  redisUrl: undefined,
  jwtSecret: 'stage3-chat-test-secret-minimum-32-characters!!',
  jwtExpiresIn: '1h',
  geminiApiKey: undefined,
  geminiModel: 'gemini-helium',
  geminiCommentaryModel: 'gemini-3.5-flash-lite',
  geminiCommentaryFallbackModels: [],
  geminiQaModel: 'gemini-helium',
  geminiQaFallbackModels: [],
  aiPolicy: {
    commentaryEnabled: true,
    overSummariesEnabled: false,
    maxCommentaryPerMatch: 30,
    maxQaPerMatch: 15,
    maxDailyRequests: 150,
    maxDailyCommentaryRequests: 100,
    maxDailyQaRequests: 50,
    minIntervalMs: 10_000,
    commentaryMaxOutputTokens: 96,
    qaMaxOutputTokens: 256,
    maxFallbackAttempts: 2,
  },
  demoMatchId: 'demo-chat',
};

interface FakeUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  created_at: string;
  updated_at: string;
}

interface FakeChatRow {
  id: number;
  match_id: string;
  user_id: string;
  user_name: string;
  body: string;
  created_at: string;
}

function createFakeChatPool(usersList: FakeUser[], matchIds: string[]) {
  const users = new Map<string, FakeUser>(usersList.map((u) => [u.id, { ...u }]));
  const matches = new Set<string>(matchIds);
  const messages: FakeChatRow[] = [];
  let nextId = 1;

  const query = async (sql: string, params: unknown[] = []) => {
    const q = sql.trim();
    if (q.includes('FROM users') && q.includes('WHERE id = $1')) {
      const user = users.get(String(params[0]));
      return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
    }
    if (q.includes('SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1)')) {
      return { rows: [{ exists: matches.has(String(params[0])) }], rowCount: 1 };
    }
    if (q.includes('INSERT INTO chat_messages')) {
      const [matchId, userId, userName, body] = params as [string, string, string, string];
      const row: FakeChatRow = {
        id: nextId++,
        match_id: matchId,
        user_id: userId,
        user_name: userName,
        body,
        created_at: new Date().toISOString(),
      };
      messages.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.includes('FROM chat_messages') && q.includes('ORDER BY id DESC')) {
      const matchId = String(params[0]);
      const hasBefore = q.includes('AND id < $2');
      const beforeId = hasBefore ? Number(params[1]) : null;
      const limit = Number(hasBefore ? params[2] : params[1]);
      const rows = messages
        .filter((m) => m.match_id === matchId && (beforeId === null || m.id < beforeId))
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((m) => ({ ...m }));
      return { rows, rowCount: rows.length };
    }
    throw new Error(`Unhandled fake chat SQL query: ${q}`);
  };

  return {
    pool: { query } as unknown as pg.Pool,
    messages,
  };
}

class MockRedisBroker {
  private readonly patternSubs = new Set<{
    pattern: string;
    handler: (message: string, channel: string) => void;
  }>();
  private readonly exactSubs = new Map<string, Set<(message: string, channel: string) => void>>();

  createClientPair(): { publisher: RedisClientLike; subscriber: RedisClientLike } {
    const pubEmitter = new EventEmitter();
    const subEmitter = new EventEmitter();
    let pubReady = false;
    let subReady = false;
    const broker = this;

    const publisher: RedisClientLike = {
      get isReady() {
        return pubReady;
      },
      get isOpen() {
        return pubReady;
      },
      on: (event, listener) => pubEmitter.on(event, listener),
      connect: async () => {
        pubReady = true;
        pubEmitter.emit('ready');
      },
      quit: async () => {
        pubReady = false;
        pubEmitter.emit('end');
      },
      destroy: () => {
        pubReady = false;
        pubEmitter.emit('end');
      },
      publish: async (channel, message) => {
        if (!pubReady) throw new Error('Publisher disconnected');
        let delivered = 0;
        for (const sub of broker.patternSubs) {
          const prefix = sub.pattern.endsWith('*') ? sub.pattern.slice(0, -1) : sub.pattern;
          if (channel.startsWith(prefix)) {
            sub.handler(message, channel);
            delivered += 1;
          }
        }
        for (const handler of broker.exactSubs.get(channel) ?? []) {
          handler(message, channel);
          delivered += 1;
        }
        return delivered;
      },
      pSubscribe: async () => undefined,
      subscribe: async () => undefined,
    };

    const subscriber: RedisClientLike = {
      get isReady() {
        return subReady;
      },
      get isOpen() {
        return subReady;
      },
      on: (event, listener) => subEmitter.on(event, listener),
      connect: async () => {
        subReady = true;
        subEmitter.emit('ready');
      },
      quit: async () => {
        subReady = false;
        subEmitter.emit('end');
      },
      destroy: () => {
        subReady = false;
        subEmitter.emit('end');
      },
      publish: async () => 0,
      pSubscribe: async (patterns, handler) => {
        const list = Array.isArray(patterns) ? patterns : [patterns];
        for (const pattern of list) {
          broker.patternSubs.add({ pattern, handler });
        }
      },
      subscribe: async (channels, handler) => {
        const list = Array.isArray(channels) ? channels : [channels];
        for (const channel of list) {
          const set = broker.exactSubs.get(channel) ?? new Set();
          set.add(handler);
          broker.exactSubs.set(channel, set);
        }
      },
    };

    return { publisher, subscriber };
  }
}

describe('Stage 3 chat validation, moderation & rate limiting', () => {
  it('validates length, control chars, unsafe schemes, link spam, and blocked terms', () => {
    const valid = validateAndModerateChatMessage('  Great   cover drive!\nFour runs! ');
    assert.deepEqual(valid, { ok: true, body: 'Great cover drive! Four runs!' });

    assert.equal(validateAndModerateChatMessage('').ok, false);
    assert.equal(validateAndModerateChatMessage('   ').ok, false);
    assert.equal(validateAndModerateChatMessage('a'.repeat(301)).ok, false);
    assert.equal(validateAndModerateChatMessage('hello\u0000world').ok, false);
    assert.equal(validateAndModerateChatMessage('click javascript:alert(1)').ok, false);
    assert.equal(
      validateAndModerateChatMessage('https://a.com https://b.com https://c.com').ok,
      false,
    );
    assert.equal(validateAndModerateChatMessage('what bullshit bowling').ok, false);
  });

  it('enforces per-user sliding window, min interval, and duplicate spam guards', () => {
    let clock = 1_000;
    const limiter = new ChatRateLimiter({
      maxMessages: 3,
      windowMs: 10_000,
      minIntervalMs: 1_000,
      now: () => clock,
    });

    assert.equal(limiter.checkAndConsume('u1', 'm1', 'msg 1').allowed, true);
    // Too fast (<1s)
    clock += 500;
    const fast = limiter.checkAndConsume('u1', 'm1', 'msg 2');
    assert.equal(fast.allowed, false);
    assert.equal(fast.reason, 'too_fast');

    // Duplicate message inside window
    clock += 1_000;
    const dup = limiter.checkAndConsume('u1', 'm1', 'MSG 1');
    assert.equal(dup.allowed, false);
    assert.equal(dup.reason, 'duplicate_spam');

    // Allowed messages until window cap
    assert.equal(limiter.checkAndConsume('u1', 'm1', 'msg 2').allowed, true);
    clock += 1_500;
    assert.equal(limiter.checkAndConsume('u1', 'm1', 'msg 3').allowed, true);
    clock += 1_500;
    const overCap = limiter.checkAndConsume('u1', 'm1', 'msg 4');
    assert.equal(overCap.allowed, false);
    assert.equal(overCap.reason, 'window_exceeded');

    // Window rolls over
    clock += 10_000;
    assert.equal(limiter.checkAndConsume('u1', 'm1', 'msg 4').allowed, true);
  });
});

describe('Stage 3 chat API, room isolation & Redis Pub/Sub coordination', () => {
  it('enforces auth, prevents impersonation, paginates history, and rate limits with 429', async () => {
    const user: FakeUser = {
      id: 'u-fan',
      email: 'priya@example.com',
      name: 'Priya',
      role: 'fan',
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    };
    const token = signAccessToken({ userId: user.id, role: 'fan' }, TEST_ENV);
    const fake = createFakeChatPool([user], ['match-1', 'match-2']);
    let clock = 10_000;
    const committed: ChatMessage[] = [];
    const app = createApp({
      env: TEST_ENV,
      pool: fake.pool,
      chatRateLimiter: new ChatRateLimiter({ now: () => clock }),
      onChatMessageCommitted: (msg) => committed.push(msg),
    });
    const server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${baseUrl}/api/matches/match-1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'Hello' }),
      });
      assert.equal(unauth.status, 401);

      // Post attempting impersonation -> server overwrites userId and name from DB
      const post1 = await fetch(`${baseUrl}/api/matches/match-1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          body: 'First ball! <script>alert(1)</script>',
          userId: 'impersonated',
          name: 'Admin Spoof',
        }),
      });
      assert.equal(post1.status, 201);
      const body1 = (await post1.json()) as ChatMessageResponse;
      assert.equal(body1.message.userId, user.id);
      assert.equal(body1.message.name, 'Priya');
      assert.equal(committed.length, 1);

      // Rapid second send -> 429 with Retry-After
      const rapid = await fetch(`${baseUrl}/api/matches/match-1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ body: 'Too fast message' }),
      });
      assert.equal(rapid.status, 429);
      assert.ok(rapid.headers.get('retry-after'));

      // Post two more spaced messages for pagination
      clock += 2_000;
      assert.equal(
        (
          await fetch(`${baseUrl}/api/matches/match-1/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ body: 'Second message' }),
          })
        ).status,
        201,
      );
      clock += 2_000;
      assert.equal(
        (
          await fetch(`${baseUrl}/api/matches/match-1/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ body: 'Third message' }),
          })
        ).status,
        201,
      );

      // Paginated history returns oldest -> newest with hasMore = true
      const page1Res = await fetch(`${baseUrl}/api/matches/match-1/chat?limit=2`);
      assert.equal(page1Res.status, 200);
      const page1 = (await page1Res.json()) as ChatHistoryResponse;
      assert.equal(page1.hasMore, true);
      assert.deepEqual(
        page1.messages.map((m) => m.body),
        ['Second message', 'Third message'],
      );

      const page2Res = await fetch(
        `${baseUrl}/api/matches/match-1/chat?limit=2&beforeId=${page1.messages[0]!.id}`,
      );
      assert.equal(page2Res.status, 200);
      const page2 = (await page2Res.json()) as ChatHistoryResponse;
      assert.equal(page2.hasMore, false);
      assert.equal(page2.messages.length, 1);

      // Missing match -> 404
      assert.equal((await fetch(`${baseUrl}/api/matches/missing/chat`)).status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  });

  it('delivers chat and prediction settlement across mock-broker instances with dedup and room isolation', async () => {
    const broker = new MockRedisBroker();
    const serverA = createServer();
    const hubA = attachWebSocketHub(serverA, { defaultMatchId: 'match-a' });
    const receivedA: ChatMessage[] = [];
    const receivedPredA: WsPredictionSettledPayload[] = [];

    const busA = createRedisPubSubBus({
      redisUrl: 'redis://mock:6379',
      instanceId: 'inst-a',
      createClientPair: () => broker.createClientPair(),
      handlers: {
        onChatMessage: (ev) => {
          receivedA.push(ev.message);
          hubA.deliverChatMessageToLocalRoom(ev.message);
        },
        onPredictionSettled: (ev) => {
          receivedPredA.push(ev.payload);
          hubA.deliverPredictionSettledToLocalRoom(ev.payload);
        },
      },
    });
    const busB = createRedisPubSubBus({
      redisUrl: 'redis://mock:6379',
      instanceId: 'inst-b',
      createClientPair: () => broker.createClientPair(),
    });

    await Promise.all([busA.start(), busB.start()]);
    await new Promise<void>((resolve) => serverA.listen(0, '127.0.0.1', resolve));
    const port = (serverA.address() as AddressInfo).port;

    const wsA = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}?matchId=match-a`);
    const wsB = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}?matchId=match-b`);

    const eventsA: Array<{ type: string; payload: unknown }> = [];
    const eventsB: Array<{ type: string; payload: unknown }> = [];

    wsA.on('message', (data) => eventsA.push(JSON.parse(data.toString('utf8'))));
    wsB.on('message', (data) => eventsB.push(JSON.parse(data.toString('utf8'))));

    await Promise.all([
      new Promise<void>((res) => wsA.once('open', () => res())),
      new Promise<void>((res) => wsB.once('open', () => res())),
    ]);

    try {
      const chatMsg: ChatMessage = {
        id: 42,
        matchId: 'match-a',
        userId: 'u-1',
        name: 'Aarav',
        body: 'What a yorker!',
        createdAt: '2026-12-25T00:00:00.000Z',
      };

      // Publish twice to verify bounded deduplication
      assert.equal((await busB.publishChatMessage(chatMsg)).published, true);
      assert.equal((await busB.publishChatMessage(chatMsg)).published, true);

      const settled: WsPredictionSettledPayload = {
        matchId: 'match-a',
        innings: 1,
        overNumber: 1,
        settledCount: 2,
        actualRuns: 8,
        actualBucket: '6-10',
        outcome: 'scored',
      };
      assert.equal((await busB.publishPredictionSettled(settled)).published, true);
      assert.equal((await busB.publishPredictionSettled(settled)).published, true);

      await new Promise((r) => setTimeout(r, 40));

      assert.equal(receivedA.length, 1);
      assert.equal(receivedPredA.length, 1);
      assert.equal(eventsA.filter((e) => e.type === 'chat:message').length, 1);
      assert.equal(eventsA.filter((e) => e.type === 'prediction:settled').length, 1);
      // Room isolation: match-b receives ZERO match-a events
      assert.equal(eventsB.filter((e) => e.type === 'chat:message').length, 0);
      assert.equal(eventsB.filter((e) => e.type === 'prediction:settled').length, 0);

      // Disconnect handling reports degraded state cleanly
      await busB.close();
      assert.equal(busB.getStatus().degraded, true);
      assert.equal((await busB.publishChatMessage(chatMsg)).published, false);
    } finally {
      wsA.close();
      wsB.close();
      await busA.close();
      await hubA.close();
      await new Promise<void>((resolve, reject) => serverA.close((e) => (e ? reject(e) : resolve())));
    }
  });
});
