/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { DEMO_MATCH_ID, PROJECT_STAGE, WS_PATH } from '../../shared/constants.ts';
import type { WsEnvelope, WsServerEvent } from '../../shared/contracts.ts';

const HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_PAYLOAD_BYTES = 16 * 1024;

interface TrackedWebSocket extends WebSocket {
  isAlive?: boolean;
}

export interface WsHub {
  readonly wss: WebSocketServer;
  broadcast: (event: WsServerEvent) => void;
  getClientCount: () => number;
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

function sendJson(socket: WebSocket, event: WsServerEvent): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(event));
  }
}

/**
 * Attaches the native WebSocket server skeleton at /ws to the shared HTTP server.
 * Stage 0 handles connection greeting, ping/pong, and malformed frame validation.
 */
export function attachWebSocketHub(
  httpServer: HttpServer,
  matchId: string = DEMO_MATCH_ID,
): WsHub {
  const wss = new WebSocketServer({
    server: httpServer,
    path: WS_PATH,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as TrackedWebSocket;
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();

  wss.on('connection', (rawSocket: WebSocket) => {
    const socket = rawSocket as TrackedWebSocket;
    socket.isAlive = true;

    socket.on('pong', () => {
      socket.isAlive = true;
    });

    sendJson(
      socket,
      makeEnvelope('system:connected', {
        matchId,
        stage: PROJECT_STAGE,
        message: 'Connected to Krikbuzz Live WebSocket.',
      }),
    );

    socket.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString('utf8'));
      } catch {
        sendJson(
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
        sendJson(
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
        sendJson(socket, makeEnvelope('system:pong', {}));
        return;
      }

      sendJson(
        socket,
        makeEnvelope('system:error', {
          code: 'UNSUPPORTED_EVENT',
          message: `Event "${eventType}" is not supported in Stage ${PROJECT_STAGE}.`,
        }),
      );
    });
  });

  return {
    wss,
    broadcast(event: WsServerEvent): void {
      const serialized = JSON.stringify(event);
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    },
    getClientCount(): number {
      return wss.clients.size;
    },
    async close(): Promise<void> {
      clearInterval(heartbeat);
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
