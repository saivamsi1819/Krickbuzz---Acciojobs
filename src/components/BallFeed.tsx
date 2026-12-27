/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import type { CommentarySource, DeliveryRecord } from '../../shared/contracts.ts';
import { getBallOutcomeLabel } from '../services/matchClient.ts';

export interface BallCommentaryDisplay {
  readonly commentary: string;
  readonly source: CommentarySource;
}

interface BallFeedProps {
  readonly balls: readonly DeliveryRecord[];
  readonly loading: boolean;
  readonly isLiveMode: boolean;
  readonly commentaryBySeq?: Readonly<Record<number, BallCommentaryDisplay>>;
}

const TONE_CLASSES = {
  neutral: 'bg-[var(--kb-surface-muted)] text-[var(--kb-ink)] border-[var(--kb-border-strong)]',
  boundary: 'bg-[var(--kb-accent)] text-white border-[var(--kb-accent)]',
  wicket: 'bg-[var(--kb-live)] text-white border-[var(--kb-live)]',
  extra: 'bg-[var(--kb-warning-soft)] text-[var(--kb-warning)] border-[var(--kb-warning)]/35',
} as const;

function formatBallNumber(ball: DeliveryRecord): string {
  return `${ball.overNumber}.${ball.ballInOver}`;
}

function getExtraDescription(ball: DeliveryRecord): string | null {
  switch (ball.extraType) {
    case 'wide':
      return `Wide (+${ball.extraRuns})`;
    case 'no_ball':
      return `No Ball (+${ball.extraRuns})`;
    case 'bye':
      return `Bye (+${ball.extraRuns})`;
    case 'leg_bye':
      return `Leg Bye (+${ball.extraRuns})`;
    default:
      return null;
  }
}

export function BallFeed({ balls, loading, isLiveMode, commentaryBySeq }: BallFeedProps) {
  const [order, setOrder] = useState<'newest' | 'oldest'>('newest');

  const orderedBalls = useMemo(
    () => (order === 'newest' ? [...balls].reverse() : balls),
    [balls, order],
  );

  return (
    <section
      aria-label="Ball-by-ball feed"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <div>
          <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
            Commentary
          </h2>
          <p className="text-xs text-[var(--kb-ink-muted)] tabular-nums">
            {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-[var(--kb-surface-muted)] p-1">
          <button
            type="button"
            onClick={() => setOrder('newest')}
            className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              order === 'newest'
                ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
            }`}
          >
            Newest
          </button>
          <button
            type="button"
            onClick={() => setOrder('oldest')}
            className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              order === 'oldest'
                ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
            }`}
          >
            Oldest
          </button>
        </div>
      </div>

      {loading && balls.length === 0 ? (
        <div className="space-y-3 p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-start gap-3 animate-pulse">
              <div className="h-9 w-9 shrink-0 rounded-full bg-[var(--kb-surface-muted)]" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-1/3 rounded bg-[var(--kb-surface-muted)]" />
                <div className="h-3 w-4/5 rounded bg-[var(--kb-surface-muted)]" />
              </div>
            </div>
          ))}
        </div>
      ) : orderedBalls.length === 0 ? (
        <div className="px-5 py-12 text-center text-sm text-[var(--kb-ink-muted)]">
          {isLiveMode
            ? 'Waiting for the first delivery to be bowled.'
            : 'No deliveries recorded for this match.'}
        </div>
      ) : (
        <div className="max-h-[38rem] overflow-y-auto px-4 sm:px-6">
          <ol
            aria-label={
              order === 'newest'
                ? 'Deliveries ordered newest to oldest'
                : 'Deliveries ordered oldest to newest'
            }
            className="divide-y divide-[var(--kb-border)]"
          >
            {orderedBalls.map((ball, index) => {
              const previous = index > 0 ? orderedBalls[index - 1] : null;
              const isNewInnings = previous !== null && previous.innings !== ball.innings;
              const isNewOver =
                previous !== null && !isNewInnings && previous.overNumber !== ball.overNumber;
              const outcome = getBallOutcomeLabel(ball);
              const extraText = getExtraDescription(ball);
              const entry = commentaryBySeq?.[ball.seq];

              return (
                <li key={`${ball.matchId}-${ball.seq}`}>
                  {isNewInnings && (
                    <div className="-mx-4 bg-[var(--kb-surface-muted)] px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-[var(--kb-ink-secondary)] sm:-mx-6 sm:px-6">
                      Innings {ball.innings}
                    </div>
                  )}
                  {isNewOver && (
                    <div className="-mx-4 bg-[var(--kb-surface-muted)]/60 px-4 py-1.5 text-[11px] font-semibold text-[var(--kb-ink-muted)] tabular-nums sm:-mx-6 sm:px-6">
                      Over {ball.overNumber + 1} · Innings {ball.innings}
                    </div>
                  )}

                  <div className="flex items-start gap-3.5 py-3.5">
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-bold tabular-nums ${TONE_CLASSES[outcome.tone]}`}
                    >
                      {outcome.label}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--kb-ink)]">
                          <span className="mr-2 font-mono text-xs font-semibold text-[var(--kb-ink-muted)] tabular-nums">
                            {formatBallNumber(ball)}
                          </span>
                          {ball.bowlerName} to {ball.batterName}
                        </p>
                        {entry && (
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wide ${
                              entry.source === 'gemini'
                                ? 'text-[var(--kb-accent-ink)]'
                                : 'text-[var(--kb-ink-muted)]'
                            }`}
                          >
                            {entry.source === 'gemini' ? 'AI' : 'Auto'}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-sm leading-relaxed text-[var(--kb-ink-secondary)]">
                        {entry ? entry.commentary : ball.shortSummary}
                      </p>

                      {(extraText || ball.isWicket) && (
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs font-medium tabular-nums">
                          {ball.isWicket && (
                            <span className="font-semibold text-[var(--kb-danger)]">
                              Wicket{ball.wicketType ? ` (${ball.wicketType.replace('_', ' ')})` : ''}
                            </span>
                          )}
                          {extraText && (
                            <span className="text-[var(--kb-warning)]">{extraText}</span>
                          )}
                          <span className="text-[var(--kb-ink-muted)]">
                            {ball.totalRuns} {ball.totalRuns === 1 ? 'run' : 'runs'} added
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
