/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Trophy } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { LeaderboardEntry } from '../../shared/contracts.ts';
import { fetchLeaderboard } from '../services/api.ts';

interface LeaderboardPanelProps {
  readonly matchId: string;
  readonly currentUserId: string | null;
  readonly settlementVersion: number;
  readonly maxRows?: number;
}

export function LeaderboardPanel({
  matchId,
  currentUserId,
  settlementVersion,
  maxRows,
}: LeaderboardPanelProps) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchLeaderboard(matchId, 50, 0, signal);
        if (!signal?.aborted) {
          setEntries(res.entries);
          setTotal(res.total);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load leaderboard.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [matchId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLeaderboard(controller.signal);
    return () => controller.abort();
  }, [loadLeaderboard, settlementVersion]);

  const displayedEntries = maxRows ? entries.slice(0, maxRows) : entries;

  return (
    <section
      aria-label="Prediction leaderboard"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-4 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-[var(--kb-accent-ink)]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
            Leaderboard
          </h2>
        </div>
        <span className="text-xs font-medium text-[var(--kb-ink-muted)] tabular-nums whitespace-nowrap">
          {total} {total === 1 ? 'player' : 'players'}
        </span>
      </div>

      {loading && entries.length === 0 ? (
        <div className="space-y-2.5 p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 rounded-xl bg-[var(--kb-surface-muted)] animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-[var(--kb-danger)] sm:px-6">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLeaderboard()}
            className="font-semibold underline underline-offset-2"
          >
            Retry
          </button>
        </div>
      ) : displayedEntries.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-[var(--kb-ink-muted)] sm:px-6">
          No settled predictions for this match yet. Rankings appear once an over completes.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)]">
                <th scope="col" className="w-16 px-4 py-2.5 sm:px-6">
                  Rank
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Fan
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Pts
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  W / L
                </th>
                <th scope="col" className="px-4 py-2.5 text-right sm:px-6">
                  Acc
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kb-border)]">
              {displayedEntries.map((entry) => {
                const isSelf = currentUserId !== null && entry.userId === currentUserId;
                const medalClass =
                  entry.rank === 1
                    ? 'bg-amber-400/20 text-amber-700 dark:text-amber-300'
                    : entry.rank === 2
                      ? 'bg-slate-400/20 text-slate-700 dark:text-slate-200'
                      : entry.rank === 3
                        ? 'bg-orange-400/20 text-orange-700 dark:text-orange-300'
                        : 'text-[var(--kb-ink-muted)]';

                return (
                  <tr
                    key={entry.userId}
                    className={isSelf ? 'bg-[var(--kb-accent-soft)]/60' : undefined}
                  >
                    <td className="px-4 py-3 sm:px-6">
                      <span
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-full font-mono text-xs font-bold tabular-nums ${medalClass}`}
                      >
                        {entry.rank}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-semibold text-[var(--kb-ink)]">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="truncate">{entry.name}</span>
                        {isSelf && (
                          <span className="shrink-0 text-[11px] font-semibold text-[var(--kb-accent-ink)]">
                            You
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-bold text-[var(--kb-accent-ink)] tabular-nums">
                      {entry.points}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums">
                      {entry.won}/{entry.lost}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums sm:px-6">
                      {entry.accuracyPct.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
