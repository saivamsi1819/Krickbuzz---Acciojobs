/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { RealtimeStatusResponse } from '../../shared/contracts.ts';
import type { ConnectionState } from '../hooks/useMatchStream.ts';

interface ConnectionBannerProps {
  readonly state: ConnectionState;
  readonly isLiveMode: boolean;
  readonly isCompletedMatch: boolean;
  readonly realtimeStatus?: RealtimeStatusResponse | null;
}

const STATE_CONFIG: Record<
  ConnectionState,
  { readonly label: string; readonly dotClass: string; readonly textClass: string }
> = {
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-amber-500',
    textClass: 'text-[var(--kb-warning)]',
  },
  connected: {
    label: 'Connected',
    dotClass: 'bg-teal-500',
    textClass: 'text-[var(--kb-accent-ink)]',
  },
  reconnecting: {
    label: 'Reconnecting',
    dotClass: 'bg-amber-500',
    textClass: 'text-[var(--kb-warning)]',
  },
  recovering: {
    label: 'Syncing missed balls',
    dotClass: 'bg-sky-500',
    textClass: 'text-[var(--kb-info)]',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-red-500',
    textClass: 'text-[var(--kb-danger)]',
  },
};

export function ConnectionBanner({
  state,
  isLiveMode,
  isCompletedMatch,
  realtimeStatus,
}: ConnectionBannerProps) {
  if (isCompletedMatch && !isLiveMode) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[var(--kb-ink-muted)]"
      >
        <span className="font-medium">Match Archive · Read-only final record</span>
        <span className="whitespace-nowrap">Persisted history</span>
      </div>
    );
  }

  const config = STATE_CONFIG[state];
  const redisDegraded = Boolean(realtimeStatus && realtimeStatus.degraded);

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-xs"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${config.dotClass} ${
            state === 'connected' ? 'animate-pulse' : ''
          }`}
        />
        <span className={`font-semibold ${config.textClass}`}>{config.label}</span>
        <span className="text-[var(--kb-ink-muted)] hidden sm:inline">
          ·{' '}
          {state === 'connected'
            ? 'Live ball-by-ball stream'
            : state === 'recovering'
              ? 'Recovering from server history'
              : state === 'reconnecting'
                ? 'Waiting for server'
                : state === 'connecting'
                  ? 'Establishing stream'
                  : 'Stream paused'}
        </span>
      </div>

      {redisDegraded && (
        <span className="font-medium text-[var(--kb-warning)] whitespace-nowrap">
          {realtimeStatus?.status === 'missing_config'
            ? 'Single-node sync (Redis unconfigured)'
            : 'Local sync only (Redis unavailable)'}
        </span>
      )}
    </div>
  );
}
