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

export type PredictionPick =
  | 'dot'
  | 'single_or_double'
  | 'boundary'
  | 'wicket'
  | 'extra';

export type PredictionStatus = 'pending' | 'won' | 'lost' | 'void';

export type CommentarySource = 'gemini' | 'fallback';

export type UserRole = 'user' | 'admin';

export interface PublicUser {
  id: string;
  username: string;
  role: UserRole;
  createdAt: string;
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
  targetRuns: number | null;
  lastSequence: number;
  resultSummary: string | null;
  updatedAt: string;
}

export interface DeliveryRecord {
  id: number;
  matchId: string;
  sequence: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  isLegal: boolean;
  runsOffBat: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  strikerName: string;
  bowlerName: string;
  shortSummary: string;
  commentary: string | null;
  commentarySource: CommentarySource | null;
  createdAt: string;
}

export interface PredictionRecord {
  id: number;
  matchId: string;
  userId: string;
  targetSequence: number;
  pick: PredictionPick;
  status: PredictionStatus;
  pointsAwarded: number;
  createdAt: string;
  settledAt: string | null;
}

export interface LeaderboardEntry {
  userId: string;
  username: string;
  points: number;
  won: number;
  totalSettled: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: string;
  username: string;
  body: string;
  createdAt: string;
}

export interface MatchQaResponse {
  answer: string;
  source: CommentarySource;
  groundedSequence: number;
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
}

export interface WsSystemErrorPayload {
  code: string;
  message: string;
}

export type WsServerEvent =
  | WsEnvelope<'system:connected', WsSystemConnectedPayload>
  | WsEnvelope<'system:pong', Record<string, never>>
  | WsEnvelope<'system:error', WsSystemErrorPayload>
  | WsEnvelope<'match:snapshot', MatchSnapshot>
  | WsEnvelope<'ball:recorded', DeliveryRecord>
  | WsEnvelope<'prediction:settled', { matchId: string; sequence: number }>
  | WsEnvelope<'chat:message', ChatMessage>
  | WsEnvelope<
      'commentary:added',
      { matchId: string; sequence: number; commentary: string; source: CommentarySource }
    >;

export type WsClientEvent = WsEnvelope<'system:ping', Record<string, never>>;
