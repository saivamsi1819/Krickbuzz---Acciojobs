/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MatchSnapshot, MatchStatus } from '../../shared/contracts.ts';
import { TeamBadge } from './TeamBadge.tsx';

interface MatchSelectorProps {
  readonly matches: readonly MatchSnapshot[];
  readonly selectedMatchId: string | null;
  readonly onSelectMatch: (matchId: string) => void;
  readonly variant?: 'strip' | 'grid';
}

function getStatusLabel(status: MatchStatus): string {
  switch (status) {
    case 'live':
      return 'Live';
    case 'innings_break':
      return 'Break';
    case 'completed':
      return 'Final';
    case 'pending':
      return 'Starting';
  }
}

export function MatchSelector({
  matches,
  selectedMatchId,
  onSelectMatch,
  variant = 'strip',
}: MatchSelectorProps) {
  if (matches.length === 0) {
    return null;
  }

  return (
    <section aria-label="Match selector" className="w-full">
      <div
        role="tablist"
        aria-label="Available matches"
        className={
          variant === 'grid'
            ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'
            : 'flex gap-2.5 overflow-x-auto no-scrollbar pb-1'
        }
      >
        {matches.map((item) => {
          const isSelected = item.id === selectedMatchId;
          const isLive = item.status === 'live' || item.status === 'innings_break';
          const statusLabel = getStatusLabel(item.status);
          const hasScore = item.seq > 0;

          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => onSelectMatch(item.id)}
              className={`group flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kb-accent)] ${
                variant === 'strip' ? 'shrink-0 min-w-[240px]' : 'w-full'
              } ${
                isSelected
                  ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-ink)]'
                  : 'border-[var(--kb-border)] bg-[var(--kb-surface)] text-[var(--kb-ink)] hover:border-[var(--kb-border-strong)]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <TeamBadge teamName={item.battingTeam} size="sm" variant="primary" />
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap">
                    {isLive && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-[var(--kb-live)]"
                      />
                    )}
                    <span
                      className={
                        isLive ? 'text-[var(--kb-live)]' : 'text-[var(--kb-ink-muted)]'
                      }
                    >
                      {statusLabel}
                    </span>
                    <span className="text-[var(--kb-ink-muted)]">·</span>
                    <span className="text-[var(--kb-ink-muted)] font-normal">
                      {item.formatOvers} ov
                    </span>
                  </p>
                  <p className="mt-0.5 truncate text-sm font-bold text-[var(--kb-ink)]">
                    {item.teamHome} vs {item.teamAway}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0">
                {hasScore ? (
                  <>
                    <p className="font-mono text-sm font-bold text-[var(--kb-ink)] tabular-nums">
                      {item.runs}/{item.wickets}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--kb-ink-muted)] tabular-nums">
                      {item.oversDisplay} ov
                    </p>
                  </>
                ) : (
                  <span className="text-xs text-[var(--kb-ink-muted)]">Pending</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
