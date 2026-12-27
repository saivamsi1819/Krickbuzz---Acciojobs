/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import type { DeliveryRecord, MatchSnapshot } from '../../shared/contracts.ts';
import { buildInningsScorecard } from '../services/scorecard.ts';

interface ScorecardPanelProps {
  readonly match: MatchSnapshot;
  readonly balls: readonly DeliveryRecord[];
  readonly loading: boolean;
}

export function ScorecardPanel({ match, balls, loading }: ScorecardPanelProps) {
  const hasInnings2 =
    match.currentInnings === 2 || balls.some((b) => b.matchId === match.id && b.innings === 2);
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(
    match.currentInnings === 2 ? 2 : 1,
  );

  const activeInnings: 1 | 2 = hasInnings2 ? selectedInnings : 1;

  const scorecard = useMemo(
    () => buildInningsScorecard(match, balls, activeInnings),
    [match, balls, activeInnings],
  );

  if (loading && balls.length === 0) {
    return (
      <section
        aria-label="Match scorecard"
        className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5"
      >
        <div className="h-5 w-36 animate-pulse rounded bg-[var(--kb-surface-muted)]" />
        <div className="mt-4 space-y-2.5">
          <div className="h-10 rounded-lg bg-[var(--kb-surface-muted)] animate-pulse" />
          <div className="h-10 rounded-lg bg-[var(--kb-surface-muted)] animate-pulse" />
          <div className="h-10 rounded-lg bg-[var(--kb-surface-muted)] animate-pulse" />
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Match scorecard"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <div>
          <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
            Scorecard
          </h2>
          <p className="text-xs text-[var(--kb-ink-muted)] tabular-nums">
            {scorecard.battingTeam} {scorecard.totalRuns}/{scorecard.totalWickets} ({scorecard.oversDisplay} ov · RR {scorecard.runRate.toFixed(2)})
          </p>
        </div>

        {hasInnings2 && (
          <div className="inline-flex rounded-xl bg-[var(--kb-surface-muted)] p-1">
            <button
              type="button"
              onClick={() => setSelectedInnings(1)}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeInnings === 1
                  ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                  : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
              }`}
            >
              1st Inn
            </button>
            <button
              type="button"
              onClick={() => setSelectedInnings(2)}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeInnings === 2
                  ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                  : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
              }`}
            >
              2nd Inn
            </button>
          </div>
        )}
      </div>

      {scorecard.batters.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-[var(--kb-ink-muted)]">
          No deliveries recorded for this innings yet.
        </div>
      ) : (
        <div className="divide-y divide-[var(--kb-border)]">
          {/* Batting table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-[var(--kb-surface-muted)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)]">
                  <th scope="col" className="px-4 py-2.5 sm:px-6">
                    Batter
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-12">
                    R
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-12">
                    B
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-11 hidden sm:table-cell">
                    4s
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-11 hidden sm:table-cell">
                    6s
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right sm:px-6 w-16">
                    SR
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kb-border)]">
                {scorecard.batters.map((batter) => {
                  const isCrease =
                    !batter.isOut &&
                    match.currentInnings === activeInnings &&
                    match.status !== 'completed' &&
                    (batter.name === match.strikerName || batter.name === match.nonStrikerName);
                  return (
                    <tr key={batter.name}>
                      <td className="px-4 py-3 sm:px-6">
                        <p className="font-semibold text-[var(--kb-ink)]">
                          {batter.name}
                          {batter.name === match.strikerName && isCrease && (
                            <span className="ml-1 text-[var(--kb-accent-ink)]">*</span>
                          )}
                        </p>
                        <p className="text-xs text-[var(--kb-ink-muted)]">
                          {batter.isOut ? batter.dismissal : 'not out'}
                        </p>
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono font-bold text-[var(--kb-ink)] tabular-nums">
                        {batter.runs}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums">
                        {batter.balls}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-muted)] tabular-nums hidden sm:table-cell">
                        {batter.fours}
                      </td>
                      <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-muted)] tabular-nums hidden sm:table-cell">
                        {batter.sixes}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums sm:px-6">
                        {batter.strikeRate.toFixed(1)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Extras & Total row */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--kb-surface-muted)]/40 px-4 py-3 text-xs sm:px-6 tabular-nums">
            <span className="text-[var(--kb-ink-secondary)]">
              <strong className="font-semibold text-[var(--kb-ink)]">Extras:</strong>{' '}
              {scorecard.extras.total} (wd {scorecard.extras.wide}, nb {scorecard.extras.noBall}, b{' '}
              {scorecard.extras.bye}, lb {scorecard.extras.legBye})
            </span>
            <span className="font-mono font-bold text-[var(--kb-ink)]">
              Total {scorecard.totalRuns}/{scorecard.totalWickets} ({scorecard.oversDisplay})
            </span>
          </div>

          {/* Bowling table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-[var(--kb-surface-muted)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)]">
                  <th scope="col" className="px-4 py-2.5 sm:px-6">
                    Bowler
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-12">
                    O
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-10 hidden sm:table-cell">
                    M
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-12">
                    R
                  </th>
                  <th scope="col" className="px-2.5 py-2.5 text-right w-10">
                    W
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right sm:px-6 w-16">
                    Econ
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--kb-border)]">
                {scorecard.bowlers.map((bowler) => (
                  <tr key={bowler.name}>
                    <td className="px-4 py-3 font-semibold text-[var(--kb-ink)] sm:px-6">
                      {bowler.name}
                    </td>
                    <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums">
                      {bowler.oversDisplay}
                    </td>
                    <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-muted)] tabular-nums hidden sm:table-cell">
                      {bowler.maidens}
                    </td>
                    <td className="px-2.5 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums">
                      {bowler.runsConceded}
                    </td>
                    <td className="px-2.5 py-3 text-right font-mono font-bold text-[var(--kb-ink)] tabular-nums">
                      {bowler.wickets}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-[var(--kb-ink-secondary)] tabular-nums sm:px-6">
                      {bowler.economy.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Fall of wickets */}
          {scorecard.fallOfWickets.length > 0 && (
            <div className="px-4 py-3.5 sm:px-6">
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)]">
                Fall of Wickets
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--kb-ink-secondary)] tabular-nums">
                {scorecard.fallOfWickets
                  .map((fow) => `${fow.wicketNumber}-${fow.score} (${fow.batterName}, ${fow.oversLabel} ov)`)
                  .join(' · ')}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
