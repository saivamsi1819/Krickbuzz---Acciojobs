/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { CHAT_MAX_MESSAGE_LENGTH } from '../../../shared/constants.ts';

export type ModerationResult =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

// Rejects control characters (except standard spaces/newlines normalized to spaces) and null bytes.
const CONTROL_CHAR_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Dangerous URI schemes rejected regardless of context.
const UNSAFE_SCHEME_PATTERN = /\b(?:javascript|vbscript|data)\s*:/i;

// URL counter to block link spam.
const URL_PATTERN = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;

// Concise profanity/abuse filter evaluated at word boundaries (case-insensitive).
const BLOCKED_TERM_PATTERNS: readonly RegExp[] = [
  /\b(?:fuck|fucking|fucker|shit|bullshit|bitch|asshole|bastard|dickhead|motherfucker)\b/i,
  /\b(?:kill yourself|kys)\b/i,
];

/**
 * Validates and moderates a raw chat message strictly on the server.
 * Note: Frontend also renders all chat text as plain React text nodes (never HTML).
 */
export function validateAndModerateChatMessage(rawBody: unknown): ModerationResult {
  if (typeof rawBody !== 'string') {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Message body must be a string.',
    };
  }

  if (CONTROL_CHAR_PATTERN.test(rawBody)) {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Message contains unsupported control characters.',
    };
  }

  // Collapse tabs/newlines into single spaces and trim outer whitespace.
  const normalized = rawBody.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();

  if (normalized.length === 0) {
    return {
      ok: false,
      code: 'INVALID_MESSAGE',
      message: 'Message cannot be empty.',
    };
  }

  if (normalized.length > CHAT_MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      code: 'MESSAGE_TOO_LONG',
      message: `Message cannot exceed ${CHAT_MAX_MESSAGE_LENGTH} characters.`,
    };
  }

  if (UNSAFE_SCHEME_PATTERN.test(normalized)) {
    return {
      ok: false,
      code: 'MESSAGE_BLOCKED',
      message: 'Message was blocked because it contains an unsafe link.',
    };
  }

  const urls = normalized.match(URL_PATTERN);
  if (urls && urls.length > 2) {
    return {
      ok: false,
      code: 'MESSAGE_BLOCKED',
      message: 'Message was blocked because it contains too many links.',
    };
  }

  for (const pattern of BLOCKED_TERM_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        ok: false,
        code: 'MESSAGE_BLOCKED',
        message: 'Message was blocked by community moderation rules.',
      };
    }
  }

  return { ok: true, body: normalized };
}
