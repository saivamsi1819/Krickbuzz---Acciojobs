/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface HealthResponse {
  status: 'ok';
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export type MatchStatus = 'pending' | 'live' | 'innings_break' | 'completed';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';

export type WicketType =
  | 'bowled'
  | 'caught'
  | 'lbw'
  | 'run_out'
  | 'stumped'
  | 'hit_wicket';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type PredictionStatus = 'pending' | 'won' | 'lost' | 'void';

export type CommentarySource = 'gemini' | 'fallback';

export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface MatchSnapshot {
  id: string;
  title: string;
  status: MatchStatus;
  teamHome: string;
  teamAway: string;
  formatOvers: number;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  targetRuns: number | null;
  seq: number;
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
  resultSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryRecord {
  id: number;
  matchId: string;
  seq: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  isLegal: boolean;
  batterName: string;
  bowlerName: string;
  batterRuns: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  shortSummary: string;
  createdAt: string;
}

export interface MatchesResponse {
  matches: MatchSnapshot[];
}

export interface BallsResponse {
  balls: DeliveryRecord[];
}

export interface SimulateResponse {
  match: MatchSnapshot;
  ball: DeliveryRecord;
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  userId: string;
  innings: 1 | 2;
  /** 1-based cricket over number (1..formatOvers). */
  overNumber: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number;
  createdAt: string;
  settledAt: string | null;
}

export interface CreatePredictionRequest {
  innings: 1 | 2;
  overNumber: number;
  bucket: PredictionBucket;
}

export interface PredictionResponse {
  prediction: PredictionRecord;
}

export interface MyPredictionsResponse {
  matchId: string;
  predictions: PredictionRecord[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  won: number;
  lost: number;
  totalSettled: number;
  accuracyPct: number;
}

export interface LeaderboardResponse {
  matchId: string;
  entries: LeaderboardEntry[];
  total: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: string;
  name: string;
  body: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessage[];
  hasMore: boolean;
}

export interface CreateChatMessageRequest {
  body: string;
}

export interface ChatMessageResponse {
  message: ChatMessage;
}

export interface WsPredictionSettledPayload {
  matchId: string;
  innings: 1 | 2;
  overNumber: number;
  settledCount: number;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  outcome: 'scored' | 'voided';
}

export interface CommentaryRecord {
  id: number;
  matchId: string;
  seq: number;
  commentary: string;
  source: CommentarySource;
  model: string | null;
  createdAt: string;
}

export interface CommentaryListResponse {
  matchId: string;
  commentary: CommentaryRecord[];
}

export interface MatchQaRequest {
  question: string;
}

export interface MatchQaResponse {
  answer: string;
  source: CommentarySource;
  groundedSeq: number;
  cached?: boolean;
}

export interface AiFeatureUsageCounts {
  reserved: number;
  succeeded: number;
  failed: number;
  timeout: number;
  quotaError: number;
  total: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
}

export interface AiModelUsageCounts {
  model: string;
  total: number;
  succeeded: number;
  failed: number;
  timeout: number;
  quotaError: number;
  fallbackAttempts: number;
  fallbackSucceeded: number;
}

export interface AiModelAvailabilitySnapshot {
  model: string;
  feature: 'commentary' | 'qa';
  available: boolean;
  unavailableUntil: string | null;
  cooldownSource: 'api_retry_after' | 'app_backoff' | 'none';
  consecutiveFailures: number;
  consecutiveHardQuotaErrors: number;
  totalSuccesses: number;
  totalFailures: number;
  fallbackAttempts: number;
  lastErrorCategory: string | null;
  lastOutcome: 'succeeded' | 'failed' | 'timeout' | 'quota_error' | null;
  lastUpdatedAt: string;
}

export interface AiUsageStatusResponse {
  usageDate: string;
  disclaimer: string;
  commentaryEnabled: boolean;
  overSummariesEnabled: boolean;
  commentaryModel: string;
  commentaryFallbackModels: string[];
  qaModel: string;
  qaFallbackModels: string[];
  maxFallbackAttempts: number;
  sdkRetryMode?: 'disabled_per_attempt';
  geminiConfigured: boolean;
  minIntervalMs: number;
  budgets: {
    dailyTotal: number;
    dailyCommentary: number;
    dailyQa: number;
    perMatchCommentary: number;
    perMatchQa: number;
  };
  today: {
    totalRequests: number;
    remainingTotal: number;
    commentary: AiFeatureUsageCounts;
    remainingCommentary: number;
    qa: AiFeatureUsageCounts;
    remainingQa: number;
    fallbackAttempts: number;
    fallbackSucceeded: number;
    failedAttempts: number;
    byModel: AiModelUsageCounts[];
  };
  match: {
    matchId: string;
    commentaryRequests: number;
    remainingCommentary: number;
    qaRequests: number;
    remainingQa: number;
  } | null;
  fallbacksToday: {
    total: number;
    byReason: Record<string, number>;
  };
  modelAvailability?: AiModelAvailabilitySnapshot[];
}

export interface WsCommentaryAddedPayload {
  matchId: string;
  seq: number;
  commentary: string;
  source: CommentarySource;
}

/** Shared WebSocket envelope for all events on /ws. */
export interface WsEnvelope<TType extends string = string, TPayload = unknown> {
  type: TType;
  payload: TPayload;
  timestamp: string;
}

export interface WsSystemConnectedPayload {
  matchId: string;
  stage: number;
  message: string;
  since?: number;
  latestSeq?: number;
  matchStatus?: MatchStatus;
}

export interface WsSystemErrorPayload {
  code: string;
  message: string;
}

export interface WsBallPayload {
  ball: DeliveryRecord;
  match?: MatchSnapshot;
}

export interface WsBallEvent extends WsEnvelope<'ball', WsBallPayload> {
  seq: number;
}

export interface WsReplayCompletePayload {
  matchId: string;
  fromSeq: number;
  toSeq: number;
  replayedCount: number;
  bufferedFlushedCount: number;
}

export type RedisConnectionState =
  | 'missing_config'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export interface RealtimeStatusResponse {
  configured: boolean;
  status: RedisConnectionState;
  publisherConnected: boolean;
  subscriberConnected: boolean;
  crossInstanceReady: boolean;
  degraded: boolean;
  instanceId: string;
  lastErrorCode?: string | null;
  diagnosticHint?: string | null;
}

export interface WsDemoResetPayload {
  previousMatchIds: string[];
  match: MatchSnapshot;
}

export interface WsDemoRotatedPayload {
  completedMatch: MatchSnapshot;
  match: MatchSnapshot;
}

export interface StartNewDemoMatchResponse {
  match: MatchSnapshot;
  deletedMatchIds: string[];
  deletedDeliveriesCount: number;
}

export type WsServerEvent =
  | WsEnvelope<'system:connected', WsSystemConnectedPayload>
  | WsEnvelope<'system:pong', Record<string, never>>
  | WsEnvelope<'system:error', WsSystemErrorPayload>
  | WsEnvelope<'match:snapshot', MatchSnapshot>
  | WsBallEvent
  | WsEnvelope<'replay:complete', WsReplayCompletePayload>
  | WsEnvelope<'demo:reset', WsDemoResetPayload>
  | WsEnvelope<'demo:rotated', WsDemoRotatedPayload>
  | WsEnvelope<'prediction:settled', WsPredictionSettledPayload>
  | WsEnvelope<'chat:message', ChatMessage>
  | WsEnvelope<'commentary:added', WsCommentaryAddedPayload>;

export type WsClientEvent = WsEnvelope<'system:ping', Record<string, never>>;
