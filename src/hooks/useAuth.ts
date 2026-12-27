/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';
import type { PublicUser } from '../../shared/contracts.ts';
import { loginAccount, signupAccount } from '../services/api.ts';
import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
} from '../services/authStorage.ts';

export interface UseAuthResult {
  readonly user: PublicUser | null;
  readonly token: string | null;
  readonly submitting: boolean;
  readonly authError: string | null;
  readonly clearAuthError: () => void;
  readonly signIn: (email: string, password: string) => Promise<boolean>;
  readonly signUp: (name: string, email: string, password: string) => Promise<boolean>;
  readonly signOut: () => void;
}

export function useAuth(): UseAuthResult {
  const [session, setSession] = useState(() => loadStoredSession());
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<boolean> => {
    setSubmitting(true);
    setAuthError(null);
    try {
      const result = await loginAccount({ email, password });
      const next = { token: result.token, user: result.user };
      saveStoredSession(next);
      setSession(next);
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
      return false;
    } finally {
      setSubmitting(false);
    }
  }, []);

  const signUp = useCallback(
    async (name: string, email: string, password: string): Promise<boolean> => {
      setSubmitting(true);
      setAuthError(null);
      try {
        const result = await signupAccount({ name, email, password });
        const next = { token: result.token, user: result.user };
        saveStoredSession(next);
        setSession(next);
        return true;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to create account.');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  const signOut = useCallback(() => {
    clearStoredSession();
    setSession(null);
    setAuthError(null);
  }, []);

  return {
    user: session?.user ?? null,
    token: session?.token ?? null,
    submitting,
    authError,
    clearAuthError,
    signIn,
    signUp,
    signOut,
  };
}
