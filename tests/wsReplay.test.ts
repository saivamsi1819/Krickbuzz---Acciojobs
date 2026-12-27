/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { attachWebSocketHub } from '../server/ws/hub.ts';
import type { WsHub, WsHubDataAccess } from '../server/ws/hub.ts';
import { WS_PATH } from '../shared/constants.ts';
import type {
  DeliveryRecord,
  MatchSnapshot,
  WsBallEvent,
  WsReplayCompletePayload,
  WsServerEvent,
} from '../shared/contracts.ts';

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
    runs: 10,
    wickets: 0,
    legalBalls: 4,
    oversDisplay: '0.4',
    runRate: 15,
    targetRuns: null,
    seq: 4,
    strikerName: 'A. Sharma',
    nonStrikerName: 'R. Verma',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBall(matchId: string, seq: number, overrides: Partial<DeliveryRecord> = {}): DeliveryRecord {
  const zeroBased = Math.max(0, seq - 1);
  return {
    id: seq,
    matchId,
    seq,
    innings: 1,
    overNumber: Math.floor(zeroBased / 6),
    ballInOver: (zeroBased % 6) + 1,
    isLegal: true,
    batterName: 'A. Sharma',
    bowlerName: 'M. Patel',
    batterRuns: 1,
    extraType: null,
    extraRuns: 0,
    totalRuns: 1,
    isWicket: false,
    wicketType: null,
    shortSummary: `Ball ${seq} single taken.`,
    createdAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

function createMessageCollector(socket: WebSocket) {
  const queue: WsServerEvent[] = [];
  const waiters: Array<() => void> = [];

  socket.on('message', (data) => {
    const parsed = JSON.parse(data.toString('utf8')) as WsServerEvent;
    queue.push(parsed);
    while (waiters.length > 0) {
      const wake = waiters.shift();
      wake?.();
    }
  });

  return {
    async waitFor<T extends WsServerEvent['type']>(
      predicate: (event: WsServerEvent) => boolean,
      timeoutMs = 3000,
    ): Promise<Extract<WsServerEvent, { type: T }>> {
      const deadline = Date.now() + timeoutMs;
      while (true) {
        const idx = queue.findIndex(predicate);
        if (idx !== -1) {
          return queue.splice(idx, 1)[0] as Extract<WsServerEvent, { type: T }>;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(`Timed out waiting for WS event. Buffered: ${queue.map((e) => e.type).join(', ')}`);
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            const pos = waiters.indexOf(onWake);
            if (pos !== -1) waiters.splice(pos, 1);
            resolve();
          }, remaining);
          const onWake = () => {
            clearTimeout(timer);
            resolve();
          };
          waiters.push(onWake);
        });
      }
    },
    async waitForClose(timeoutMs = 3000): Promise<{ code: number; reason: string }> {
      if (socket.readyState === WebSocket.CLOSED) {
        return { code: 1000, reason: '' };
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
        socket.once('close', (code, reason) => {
          clearTimeout(timer);
          resolve({ code, reason: reason.toString('utf8') });
        });
      });
    },
    drain(): WsServerEvent[] {
      return queue.splice(0, queue.length);
    },
  };
}

async function waitForCondition(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!fn()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('Stage 2 WebSocket replay, broadcasting, and room isolation', () => {
  const cleanupTasks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanupTasks.length > 0) {
      const task = cleanupTasks.pop();
      if (task) await task();
    }
  });

  async function startHub(dataAccess: WsHubDataAccess, defaultMatchId = 'demo-2') {
    const server = createServer();
    const hub: WsHub = attachWebSocketHub(server, { defaultMatchId, dataAccess });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    const baseUrl = `ws://127.0.0.1:${address.port}${WS_PATH}`;

    cleanupTasks.push(async () => {
      await hub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    return { hub, baseUrl };
  }

  it('acknowledges valid connection, replays in ascending order, and broadcasts live balls with top-level seq', async () => {
    const match = makeMatch('demo-2', { seq: 3 });
    const store = [makeBall('demo-2', 1), makeBall('demo-2', 2), makeBall('demo-2', 3)];

    const { hub, baseUrl } = await startHub({
      getMatchById: async (id) => (id === 'demo-2' ? match : null),
      getDeliveriesSince: async (id, since, limit) =>
        store.filter((b) => b.matchId === id && b.seq > since).slice(0, limit),
    });

    const socket = new WebSocket(`${baseUrl}?matchId=demo-2&since=0`);
    const collector = createMessageCollector(socket);
    cleanupTasks.push(async () => socket.close());

    const connected = await collector.waitFor<'system:connected'>((e) => e.type === 'system:connected');
    assert.equal(connected.payload.matchId, 'demo-2');
    assert.equal(connected.payload.since, 0);
    assert.equal(connected.payload.latestSeq, 3);
    assert.equal(connected.payload.matchStatus, 'live');

    const snapshot = await collector.waitFor<'match:snapshot'>((e) => e.type === 'match:snapshot');
    assert.equal(snapshot.payload.id, 'demo-2');

    const b1 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const b2 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const b3 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    assert.deepEqual([b1.seq, b2.seq, b3.seq], [1, 2, 3]);
    assert.equal(b1.payload.ball.seq, 1);

    const complete = await collector.waitFor<'replay:complete'>((e) => e.type === 'replay:complete');
    assert.equal(complete.payload.replayedCount, 3);
    assert.equal(complete.payload.bufferedFlushedCount, 0);
    assert.equal(complete.payload.toSeq, 3);

    // Duplicate ball must be suppressed.
    hub.broadcastBall(match, makeBall('demo-2', 3));

    // New live ball broadcasts immediately with match snapshot.
    const ball4 = makeBall('demo-2', 4, { batterRuns: 4, totalRuns: 4 });
    const updatedMatch = makeMatch('demo-2', { seq: 4, runs: 14 });
    store.push(ball4);
    hub.broadcastBall(updatedMatch, ball4);

    const b4 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    assert.equal(b4.seq, 4);
    assert.equal(b4.payload.ball.batterRuns, 4);
    assert.equal(b4.payload.match?.runs, 14);
  });

  it('buffers live committed balls during DB replay to prevent race conditions and duplicates', async () => {
    const match = makeMatch('demo-2', { seq: 2 });
    let releaseReplay!: (balls: DeliveryRecord[]) => void;
    let replayStarted = false;

    const { hub, baseUrl } = await startHub({
      getMatchById: async () => match,
      getDeliveriesSince: async () => {
        replayStarted = true;
        return new Promise<DeliveryRecord[]>((resolve) => {
          releaseReplay = resolve;
        });
      },
    });

    const socket = new WebSocket(`${baseUrl}?matchId=demo-2&since=1`);
    const collector = createMessageCollector(socket);
    cleanupTasks.push(async () => socket.close());

    await collector.waitFor<'match:snapshot'>((e) => e.type === 'match:snapshot');
    await waitForCondition(() => replayStarted);

    // While DB replay is in flight, seq=2 (overlapping), seq=3, and seq=4 commit and broadcast.
    hub.broadcastBall(makeMatch('demo-2', { seq: 2 }), makeBall('demo-2', 2));
    hub.broadcastBall(makeMatch('demo-2', { seq: 3 }), makeBall('demo-2', 3));
    hub.broadcastBall(makeMatch('demo-2', { seq: 4 }), makeBall('demo-2', 4));

    // Now DB replay resolves with seq=2.
    releaseReplay([makeBall('demo-2', 2)]);

    const receivedSeqs: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const ballEvent = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
      receivedSeqs.push(ballEvent.seq);
    }

    assert.deepEqual(receivedSeqs, [2, 3, 4]);

    const complete = await collector.waitFor<'replay:complete'>((e) => e.type === 'replay:complete');
    const info: WsReplayCompletePayload = complete.payload;
    assert.equal(info.fromSeq, 1);
    assert.equal(info.toSeq, 4);
    assert.equal(info.replayedCount, 1);
    assert.equal(info.bufferedFlushedCount, 2);

    // Ensure no extra duplicate ball arrived after replay:complete.
    await new Promise((resolve) => setTimeout(resolve, 40));
    const trailingBalls = collector.drain().filter((e) => e.type === 'ball');
    assert.equal(trailingBalls.length, 0);
  });

  it('rejects invalid matchId, invalid since, and unknown match with close code 1008', async () => {
    const { baseUrl } = await startHub({
      getMatchById: async (id) => (id === 'demo-2' ? makeMatch('demo-2') : null),
      getDeliveriesSince: async () => [],
    });

    const badMatch = new WebSocket(`${baseUrl}?matchId=bad$id&since=0`);
    const badMatchCollector = createMessageCollector(badMatch);
    const badMatchErr = await badMatchCollector.waitFor<'system:error'>((e) => e.type === 'system:error');
    assert.equal(badMatchErr.payload.code, 'INVALID_MATCH_ID');
    assert.equal((await badMatchCollector.waitForClose()).code, 1008);

    const badSince = new WebSocket(`${baseUrl}?matchId=demo-2&since=-5`);
    const badSinceCollector = createMessageCollector(badSince);
    const badSinceErr = await badSinceCollector.waitFor<'system:error'>((e) => e.type === 'system:error');
    assert.equal(badSinceErr.payload.code, 'INVALID_SINCE');
    assert.equal((await badSinceCollector.waitForClose()).code, 1008);

    const missingMatch = new WebSocket(`${baseUrl}?matchId=nonexistent&since=0`);
    const missingCollector = createMessageCollector(missingMatch);
    const missingErr = await missingCollector.waitFor<'system:error'>((e) => e.type === 'system:error');
    assert.equal(missingErr.payload.code, 'MATCH_NOT_FOUND');
    assert.equal((await missingCollector.waitForClose()).code, 1008);
  });

  it('recovers missed deliveries on reconnect using since=<lastSeq>', async () => {
    const store = [
      makeBall('demo-2', 1),
      makeBall('demo-2', 2),
      makeBall('demo-2', 3),
      makeBall('demo-2', 4),
    ];
    const match = makeMatch('demo-2', { seq: 4 });

    const { baseUrl } = await startHub({
      getMatchById: async () => match,
      getDeliveriesSince: async (_id, since, limit) =>
        store.filter((b) => b.seq > since).slice(0, limit),
    });

    const socket = new WebSocket(`${baseUrl}?matchId=demo-2&since=2`);
    const collector = createMessageCollector(socket);
    cleanupTasks.push(async () => socket.close());

    const b3 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const b4 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const complete = await collector.waitFor<'replay:complete'>((e) => e.type === 'replay:complete');

    assert.deepEqual([b3.seq, b4.seq], [3, 4]);
    assert.equal(complete.payload.replayedCount, 2);
    assert.equal(complete.payload.toSeq, 4);
  });

  it('isolates rooms across matches, serves multiple clients per match, and cleans up disconnects', async () => {
    const matches: Record<string, MatchSnapshot> = {
      'match-a': makeMatch('match-a', { seq: 0 }),
      'match-b': makeMatch('match-b', { seq: 0 }),
    };

    const { hub, baseUrl } = await startHub({
      getMatchById: async (id) => matches[id] ?? null,
      getDeliveriesSince: async () => [],
    });

    const a1 = new WebSocket(`${baseUrl}?matchId=match-a&since=0`);
    const a2 = new WebSocket(`${baseUrl}?matchId=match-a&since=0`);
    const b1 = new WebSocket(`${baseUrl}?matchId=match-b&since=0`);
    const cA1 = createMessageCollector(a1);
    const cA2 = createMessageCollector(a2);
    const cB1 = createMessageCollector(b1);

    cleanupTasks.push(async () => {
      a1.close();
      a2.close();
      b1.close();
    });

    await Promise.all([
      cA1.waitFor<'replay:complete'>((e) => e.type === 'replay:complete'),
      cA2.waitFor<'replay:complete'>((e) => e.type === 'replay:complete'),
      cB1.waitFor<'replay:complete'>((e) => e.type === 'replay:complete'),
    ]);

    assert.equal(hub.getClientCount('match-a'), 2);
    assert.equal(hub.getClientCount('match-b'), 1);

    // Broadcast to match-b; match-a clients must not receive it.
    hub.broadcastBall(makeMatch('match-b', { seq: 1 }), makeBall('match-b', 1));
    const bBall = (await cB1.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    assert.equal(bBall.payload.ball.matchId, 'match-b');

    // Broadcast to match-a; both match-a clients must receive seq=1.
    hub.broadcastBall(makeMatch('match-a', { seq: 1 }), makeBall('match-a', 1));
    const a1Ball = (await cA1.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const a2Ball = (await cA2.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    assert.equal(a1Ball.payload.ball.matchId, 'match-a');
    assert.equal(a2Ball.payload.ball.matchId, 'match-a');
    assert.equal(a1Ball.seq, 1);
    assert.equal(a2Ball.seq, 1);

    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(cB1.drain().filter((e) => e.type === 'ball').length, 0);

    // Disconnect cleanup.
    a1.close();
    a2.close();
    b1.close();
    await waitForCondition(() => hub.getClientCount() === 0);
    assert.equal(hub.getClientCount('match-a'), 0);
    assert.equal(hub.getClientCount('match-b'), 0);
  });

  it('replays completed match history cleanly and reports unsupported client messages safely', async () => {
    const completed = makeMatch('demo', {
      status: 'completed',
      seq: 2,
      resultSummary: 'Royal Strikers won by 4 runs',
    });
    const history = [makeBall('demo', 1), makeBall('demo', 2)];

    const { baseUrl } = await startHub({
      getMatchById: async (id) => (id === 'demo' ? completed : null),
      getDeliveriesSince: async () => history,
    });

    const socket = new WebSocket(`${baseUrl}?matchId=demo&since=0`);
    const collector = createMessageCollector(socket);
    cleanupTasks.push(async () => socket.close());

    const connected = await collector.waitFor<'system:connected'>((e) => e.type === 'system:connected');
    assert.equal(connected.payload.matchStatus, 'completed');

    const b1 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    const b2 = (await collector.waitFor<'ball'>((e) => e.type === 'ball')) as WsBallEvent;
    assert.deepEqual([b1.seq, b2.seq], [1, 2]);

    await collector.waitFor<'replay:complete'>((e) => e.type === 'replay:complete');

    socket.send(JSON.stringify({ type: 'chat:send', payload: {} }));
    const unsupported = await collector.waitFor<'system:error'>((e) => e.type === 'system:error');
    assert.equal(unsupported.payload.code, 'UNSUPPORTED_EVENT');
  });
});
