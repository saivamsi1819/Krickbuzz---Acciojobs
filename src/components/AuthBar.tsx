/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { PublicUser } from '../../shared/contracts.ts';
import type { ThemePreference } from '../hooks/useTheme.ts';

interface AuthBarProps {
  readonly user: PublicUser | null;
  readonly submitting: boolean;
  readonly authError: string | null;
  readonly onClearError: () => void;
  readonly onSignIn: (email: string, password: string) => Promise<boolean>;
  readonly onSignUp: (name: string, email: string, password: string) => Promise<boolean>;
  readonly onSignOut: () => void;
  readonly themePreference?: ThemePreference;
  readonly onChangeTheme?: (next: ThemePreference) => void;
  readonly expandedByDefault?: boolean;
}

type AuthMode = 'login' | 'signup';

export function AuthBar({
  user,
  submitting,
  authError,
  onClearError,
  onSignIn,
  onSignUp,
  onSignOut,
  themePreference,
  onChangeTheme,
  expandedByDefault = false,
}: AuthBarProps) {
  const [panelOpen, setPanelOpen] = useState(expandedByDefault);
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setPanelOpen(true);
    onClearError();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const ok =
      mode === 'signup'
        ? await onSignUp(name.trim(), email.trim(), password)
        : await onSignIn(email.trim(), password);
    if (ok) {
      if (!expandedByDefault) setPanelOpen(false);
      setPassword('');
    }
  };

  return (
    <div className="space-y-4">
      <section
        aria-label="Account access"
        className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 sm:p-6"
      >
        {user ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <span
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--kb-accent)] font-display text-lg font-bold text-white"
              >
                {user.name.trim().charAt(0).toUpperCase() || 'U'}
              </span>
              <div className="min-w-0">
                <p className="truncate font-display text-lg font-bold text-[var(--kb-ink)]">
                  {user.name}
                </p>
                <p className="truncate text-sm text-[var(--kb-ink-muted)]">
                  {user.email} · {user.role === 'admin' ? 'Administrator' : 'Fan Member'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[42px] rounded-xl border border-[var(--kb-border-strong)] px-4 text-sm font-semibold text-[var(--kb-ink)] transition-colors hover:bg-[var(--kb-surface-muted)]"
            >
              Sign Out
            </button>
          </div>
        ) : (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--kb-ink)]">
                  Fan Account
                </h2>
                <p className="mt-0.5 text-sm text-[var(--kb-ink-muted)]">
                  Sign in to place over predictions, ask Match Q&amp;A, and join fan chat.
                </p>
              </div>

              <div className="inline-flex rounded-xl bg-[var(--kb-surface-muted)] p-1">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                    mode === 'login' && (panelOpen || expandedByDefault)
                      ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                      : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                    mode === 'signup' && (panelOpen || expandedByDefault)
                      ? 'bg-[var(--kb-accent)] text-white'
                      : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>

            {(panelOpen || expandedByDefault) && (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="mt-5 space-y-4 border-t border-[var(--kb-border)] pt-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  {mode === 'signup' && (
                    <label className="block text-xs font-semibold text-[var(--kb-ink-secondary)] sm:col-span-2">
                      Display Name
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Your name"
                        autoComplete="name"
                        className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-sm text-[var(--kb-ink)] placeholder:text-[var(--kb-ink-muted)] focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20"
                      />
                    </label>
                  )}

                  <label className="block text-xs font-semibold text-[var(--kb-ink-secondary)]">
                    Email
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="fan@example.com"
                      autoComplete="email"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-sm text-[var(--kb-ink)] placeholder:text-[var(--kb-ink-muted)] focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20"
                    />
                  </label>

                  <label className="block text-xs font-semibold text-[var(--kb-ink-secondary)]">
                    Password
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-sm text-[var(--kb-ink)] placeholder:text-[var(--kb-ink-muted)] focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20"
                    />
                  </label>
                </div>

                {authError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-[var(--kb-danger)]/25 bg-[var(--kb-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--kb-danger)]"
                  >
                    {authError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3">
                  {!expandedByDefault && (
                    <button
                      type="button"
                      onClick={() => {
                        setPanelOpen(false);
                        onClearError();
                      }}
                      className="min-h-[42px] px-3 text-xs font-semibold text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] rounded-xl bg-[var(--kb-accent)] px-6 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] disabled:opacity-60"
                  >
                    {submitting
                      ? 'Please wait…'
                      : mode === 'signup'
                        ? 'Create Fan Account'
                        : 'Sign In'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      {themePreference && onChangeTheme && (
        <section
          aria-label="Appearance"
          className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[var(--kb-ink)]">Appearance</h3>
              <p className="text-xs text-[var(--kb-ink-muted)]">
                Choose your preferred display theme. Saved automatically on this device.
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-[var(--kb-surface-muted)] p-1">
              {(['light', 'dark', 'system'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onChangeTheme(opt)}
                  className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold capitalize transition-colors ${
                    themePreference === opt
                      ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                      : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
