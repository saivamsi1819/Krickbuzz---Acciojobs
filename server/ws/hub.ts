/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  DEMO_MATCH_ID,
  MAX_BALLS_PAGE_LIMIT,
  MAX_WS_BUFFERED_BYTES,
  MAX_WS_REPLAY_BUFFER,
  PROJECT_STAGE,
  WS_PATH,
} from '../../shared/constants.ts';
import type {
  ChatMessage,
  DeliveryRecord,
  MatchSnapshot,
  WsBallEvent,
  WsCommentaryAddedPayload,
  WsDemoResetPayload,
  WsDemoRotatedPayload,
  WsEnvelope,
  WsPredictionSettledPayload,
  WsServerEvent,
} from '../../shared/contracts.ts';
import { sanitizeDbError } from '../db/pool.ts';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_REPLAY_PAGES = 20;
const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

interface TrackedWebSocket extends WebSocket {
  isAlive?: boolean;
}

interface BufferedBall {
  readonly ball: DeliveryRecord;
  readonly match?: MatchSnapshot;
}

interface ClientSubscription {
  readonly socket: TrackedWebSocket;
  readonly matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  readonly buffer: Map<number, BufferedBall>;
  closed: boolean;
}

export interface WsHubDataAccess {
  readonly getMatchById: (matchId: string) => Promise<MatchSnapshot | null>;
  readonly getDeliveriesSince: (
    matchId: string,
    sinceSeq: number,
    limit: number,
  ) => Promise<DeliveryRecord[]>;
}

export interface WsHubOptions {
  readonly defaultMatchId?: string;
  readonly dataAccess?: WsHubDataAccess;
}

export interface WsHub {
  readonly wss: WebSocketServer;
  broadcast: (event: WsServerEvent) => void;
  broadcastBall: (match: MatchSnapshot, ball: DeliveryRecord) => void;
  deliverBallToLocalRoom: (match: MatchSnapshot, ball: DeliveryRecord) => void;
  deliverChatMessageToLocalRoom: (message: ChatMessage) => void;
  deliverPredictionSettledToLocalRoom: (payload: WsPredictionSettledPayload) => void;
  deliverCommentaryToLocalRoom: (payload: WsCommentaryAddedPayload) => void;
  broadcastDemoReset: (payload: WsDemoResetPayload) => void;
  broadcastDemoRotated: (payload: WsDemoRotatedPayload) => void;
  getClientCount: (matchId?: string) => number;
  setDefaultMatchId: (matchId: string) => void;
  close: () => Promise<void>;
}

function makeEnvelope<TType extends string, TPayload>(
  type: TType,
  payload: TPayload,
): WsEnvelope<TType, TPayload> {
  return {
    type,
    payload,
    timestamp: new Date().toISOString(),
  };
}

function makeBallEvent(ball: DeliveryRecord, match?: MatchSnapshot): WsBallEvent {
  return {
    type: 'ball',
    seq: ball.seq,
    payload: {
      ball,
      ...(match ? { match } : {}),
    },
    timestamp: new Date().toISOString(),
  };
}

function parseConnectionParams(
  req: IncomingMessage,
  defaultMatchId: string,
): { matchId: string; since: number } | { errorCode: string; errorMessage: string } {
  let url: URL;
  try {
    url = new URL(req.url ?? WS_PATH, 'http://localhost');
  } catch {
    return { errorCode: 'INVALID_URL', errorMessage: 'Malformed WebSocket URL.' };
  }

  const rawMatchId = url.searchParams.get('matchId');
  const matchId = rawMatchId && rawMatchId.trim().length > 0 ? rawMatchId.trim() : defaultMatchId;
  if (!MATCH_ID_PATTERN.test(matchId)) {
    return { errorCode: 'INVALID_MATCH_ID', errorMessage: 'Invalid match identifier.' };
  }

  const rawSince = url.searchParams.get('since');
  if (rawSince === null || rawSince.trim() === '') {
    return { matchId, since: 0 };
  }
  const trimmedSince = rawSince.trim();
  if (!/^\d+$/.test(trimmedSince)) {
    return {
      errorCode: 'INVALID_SINCE',
      errorMessage: 'Query parameter "since" must be a non-negative integer.',
    };
  }
  const parsedSince = Number.parseInt(trimmedSince, 10);
  if (!Number.isSafeInteger(parsedSince) || parsedSince < 0) {
    return {
      errorCode: 'INVALID_SINCE',
      errorMessage: 'Query parameter "since" must be a non-negative integer.',
    };
  }

  return { matchId, since: parsedSince };
}

/**
 * Attaches the native WebSocket hub at /ws?matchId=<id>&since=<seq> to the shared HTTP server.
 *
 * Implements race-free replay:
 * 1. Register client immediately in replay mode with a bounded buffer.
 * 2. Buffer any live committed ball broadcasts received while the DB replay query runs.
 * 3. Send missed deliveries (seq > since) in ascending order from PostgreSQL.
 * 4. Flush buffered live events in ascending order, skipping any seq <= lastSentSeq.
 * 5. Emit replay:complete and switch to normal live mode.
 */
export function attachWebSocketHub(
  httpServer: HttpServer,
  matchIdOrOptions: string | WsHubOptions = DEMO_MATCH_ID,
): WsHub {
  const options: WsHubOptions =
    typeof matchIdOrOptions === 'string'
      ? { defaultMatchId: matchIdOrOptions }
      : matchIdOrOptions;

  let defaultMatchId = options.defaultMatchId ?? DEMO_MATCH_ID;
  const dataAccess = options.dataAccess;

  const wss = new WebSocketServer({
    server: httpServer,
    path: WS_PATH,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  const rooms = new Map<string, Set<ClientSubscription>>();
  const subscriptions = new WeakMap<WebSocket, ClientSubscription>();

  function removeSubscription(sub: ClientSubscription): void {
    sub.closed = true;
    sub.buffer.clear();
    const room = rooms.get(sub.matchId);
    if (room) {
      room.delete(sub);
      if (room.size === 0) {
        rooms.delete(sub.matchId);
      }
    }
  }

  function safeSend(sub: ClientSubscription | null, socket: TrackedWebSocket, payload: WsServerEvent): boolean {
    if (socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (socket.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
      if (sub) {
        removeSubscription(sub);
      }
      socket.terminate();
      return false;
    }
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch {
      if (sub) {
        removeSubscription(sub);
      }
      socket.terminate();
      return false;
    }
  }

  function sendBallIfNew(sub: ClientSubscription, ball: DeliveryRecord, match?: MatchSnapshot): boolean {
    if (sub.closed || ball.seq <= sub.lastSentSeq) {
      return false;
    }
    const sent = safeSend(sub, sub.socket, makeBallEvent(ball, match));
    if (sent) {
      sub.lastSentSeq = ball.seq;
    }
    return sent;
  }

  function addSubscription(sub: ClientSubscription): void {
    let room = rooms.get(sub.matchId);
    if (!room) {
      room = new Set<ClientSubscription>();
      rooms.set(sub.matchId, room);
    }
    room.add(sub);
    subscriptions.set(sub.socket, sub);
  }

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as TrackedWebSocket;
      if (socket.isAlive === false) {
        const sub = subscriptions.get(socket);
        if (sub) {
          removeSubscription(sub);
        }
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  async function runReplay(sub: ClientSubscription, since: number): Promise<void> {
    if (!dataAccess) {
      sub.replaying = false;
      return;
    }

    let match: MatchSnapshot | null;
    try {
      match = await dataAccess.getMatchById(sub.matchId);
    } catch (err) {
      const safe = sanitizeDbError(err);
      console.error(`[ws] Match lookup failed (${safe.code}: ${safe.category})`);
      if (!sub.closed) {
        safeSend(
          sub,
          sub.socket,
          makeEnvelope('system:error', {
            code: 'REPLAY_FAILED',
            message: 'Unable to load match state right now.',
          }),
        );
        removeSubscription(sub);
        sub.socket.close(1011, 'Unable to load match');
      }
      return;
    }

    if (sub.closed) {
      return;
    }

    if (!match) {
      safeSend(
        sub,
        sub.socket,
        makeEnvelope('system:error', {
          code: 'MATCH_NOT_FOUND',
          message: `Match "${sub.matchId}" was not found.`,
        }),
      );
      removeSubscription(sub);
      sub.socket.close(1008, 'Match not found');
      return;
    }

    safeSend(
      sub,
      sub.socket,
      makeEnvelope('system:connected', {
        matchId: sub.matchId,
        stage: PROJECT_STAGE,
        since,
        latestSeq: match.seq,
        matchStatus: match.status,
        message: 'Connected to Krikbuzz Live WebSocket.',
      }),
    );

    safeSend(sub, sub.socket, makeEnvelope('match:snapshot', match));

    let replayedCount = 0;
    let cursor = since;
    try {
      for (let page = 0; page < MAX_REPLAY_PAGES; page += 1) {
        if (sub.closed) {
          return;
        }
        const batch = await dataAccess.getDeliveriesSince(
          sub.matchId,
          cursor,
          MAX_BALLS_PAGE_LIMIT,
        );
        if (sub.closed) {
          return;
        }
        if (batch.length === 0) {
          break;
        }
        for (const ball of batch) {
          if (sub.closed) {
            return;
          }
          if (sendBallIfNew(sub, ball)) {
            replayedCount += 1;
          }
          if (ball.seq > cursor) {
            cursor = ball.seq;
          }
        }
        if (batch.length < MAX_BALLS_PAGE_LIMIT) {
          break;
        }
      }
    } catch (err) {
      const safe = sanitizeDbError(err);
      console.error(`[ws] Replay query failed (${safe.code}: ${safe.category})`);
      if (!sub.closed) {
        safeSend(
          sub,
          sub.socket,
          makeEnvelope('system:error', {
            code: 'REPLAY_FAILED',
            message: 'Unable to replay missed deliveries.',
          }),
        );
        removeSubscription(sub);
        sub.socket.close(1011, 'Replay failed');
      }
      return;
    }

    if (sub.closed) {
      return;
    }

    // Flush buffered live events in ascending sequence order, ignoring duplicates.
    const bufferedEntries = [...sub.buffer.values()].sort((a, b) => a.ball.seq - b.ball.seq);
    sub.buffer.clear();
    let bufferedFlushedCount = 0;
    for (const entry of bufferedEntries) {
      if (sub.closed) {
        return;
      }
      if (sendBallIfNew(sub, entry.ball, entry.match)) {
        bufferedFlushedCount += 1;
      }
    }

    sub.replaying = false;

    safeSend(
      sub,
      sub.socket,
      makeEnvelope('replay:complete', {
        matchId: sub.matchId,
        fromSeq: since,
        toSeq: sub.lastSentSeq,
        replayedCount,
        bufferedFlushedCount,
      }),
    );
  }

  wss.on('connection', (rawSocket: WebSocket, req: IncomingMessage) => {
    const socket = rawSocket as TrackedWebSocket;
    socket.isAlive = true;

    const params = parseConnectionParams(req, defaultMatchId);
    if ('errorCode' in params) {
      safeSend(
        null,
        socket,
        makeEnvelope('system:error', {
          code: params.errorCode,
          message: params.errorMessage,
        }),
      );
      socket.close(1008, params.errorMessage);
      return;
    }

    const sub: ClientSubscription = {
      socket,
      matchId: params.matchId,
      replaying: Boolean(dataAccess),
      lastSentSeq: params.since,
      buffer: new Map<number, BufferedBall>(),
      closed: false,
    };

    addSubscription(sub);

    socket.on('pong', () => {
      socket.isAlive = true;
    });

    socket.on('close', () => {
      removeSubscription(sub);
    });

    socket.on('error', () => {
      removeSubscription(sub);
    });

    socket.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString('utf8'));
      } catch {
        safeSend(
          sub,
          socket,
          makeEnvelope('system:error', {
            code: 'INVALID_JSON',
            message: 'Message must be valid JSON.',
          }),
        );
        return;
      }

      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        typeof (parsed as { type?: unknown }).type !== 'string'
      ) {
        safeSend(
          sub,
          socket,
          makeEnvelope('system:error', {
            code: 'INVALID_ENVELOPE',
            message: 'Message must include a string "type" field.',
          }),
        );
        return;
      }

      const eventType = (parsed as { type: string }).type;
      if (eventType === 'system:ping') {
        safeSend(sub, socket, makeEnvelope('system:pong', {}));
        return;
      }

      safeSend(
        sub,
        socket,
        makeEnvelope('system:error', {
          code: 'UNSUPPORTED_EVENT',
          message: `Event "${eventType}" is not supported in Stage ${PROJECT_STAGE}.`,
        }),
      );
    });

    if (dataAccess) {
      void runReplay(sub, params.since);
    } else {
      safeSend(
        sub,
        socket,
        makeEnvelope('system:connected', {
          matchId: sub.matchId,
          stage: PROJECT_STAGE,
          since: params.since,
          message: 'Connected to Krikbuzz Live WebSocket.',
        }),
      );
    }
  });

  function deliverBallToLocalRoom(match: MatchSnapshot, ball: DeliveryRecord): void {
    const room = rooms.get(match.id);
    if (!room || room.size === 0) {
      return;
    }
    for (const sub of [...room]) {
      if (sub.closed) {
        removeSubscription(sub);
        continue;
      }
      if (sub.replaying) {
        // Buffer live committed balls during replay; drop stale/duplicate seqs.
        if (ball.seq > sub.lastSentSeq && !sub.buffer.has(ball.seq)) {
          if (sub.buffer.size >= MAX_WS_REPLAY_BUFFER) {
            // Bounded buffer safety: force reconnect/replay cleanly rather than unbounded RAM.
            safeSend(
              sub,
              sub.socket,
              makeEnvelope('system:error', {
                code: 'BUFFER_OVERFLOW',
                message: 'Replay buffer exceeded; please reconnect to recover.',
              }),
            );
            removeSubscription(sub);
            sub.socket.close(1013, 'Buffer overflow');
            continue;
          }
          sub.buffer.set(ball.seq, { ball, match });
        }
        continue;
      }
      sendBallIfNew(sub, ball, match);
    }
  }

  function deliverEventToLocalRoom(matchId: string, event: WsServerEvent): void {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) {
      return;
    }
    for (const sub of [...room]) {
      if (sub.closed) {
        removeSubscription(sub);
        continue;
      }
      safeSend(sub, sub.socket, event);
    }
  }

  function deliverChatMessageToLocalRoom(message: ChatMessage): void {
    deliverEventToLocalRoom(message.matchId, makeEnvelope('chat:message', message));
  }

  function deliverPredictionSettledToLocalRoom(payload: WsPredictionSettledPayload): void {
    deliverEventToLocalRoom(payload.matchId, makeEnvelope('prediction:settled', payload));
  }

  function deliverCommentaryToLocalRoom(payload: WsCommentaryAddedPayload): void {
    deliverEventToLocalRoom(payload.matchId, makeEnvelope('commentary:added', payload));
  }

  return {
    wss,
    broadcast(event: WsServerEvent): void {
      const serialized = JSON.stringify(event);
      for (const client of wss.clients) {
        const socket = client as TrackedWebSocket;
        if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
          socket.send(serialized);
        }
      }
    },
    broadcastBall: deliverBallToLocalRoom,
    deliverBallToLocalRoom,
    deliverChatMessageToLocalRoom,
    deliverPredictionSettledToLocalRoom,
    deliverCommentaryToLocalRoom,
    broadcastDemoReset(payload: WsDemoResetPayload): void {
      const event = makeEnvelope('demo:reset', payload);
      const serialized = JSON.stringify(event);
      for (const client of wss.clients) {
        const socket = client as TrackedWebSocket;
        if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
          socket.send(serialized);
        }
      }
    },
    broadcastDemoRotated(payload: WsDemoRotatedPayload): void {
      const event = makeEnvelope('demo:rotated', payload);
      const serialized = JSON.stringify(event);
      for (const client of wss.clients) {
        const socket = client as TrackedWebSocket;
        if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= MAX_WS_BUFFERED_BYTES) {
          socket.send(serialized);
        }
      }
    },
    getClientCount(matchId?: string): number {
      if (!matchId) {
        return wss.clients.size;
      }
      return rooms.get(matchId)?.size ?? 0;
    },
    setDefaultMatchId(matchId: string): void {
      defaultMatchId = matchId;
    },
    async close(): Promise<void> {
      clearInterval(heartbeat);
      rooms.clear();
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve, reject) => {
        wss.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    },
  };
}
