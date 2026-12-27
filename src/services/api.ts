/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CHAT_DEFAULT_PAGE_LIMIT, WS_PATH } from '../../shared/constants.ts';
import type {
  AiUsageStatusResponse,
  ApiErrorResponse,
  AuthResponse,
  BallsResponse,
  ChatHistoryResponse,
  ChatMessageResponse,
  CommentaryListResponse,
  CreatePredictionRequest,
  HealthResponse,
  LeaderboardResponse,
  LoginRequest,
  MatchQaResponse,
  MatchesResponse,
  MyPredictionsResponse,
  PredictionResponse,
  RealtimeStatusResponse,
  SignupRequest,
  StartNewDemoMatchResponse,
} from '../../shared/contracts.ts';

/** Structured client error preserving HTTP status and backend error code. */
export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8);
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function parseErrorResponse(response: Response, fallback: string): Promise<ApiClientError> {
  const requestId = response.headers.get('x-request-id') ?? undefined;
  try {
    const data = (await response.json()) as Partial<ApiErrorResponse>;
    if (data?.error && typeof data.error.message === 'string') {
      return new ApiClientError(
        response.status,
        typeof data.error.code === 'string' ? data.error.code : 'REQUEST_FAILED',
        data.error.message,
        requestId,
      );
    }
  } catch {
    // Non-JSON error response; fall back to generic message.
  }
  return new ApiClientError(response.status, 'REQUEST_FAILED', fallback, requestId);
}

/**
 * Resolves the same-origin WebSocket URL for a match stream and replay cursor.
 */
export function getWebSocketUrl(matchId?: string, since: number = 0): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams();
  if (matchId) {
    params.set('matchId', matchId);
  }
  if (Number.isInteger(since) && since >= 0) {
    params.set('since', String(since));
  }
  const query = params.toString();
  return `${protocol}//${window.location.host}${WS_PATH}${query ? `?${query}` : ''}`;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, `Health check failed (${response.status})`);
  }
  return (await response.json()) as HealthResponse;
}

export async function fetchMatches(signal?: AbortSignal): Promise<MatchesResponse> {
  const response = await fetch('/api/matches', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to load matches (${response.status})`);
  }
  return (await response.json()) as MatchesResponse;
}

export async function fetchMatchBalls(
  matchId: string,
  since: number = 0,
  signal?: AbortSignal,
): Promise<BallsResponse> {
  const safeSince = Math.max(0, Math.trunc(since));
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to load deliveries (${response.status})`);
  }
  return (await response.json()) as BallsResponse;
}

export async function fetchRealtimeStatus(signal?: AbortSignal): Promise<RealtimeStatusResponse> {
  const response = await fetch('/api/realtime/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to load realtime status (${response.status})`);
  }
  return (await response.json()) as RealtimeStatusResponse;
}

/**
 * Development-only call to delete the previous demo match and start a fresh one.
 */
export async function requestNewDemoMatch(): Promise<StartNewDemoMatchResponse> {
  const response = await fetch('/api/dev/demo-match/reset', {
    method: 'POST',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to start a new demo match (${response.status})`);
  }
  return (await response.json()) as StartNewDemoMatchResponse;
}

export async function signupAccount(payload: SignupRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to create account.');
  }
  return (await response.json()) as AuthResponse;
}

export async function loginAccount(payload: LoginRequest): Promise<AuthResponse> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to sign in.');
  }
  return (await response.json()) as AuthResponse;
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
  signal?: AbortSignal,
): Promise<MyPredictionsResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to load your predictions.');
  }
  return (await response.json()) as MyPredictionsResponse;
}

export async function submitPrediction(
  matchId: string,
  token: string,
  payload: CreatePredictionRequest,
): Promise<PredictionResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to submit prediction.');
  }
  return (await response.json()) as PredictionResponse;
}

export async function fetchLeaderboard(
  matchId: string,
  limit = 50,
  offset = 0,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard?${params.toString()}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to load leaderboard.');
  }
  return (await response.json()) as LeaderboardResponse;
}

export async function fetchChatHistory(
  matchId: string,
  beforeId: number | null = null,
  limit = CHAT_DEFAULT_PAGE_LIMIT,
  signal?: AbortSignal,
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (beforeId !== null) {
    params.set('beforeId', String(beforeId));
  }
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to load chat messages.');
  }
  return (await response.json()) as ChatHistoryResponse;
}

export async function postChatMessage(
  matchId: string,
  token: string,
  body: string,
): Promise<ChatMessageResponse> {
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ body }),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to send message.');
  }
  return (await response.json()) as ChatMessageResponse;
}

export async function fetchMatchCommentary(
  matchId: string,
  since: number = 0,
  signal?: AbortSignal,
): Promise<CommentaryListResponse> {
  const safeSince = Math.max(0, Math.trunc(since));
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/commentary?since=${safeSince}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to load commentary.');
  }
  return (await response.json()) as CommentaryListResponse;
}

export async function askMatchQuestion(
  matchId: string,
  token: string,
  question: string,
): Promise<MatchQaResponse> {
  const correlationId = createRequestId();
  const response = await fetch(`/api/matches/${encodeURIComponent(matchId)}/qa`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Request-Id': correlationId,
    },
    body: JSON.stringify({ question }),
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to answer your question.');
  }
  const echoedRequestId = response.headers.get('x-request-id') ?? correlationId;
  const data = (await response.json()) as Partial<MatchQaResponse>;
  if (
    typeof data?.answer !== 'string' ||
    (data.source !== 'gemini' && data.source !== 'fallback') ||
    typeof data.groundedSeq !== 'number' ||
    !Number.isFinite(data.groundedSeq)
  ) {
    throw new ApiClientError(
      response.status,
      'INVALID_RESPONSE',
      'Unable to read the answer right now. Please try again.',
      echoedRequestId,
    );
  }
  return data as MatchQaResponse;
}

export async function fetchAdminAiUsage(
  token: string,
  matchId?: string | null,
  signal?: AbortSignal,
): Promise<AiUsageStatusResponse> {
  const query = matchId ? `?matchId=${encodeURIComponent(matchId)}` : '';
  const response = await fetch(`/api/admin/ai/usage${query}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response, 'Unable to load AI usage status.');
  }
  return (await response.json()) as AiUsageStatusResponse;
}
