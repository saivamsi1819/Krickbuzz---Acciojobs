/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.ts';
import { attachWebSocketHub } from '../server/ws/hub.ts';
import type { WsHub } from '../server/ws/hub.ts';
import { DEMO_MATCH_ID, WS_PATH } from '../shared/constants.ts';
import type { WsEnvelope } from '../shared/contracts.ts';

function readNextJson(socket: WebSocket): Promise<WsEnvelope> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), 3000);
    socket.once('message', (data) => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(data.toString('utf8')) as WsEnvelope);
      } catch (err) {
        reject(err);
      }
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('WebSocket /ws skeleton', () => {
  const server = createServer(createApp());
  let hub: WsHub;
  let wsUrl = '';

  before(async () => {
    hub = attachWebSocketHub(server, DEMO_MATCH_ID);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo;
        wsUrl = `ws://127.0.0.1:${address.port}${WS_PATH}`;
        resolve();
      });
    });
  });

  after(async () => {
    await hub.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('accepts connections, greets with system:connected, and replies to system:ping', async () => {
    const socket = new WebSocket(wsUrl);
    try {
      const greeting = await readNextJson(socket);
      assert.equal(greeting.type, 'system:connected');
      assert.equal((greeting.payload as { matchId?: string }).matchId, DEMO_MATCH_ID);

      socket.send(
        JSON.stringify({
          type: 'system:ping',
          payload: {},
          timestamp: new Date().toISOString(),
        }),
      );

      const pong = await readNextJson(socket);
      assert.equal(pong.type, 'system:pong');

      socket.send('not-json');
      const errorMsg = await readNextJson(socket);
      assert.equal(errorMsg.type, 'system:error');
      assert.equal((errorMsg.payload as { code?: string }).code, 'INVALID_JSON');
    } finally {
      socket.close();
    }
  });
});
