/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import { CHAT_DEFAULT_PAGE_LIMIT, CHAT_MAX_PAGE_LIMIT } from '../../../shared/constants.ts';
import type { ChatHistoryResponse, ChatMessage } from '../../../shared/contracts.ts';
import { AppError } from '../../middleware/errorHandler.ts';

interface ChatMessageRow {
  id: string | number;
  match_id: string;
  user_id: string;
  user_name: string;
  body: string;
  created_at: Date | string;
}

export interface CreateChatMessageInput {
  readonly matchId: string;
  readonly userId: string;
  readonly userName: string;
  readonly body: string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapChatRow(row: ChatMessageRow): ChatMessage {
  return {
    id: Number(row.id),
    matchId: row.match_id,
    userId: row.user_id,
    name: row.user_name,
    body: row.body,
    createdAt: toIsoString(row.created_at),
  };
}

/**
 * Persists a validated fan chat message inside PostgreSQL.
 * Verifies the target match exists before insert so invalid matches return 404.
 */
export async function createChatMessage(
  pool: pg.Pool,
  input: CreateChatMessageInput,
): Promise<ChatMessage> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists`,
    [input.matchId],
  );
  if (!existsResult.rows[0]?.exists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${input.matchId}" was not found.`);
  }

  const inserted = await pool.query<ChatMessageRow>(
    `INSERT INTO chat_messages (match_id, user_id, user_name, body)
     VALUES ($1, $2, $3, $4)
     RETURNING id, match_id, user_id, user_name, body, created_at`,
    [input.matchId, input.userId, input.userName, input.body],
  );

  return mapChatRow(inserted.rows[0]!);
}

/**
 * Fetches paginated persisted chat history for a match, returning messages
 * ordered oldest -> newest with `hasMore` indicating whether earlier pages exist.
 */
export async function getChatHistory(
  pool: pg.Pool,
  matchId: string,
  beforeId: number | null = null,
  limit = CHAT_DEFAULT_PAGE_LIMIT,
): Promise<ChatHistoryResponse> {
  const existsResult = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1) AS exists`,
    [matchId],
  );
  if (!existsResult.rows[0]?.exists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
  }

  const boundedLimit = Math.min(Math.max(1, limit), CHAT_MAX_PAGE_LIMIT);
  const fetchLimit = boundedLimit + 1;

  const result =
    beforeId !== null
      ? await pool.query<ChatMessageRow>(
          `SELECT id, match_id, user_id, user_name, body, created_at
           FROM chat_messages
           WHERE match_id = $1 AND id < $2
           ORDER BY id DESC
           LIMIT $3`,
          [matchId, beforeId, fetchLimit],
        )
      : await pool.query<ChatMessageRow>(
          `SELECT id, match_id, user_id, user_name, body, created_at
           FROM chat_messages
           WHERE match_id = $1
           ORDER BY id DESC
           LIMIT $2`,
          [matchId, fetchLimit],
        );

  const hasMore = result.rows.length > boundedLimit;
  const pageRows = hasMore ? result.rows.slice(0, boundedLimit) : result.rows;
  // Reverse back to oldest -> newest for natural chat rendering.
  const messages = pageRows.reverse().map(mapChatRow);

  return {
    matchId,
    messages,
    hasMore,
  };
}
