/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { createClient } from 'redis';
import {
  REDIS_BALL_CHANNEL_PATTERN,
  REDIS_BALL_CHANNEL_PREFIX,
  REDIS_CHAT_CHANNEL_PATTERN,
  REDIS_CHAT_CHANNEL_PREFIX,
  REDIS_COMMENTARY_CHANNEL_PATTERN,
  REDIS_COMMENTARY_CHANNEL_PREFIX,
  REDIS_DEMO_RESET_CHANNEL,
  REDIS_DEMO_ROTATED_CHANNEL,
  REDIS_PREDICTION_CHANNEL_PATTERN,
  REDIS_PREDICTION_CHANNEL_PREFIX,
} from '../../shared/constants.ts';
import type {
  ChatMessage,
  DeliveryRecord,
  MatchSnapshot,
  RealtimeStatusResponse,
  RedisConnectionState,
  WsCommentaryAddedPayload,
  WsDemoResetPayload,
  WsDemoRotatedPayload,
  WsPredictionSettledPayload,
} from '../../shared/contracts.ts';
import { validateRedisUrl } from '../config/env.ts';

export interface RedisClientLike {
  readonly isReady: boolean;
  readonly isOpen: boolean;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  connect: () => Promise<unknown>;
  quit: () => Promise<unknown>;
  destroy?: () => void;
  publish: (channel: string, message: string) => Promise<number>;
  pSubscribe: (
    patterns: string | string[],
    listener: (message: string, channel: string) => void,
  ) => Promise<unknown>;
  subscribe: (
    channels: string | string[],
    listener: (message: string, channel: string) => void,
  ) => Promise<unknown>;
}

export interface RedisBallEventMessage {
  readonly type: 'ball';
  readonly instanceId: string;
  readonly matchId: string;
  readonly seq: number;
  readonly match: MatchSnapshot;
  readonly ball: DeliveryRecord;
  readonly publishedAt: string;
}

export interface RedisDemoResetMessage {
  readonly type: 'demo:reset';
  readonly instanceId: string;
  readonly payload: WsDemoResetPayload;
  readonly publishedAt: string;
}

export interface RedisDemoRotatedMessage {
  readonly type: 'demo:rotated';
  readonly instanceId: string;
  readonly payload: WsDemoRotatedPayload;
  readonly publishedAt: string;
}

export interface RedisChatEventMessage {
  readonly type: 'chat:message';
  readonly instanceId: string;
  readonly matchId: string;
  readonly message: ChatMessage;
  readonly publishedAt: string;
}

export interface RedisPredictionSettledMessage {
  readonly type: 'prediction:settled';
  readonly instanceId: string;
  readonly matchId: string;
  readonly payload: WsPredictionSettledPayload;
  readonly publishedAt: string;
}

export interface RedisCommentaryAddedMessage {
  readonly type: 'commentary:added';
  readonly instanceId: string;
  readonly matchId: string;
  readonly payload: WsCommentaryAddedPayload;
  readonly publishedAt: string;
}

export interface RedisPubSubHandlers {
  readonly onBallEvent?: (event: RedisBallEventMessage) => void;
  readonly onDemoReset?: (event: RedisDemoResetMessage) => void;
  readonly onDemoRotated?: (event: RedisDemoRotatedMessage) => void;
  readonly onChatMessage?: (event: RedisChatEventMessage) => void;
  readonly onPredictionSettled?: (event: RedisPredictionSettledMessage) => void;
  readonly onCommentaryAdded?: (event: RedisCommentaryAddedMessage) => void;
}

export interface RedisPubSubOptions {
  readonly redisUrl: string | undefined;
  readonly instanceId?: string;
  readonly handlers?: RedisPubSubHandlers;
  readonly createClientPair?: (validatedUrl: string) => {
    publisher: RedisClientLike;
    subscriber: RedisClientLike;
  };
  readonly onStatusChange?: (status: RealtimeStatusResponse) => void;
  readonly maxRecentKeys?: number;
}

export interface PublishOutcome {
  readonly published: boolean;
  readonly reason?: 'missing_config' | 'redis_unavailable' | 'publish_error';
}

export interface RedisPubSubBus {
  readonly instanceId: string;
  start: () => Promise<void>;
  publishBall: (match: MatchSnapshot, ball: DeliveryRecord) => Promise<PublishOutcome>;
  publishDemoReset: (payload: WsDemoResetPayload) => Promise<PublishOutcome>;
  publishDemoRotated: (payload: WsDemoRotatedPayload) => Promise<PublishOutcome>;
  publishChatMessage: (message: ChatMessage) => Promise<PublishOutcome>;
  publishPredictionSettled: (payload: WsPredictionSettledPayload) => Promise<PublishOutcome>;
  publishCommentary: (payload: WsCommentaryAddedPayload) => Promise<PublishOutcome>;
  getStatus: () => RealtimeStatusResponse;
  close: () => Promise<void>;
}

function sanitizeRedisError(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = 'code' in err && typeof err.code === 'string' ? err.code : '';
    const name = 'name' in err && typeof err.name === 'string' ? err.name : 'Error';
    if (code) {
      return `${name}:${code}`;
    }
    return name;
  }
  return 'RedisError';
}

function getRedisErrorCode(err: unknown): string | null {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return null;
}

const INTERNAL_RENDER_HOST_HINT =
  'REDIS_URL uses an internal-only Render hostname that only resolves inside Render\'s private network.';

/**
 * Checks structurally whether a validated Redis URL uses a Render private-network
 * internal hostname (e.g. `red-...` with no domain dot). Never logs the hostname.
 */
function isInternalRenderHostname(validatedUrl: string): boolean {
  try {
    const parsed = new URL(validatedUrl);
    return !parsed.hostname.includes('.') && /^red-[a-z0-9-]+$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

function defaultCreateClientPair(validatedUrl: string): {
  publisher: RedisClientLike;
  subscriber: RedisClientLike;
} {
  const internalRenderHost = isInternalRenderHostname(validatedUrl);
  const sharedOptions = {
    url: validatedUrl,
    socket: {
      connectTimeout: 5000,
      reconnectStrategy: (retries: number, cause?: unknown) => {
        if (internalRenderHost && getRedisErrorCode(cause) === 'ENOTFOUND') {
          return false;
        }
        return Math.min(250 * 2 ** Math.min(retries, 5), 8000);
      },
    },
  };
  const publisher = createClient(sharedOptions);
  const subscriber = publisher.duplicate();
  return {
    publisher: publisher as unknown as RedisClientLike,
    subscriber: subscriber as unknown as RedisClientLike,
  };
}

function isValidBallMessage(parsed: unknown): parsed is RedisBallEventMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisBallEventMessage>;
  return (
    candidate.type === 'ball' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.matchId === 'string' &&
    typeof candidate.seq === 'number' &&
    Number.isInteger(candidate.seq) &&
    candidate.seq >= 1 &&
    typeof candidate.ball === 'object' &&
    candidate.ball !== null &&
    typeof candidate.match === 'object' &&
    candidate.match !== null &&
    candidate.ball.matchId === candidate.matchId &&
    candidate.ball.seq === candidate.seq
  );
}

function isValidResetMessage(parsed: unknown): parsed is RedisDemoResetMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisDemoResetMessage>;
  return (
    candidate.type === 'demo:reset' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.payload === 'object' &&
    candidate.payload !== null &&
    typeof candidate.payload.match === 'object' &&
    candidate.payload.match !== null &&
    typeof candidate.payload.match.id === 'string' &&
    Array.isArray(candidate.payload.previousMatchIds)
  );
}

function isValidRotatedMessage(parsed: unknown): parsed is RedisDemoRotatedMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisDemoRotatedMessage>;
  return (
    candidate.type === 'demo:rotated' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.payload === 'object' &&
    candidate.payload !== null &&
    typeof candidate.payload.match === 'object' &&
    candidate.payload.match !== null &&
    typeof candidate.payload.match.id === 'string' &&
    typeof candidate.payload.completedMatch === 'object' &&
    candidate.payload.completedMatch !== null &&
    typeof candidate.payload.completedMatch.id === 'string'
  );
}

function isValidChatMessage(parsed: unknown): parsed is RedisChatEventMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisChatEventMessage>;
  const msg = candidate.message;
  return (
    candidate.type === 'chat:message' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.matchId === 'string' &&
    typeof msg === 'object' &&
    msg !== null &&
    typeof msg.id === 'number' &&
    Number.isInteger(msg.id) &&
    msg.id >= 1 &&
    msg.matchId === candidate.matchId &&
    typeof msg.userId === 'string' &&
    typeof msg.name === 'string' &&
    typeof msg.body === 'string' &&
    typeof msg.createdAt === 'string'
  );
}

function isValidPredictionSettledMessage(
  parsed: unknown,
): parsed is RedisPredictionSettledMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisPredictionSettledMessage>;
  const p = candidate.payload;
  return (
    candidate.type === 'prediction:settled' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.matchId === 'string' &&
    typeof p === 'object' &&
    p !== null &&
    p.matchId === candidate.matchId &&
    (p.innings === 1 || p.innings === 2) &&
    typeof p.overNumber === 'number' &&
    Number.isInteger(p.overNumber) &&
    p.overNumber >= 1 &&
    typeof p.settledCount === 'number' &&
    Number.isInteger(p.settledCount) &&
    p.settledCount >= 0 &&
    (p.outcome === 'scored' || p.outcome === 'voided')
  );
}

function isValidCommentaryAddedMessage(
  parsed: unknown,
): parsed is RedisCommentaryAddedMessage {
  if (typeof parsed !== 'object' || parsed === null) return false;
  const candidate = parsed as Partial<RedisCommentaryAddedMessage>;
  const p = candidate.payload;
  return (
    candidate.type === 'commentary:added' &&
    typeof candidate.instanceId === 'string' &&
    typeof candidate.matchId === 'string' &&
    typeof p === 'object' &&
    p !== null &&
    p.matchId === candidate.matchId &&
    typeof p.seq === 'number' &&
    Number.isInteger(p.seq) &&
    p.seq >= 1 &&
    typeof p.commentary === 'string' &&
    p.commentary.length > 0 &&
    (p.source === 'gemini' || p.source === 'fallback')
  );
}

/**
 * Redis Pub/Sub coordinator with dedicated publisher and subscriber connections.
 *
 * Guarantees:
 * - Never exposes REDIS_URL or credentials in logs or status snapshots.
 * - Tracks per-instance ID and a bounded dedup window so self-echoes or reconnect
 *   replays over Pub/Sub never cause duplicate delivery broadcasts.
 * - Never treats Redis as persistent cricket history (PostgreSQL stays authoritative).
 * - Reports degraded state honestly whenever Redis is missing or disconnected.
 */
export function createRedisPubSubBus(options: RedisPubSubOptions): RedisPubSubBus {
  const instanceId = options.instanceId ?? crypto.randomUUID();
  const configured = Boolean(options.redisUrl);
  const maxRecentKeys = options.maxRecentKeys ?? 2000;
  const createPair = options.createClientPair ?? defaultCreateClientPair;

  let publisher: RedisClientLike | null = null;
  let subscriber: RedisClientLike | null = null;
  let publisherConnected = false;
  let subscriberConnected = false;
  let status: RedisConnectionState = configured ? 'disconnected' : 'missing_config';
  let started = false;
  let closed = false;
  let lastErrorLogAt = 0;
  let lastErrorCode: string | null = null;
  let diagnosticHint: string | null = configured ? null : 'REDIS_URL is not configured.';

  // Bounded FIFO deduplication set preventing duplicate fan-out for identical (matchId, seq).
  const seenKeys = new Set<string>();
  const seenOrder: string[] = [];

  function rememberAndCheckNew(key: string): boolean {
    if (seenKeys.has(key)) {
      return false;
    }
    seenKeys.add(key);
    seenOrder.push(key);
    while (seenOrder.length > maxRecentKeys) {
      const oldest = seenOrder.shift();
      if (oldest) seenKeys.delete(oldest);
    }
    return true;
  }

  function logSafeError(role: string, err: unknown): void {
    lastErrorCode = getRedisErrorCode(err) ?? 'ERROR';
    const now = Date.now();
    if (now - lastErrorLogAt < 10_000) {
      return;
    }
    lastErrorLogAt = now;
    console.error(`[redis] ${role} error (${sanitizeRedisError(err)})`);
  }

  function getStatus(): RealtimeStatusResponse {
    const crossInstanceReady =
      configured && publisherConnected && subscriberConnected && status === 'connected';
    return {
      configured,
      status,
      publisherConnected,
      subscriberConnected,
      crossInstanceReady,
      degraded: !crossInstanceReady,
      instanceId,
      lastErrorCode: crossInstanceReady ? null : lastErrorCode,
      diagnosticHint: crossInstanceReady ? null : diagnosticHint,
    };
  }

  function updateStatus(next: RedisConnectionState): void {
    if (status === next) return;
    status = next;
    options.onStatusChange?.(getStatus());
  }

  function syncConnectedState(): void {
    if (closed) {
      updateStatus('disconnected');
      return;
    }
    if (publisherConnected && subscriberConnected) {
      lastErrorCode = null;
      diagnosticHint = null;
      updateStatus('connected');
    } else if (!publisherConnected && !subscriberConnected) {
      updateStatus('reconnecting');
    } else {
      updateStatus('reconnecting');
    }
  }

  function isActiveClient(client: RedisClientLike, role: 'publisher' | 'subscriber'): boolean {
    if (closed) return false;
    return role === 'publisher' ? publisher === client : subscriber === client;
  }

  function attachListeners(
    client: RedisClientLike,
    role: 'publisher' | 'subscriber',
    internalRenderHost: boolean,
  ): void {
    client.on('ready', () => {
      if (!isActiveClient(client, role)) return;
      if (role === 'publisher') publisherConnected = true;
      else subscriberConnected = true;
      syncConnectedState();
    });
    client.on('end', () => {
      if (!isActiveClient(client, role)) return;
      if (role === 'publisher') publisherConnected = false;
      else subscriberConnected = false;
      updateStatus('disconnected');
    });
    client.on('reconnecting', () => {
      if (!isActiveClient(client, role)) return;
      if (role === 'publisher') publisherConnected = false;
      else subscriberConnected = false;
      updateStatus('reconnecting');
    });
    client.on('error', (err) => {
      if (!isActiveClient(client, role)) return;
      if (role === 'publisher') publisherConnected = false;
      else subscriberConnected = false;
      const code = getRedisErrorCode(err);
      if (internalRenderHost && code === 'ENOTFOUND') {
        lastErrorCode = 'ENOTFOUND';
        diagnosticHint = INTERNAL_RENDER_HOST_HINT;
      } else {
        logSafeError(role, err);
      }
      updateStatus('error');
    });
  }

  function handleIncomingBall(rawMessage: string, channel: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidBallMessage(parsed)) {
      return;
    }
    const expectedChannel = `${REDIS_BALL_CHANNEL_PREFIX}${parsed.matchId}`;
    if (channel !== expectedChannel) {
      return;
    }
    const dedupKey = `ball:${parsed.matchId}:${parsed.seq}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onBallEvent?.(parsed);
  }

  function handleIncomingReset(rawMessage: string, channel: string): void {
    if (channel !== REDIS_DEMO_RESET_CHANNEL) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidResetMessage(parsed)) {
      return;
    }
    const dedupKey = `reset:${parsed.payload.match.id}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onDemoReset?.(parsed);
  }

  function handleIncomingRotated(rawMessage: string, channel: string): void {
    if (channel !== REDIS_DEMO_ROTATED_CHANNEL) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidRotatedMessage(parsed)) {
      return;
    }
    const dedupKey = `rotate:${parsed.payload.match.id}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onDemoRotated?.(parsed);
  }

  function handleIncomingChat(rawMessage: string, channel: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidChatMessage(parsed)) {
      return;
    }
    const expectedChannel = `${REDIS_CHAT_CHANNEL_PREFIX}${parsed.matchId}`;
    if (channel !== expectedChannel) {
      return;
    }
    const dedupKey = `chat:${parsed.message.id}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onChatMessage?.(parsed);
  }

  function handleIncomingPredictionSettled(rawMessage: string, channel: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidPredictionSettledMessage(parsed)) {
      return;
    }
    const expectedChannel = `${REDIS_PREDICTION_CHANNEL_PREFIX}${parsed.matchId}`;
    if (channel !== expectedChannel) {
      return;
    }
    const dedupKey = `pred:${parsed.matchId}:${parsed.payload.innings}:${parsed.payload.overNumber}:${parsed.payload.outcome}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onPredictionSettled?.(parsed);
  }

  function handleIncomingCommentary(rawMessage: string, channel: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return;
    }
    if (!isValidCommentaryAddedMessage(parsed)) {
      return;
    }
    const expectedChannel = `${REDIS_COMMENTARY_CHANNEL_PREFIX}${parsed.matchId}`;
    if (channel !== expectedChannel) {
      return;
    }
    const dedupKey = `comm:${parsed.matchId}:${parsed.payload.seq}:${parsed.payload.source}`;
    if (!rememberAndCheckNew(dedupKey)) {
      return;
    }
    options.handlers?.onCommentaryAdded?.(parsed);
  }

  async function start(): Promise<void> {
    if (started || closed) {
      return;
    }
    started = true;

    if (!options.redisUrl) {
      status = 'missing_config';
      diagnosticHint = 'REDIS_URL is not configured.';
      console.error(
        '[redis] ERROR: REDIS_URL is not configured. Cross-instance Redis Pub/Sub is required and currently unavailable.',
      );
      return;
    }

    const validatedUrl = validateRedisUrl(options.redisUrl);
    const internalRenderHost = isInternalRenderHostname(validatedUrl);
    updateStatus('connecting');

    const pair = createPair(validatedUrl);
    publisher = pair.publisher;
    subscriber = pair.subscriber;

    attachListeners(publisher, 'publisher', internalRenderHost);
    attachListeners(subscriber, 'subscriber', internalRenderHost);

    try {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      publisherConnected = Boolean(publisher.isReady);
      subscriberConnected = Boolean(subscriber.isReady);

      await subscriber.pSubscribe(REDIS_BALL_CHANNEL_PATTERN, handleIncomingBall);
      await subscriber.pSubscribe(REDIS_CHAT_CHANNEL_PATTERN, handleIncomingChat);
      await subscriber.pSubscribe(REDIS_PREDICTION_CHANNEL_PATTERN, handleIncomingPredictionSettled);
      await subscriber.pSubscribe(REDIS_COMMENTARY_CHANNEL_PATTERN, handleIncomingCommentary);
      await subscriber.subscribe(REDIS_DEMO_RESET_CHANNEL, handleIncomingReset);
      await subscriber.subscribe(REDIS_DEMO_ROTATED_CHANNEL, handleIncomingRotated);

      syncConnectedState();
    } catch (err) {
      publisherConnected = false;
      subscriberConnected = false;
      const code = getRedisErrorCode(err);
      lastErrorCode = code ?? 'ERROR';
      if (internalRenderHost && code === 'ENOTFOUND') {
        diagnosticHint = INTERNAL_RENDER_HOST_HINT;
        console.warn(
          '[redis] REDIS_URL uses an internal-only Render hostname that cannot resolve outside Render. Configure the external Redis URL (rediss://...) for external runtimes. Cross-instance Pub/Sub remains degraded; local WebSocket broadcasting remains active.',
        );
        // Stop futile reconnect loops and detach before closing so client 'end' events cannot overwrite status.
        const pub = publisher;
        const sub = subscriber;
        publisher = null;
        subscriber = null;
        await Promise.all([closeClient(sub), closeClient(pub)]);
      } else {
        diagnosticHint = 'Unable to connect to the configured Redis instance.';
        logSafeError('startup', err);
      }
      updateStatus('error');
    }
  }

  async function publishBall(
    match: MatchSnapshot,
    ball: DeliveryRecord,
  ): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisBallEventMessage = {
      type: 'ball',
      instanceId,
      matchId: match.id,
      seq: ball.seq,
      match,
      ball,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(`${REDIS_BALL_CHANNEL_PREFIX}${match.id}`, JSON.stringify(message));
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-ball', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function publishDemoReset(payload: WsDemoResetPayload): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisDemoResetMessage = {
      type: 'demo:reset',
      instanceId,
      payload,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(REDIS_DEMO_RESET_CHANNEL, JSON.stringify(message));
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-demo-reset', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function publishDemoRotated(payload: WsDemoRotatedPayload): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisDemoRotatedMessage = {
      type: 'demo:rotated',
      instanceId,
      payload,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(REDIS_DEMO_ROTATED_CHANNEL, JSON.stringify(message));
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-demo-rotated', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function publishChatMessage(chatMessage: ChatMessage): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisChatEventMessage = {
      type: 'chat:message',
      instanceId,
      matchId: chatMessage.matchId,
      message: chatMessage,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(
        `${REDIS_CHAT_CHANNEL_PREFIX}${chatMessage.matchId}`,
        JSON.stringify(message),
      );
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-chat', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function publishPredictionSettled(
    payload: WsPredictionSettledPayload,
  ): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisPredictionSettledMessage = {
      type: 'prediction:settled',
      instanceId,
      matchId: payload.matchId,
      payload,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(
        `${REDIS_PREDICTION_CHANNEL_PREFIX}${payload.matchId}`,
        JSON.stringify(message),
      );
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-prediction', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function publishCommentary(
    payload: WsCommentaryAddedPayload,
  ): Promise<PublishOutcome> {
    if (!configured) {
      return { published: false, reason: 'missing_config' };
    }
    if (!publisher || !publisherConnected || !publisher.isReady) {
      return { published: false, reason: 'redis_unavailable' };
    }

    const message: RedisCommentaryAddedMessage = {
      type: 'commentary:added',
      instanceId,
      matchId: payload.matchId,
      payload,
      publishedAt: new Date().toISOString(),
    };

    try {
      await publisher.publish(
        `${REDIS_COMMENTARY_CHANNEL_PREFIX}${payload.matchId}`,
        JSON.stringify(message),
      );
      return { published: true };
    } catch (err) {
      publisherConnected = false;
      logSafeError('publish-commentary', err);
      updateStatus('error');
      return { published: false, reason: 'publish_error' };
    }
  }

  async function closeClient(client: RedisClientLike | null): Promise<void> {
    if (!client) return;
    try {
      if (client.isOpen) {
        await client.quit();
      } else {
        client.destroy?.();
      }
    } catch {
      client.destroy?.();
    }
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    publisherConnected = false;
    subscriberConnected = false;
    const pub = publisher;
    const sub = subscriber;
    publisher = null;
    subscriber = null;
    await Promise.all([closeClient(sub), closeClient(pub)]);
    updateStatus('disconnected');
  }

  return {
    instanceId,
    start,
    publishBall,
    publishDemoReset,
    publishDemoRotated,
    publishChatMessage,
    publishPredictionSettled,
    publishCommentary,
    getStatus,
    close,
  };
}
