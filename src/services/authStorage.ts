/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PublicUser } from '../../shared/contracts.ts';

const TOKEN_STORAGE_KEY = 'krikbuzz.auth.token';
const USER_STORAGE_KEY = 'krikbuzz.auth.user';

export interface StoredAuthSession {
  readonly token: string;
  readonly user: PublicUser;
}

export function loadStoredSession(): StoredAuthSession | null {
  try {
    const token = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    const rawUser = window.localStorage.getItem(USER_STORAGE_KEY);
    if (!token || !rawUser) {
      return null;
    }
    const parsed = JSON.parse(rawUser) as Partial<PublicUser>;
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.email !== 'string' ||
      typeof parsed.name !== 'string' ||
      (parsed.role !== 'fan' && parsed.role !== 'admin')
    ) {
      clearStoredSession();
      return null;
    }
    return { token, user: parsed as PublicUser };
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredAuthSession): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, session.token);
    window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(session.user));
  } catch {
    // Ignore storage quota/privacy mode failures; session stays in memory.
  }
}

export function clearStoredSession(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}
