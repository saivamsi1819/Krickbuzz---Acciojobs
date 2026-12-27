/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Home, Moon, Radio, Sun, Trophy, User } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PublicUser } from '../../shared/contracts.ts';
import type { ResolvedTheme } from '../hooks/useTheme.ts';

export type PrimaryRoute = 'home' | 'live' | 'leaderboard' | 'profile';

interface AppShellProps {
  readonly activeRoute: PrimaryRoute;
  readonly onSelectRoute: (route: PrimaryRoute) => void;
  readonly theme: ResolvedTheme;
  readonly onToggleTheme: () => void;
  readonly user: PublicUser | null;
  readonly isMatchLive: boolean;
  readonly children: ReactNode;
}

const NAV_ITEMS: readonly {
  readonly id: PrimaryRoute;
  readonly label: string;
  readonly icon: typeof Home;
}[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'leaderboard', label: 'Rankings', icon: Trophy },
  { id: 'profile', label: 'Profile', icon: User },
];

export function AppShell({
  activeRoute,
  onSelectRoute,
  theme,
  onToggleTheme,
  user,
  isMatchLive,
  children,
}: AppShellProps) {
  return (
    <div className="min-h-screen flex flex-col bg-[var(--kb-canvas)] text-[var(--kb-ink)] transition-colors duration-200">
      {/* Compact sticky top navigation bar (<= 56px on mobile) */}
      <header className="sticky top-0 z-30 h-14 w-full border-b border-[var(--kb-border)] bg-[var(--kb-surface)]/92 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Brand zone */}
          <button
            type="button"
            onClick={() => onSelectRoute('live')}
            className="inline-flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--kb-accent)]"
          >
            <svg
              viewBox="0 0 28 28"
              className="h-7 w-7 shrink-0"
              aria-hidden="true"
            >
              <circle cx="14" cy="14" r="13" fill="var(--kb-accent)" />
              <path
                d="M7 9.5C11.5 11.5 16.5 16.5 18.5 21M9.5 7C14 9 19 14 21 18.5"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
            <span className="font-display text-lg font-bold tracking-[-0.02em] text-[var(--kb-ink)]">
              Krikbuzz <span className="text-[var(--kb-accent-ink)]">Live</span>
            </span>
          </button>

          {/* Desktop primary navigation */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectRoute(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[var(--kb-accent-soft)] text-[var(--kb-accent-ink)]'
                      : 'text-[var(--kb-ink-muted)] hover:bg-[var(--kb-surface-muted)] hover:text-[var(--kb-ink)]'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.id === 'leaderboard' ? 'Leaderboard' : item.label}</span>
                  {item.id === 'live' && isMatchLive && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[var(--kb-live)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right actions: Theme toggle + Profile / Sign In */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/70 text-[var(--kb-ink-secondary)] transition-colors hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kb-accent)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4.5 w-4.5" aria-hidden="true" />
              ) : (
                <Moon className="h-4.5 w-4.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectRoute('profile')}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/70 px-3 text-xs font-semibold text-[var(--kb-ink)] transition-colors hover:border-[var(--kb-border-strong)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kb-accent)]"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--kb-accent)] text-[11px] font-bold text-white"
              >
                {user ? user.name.trim().charAt(0).toUpperCase() || 'U' : '?'}
              </span>
              <span className="hidden sm:inline max-w-[100px] truncate">
                {user ? user.name : 'Sign In'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main scrollable viewport (bottom padding clears mobile bottom nav) */}
      <main className="flex-1 w-full pb-20 md:pb-8">{children}</main>

      {/* Desktop footer */}
      <footer className="hidden md:block w-full border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/50">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-4 text-xs text-[var(--kb-ink-muted)]">
          <span>Krikbuzz Live</span>
          <span>Real-Time Cricket Match Centre</span>
        </div>
      </footer>

      {/* Mobile fixed bottom navigation bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 md:hidden border-t border-[var(--kb-border)] bg-[var(--kb-surface)]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid h-15 grid-cols-4 items-center px-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectRoute(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                  active
                    ? 'text-[var(--kb-accent-ink)]'
                    : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-full px-3.5 py-1 transition-colors ${
                    active ? 'bg-[var(--kb-accent-soft)]' : ''
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
                  {item.id === 'live' && isMatchLive && (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-0.5 h-2 w-2 rounded-full bg-[var(--kb-live)]"
                    />
                  )}
                </span>
                <span className="text-[10px] font-semibold tracking-tight leading-none">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
