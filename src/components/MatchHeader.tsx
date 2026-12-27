/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo } from 'react';
import type { DeliveryRecord, MatchSnapshot, MatchStatus } from '../../shared/contracts.ts';
import { computeChaseRequirement, getBallOutcomeLabel } from '../services/matchClient.ts';
import { TeamBadge } from './TeamBadge.tsx';

interface MatchHeaderProps {
  readonly match: MatchSnapshot;
  readonly balls?: readonly DeliveryRecord[];
  readonly showCurrentOver?: boolean;
}

function formatStatus(status: MatchStatus): string {
  switch (status) {
    case 'live':
      return 'Live';
    case 'innings_break':
      return 'Innings Break';
    case 'completed':
      return 'Completed';
    case 'pending':
      return 'Starting';
  }
}

const OVER_BALL_CLASSES = {
  neutral: 'bg-white/10 text-white border-white/15',
  boundary: 'bg-teal-400 text-slate-950 border-teal-300',
  wicket: 'bg-red-500 text-white border-red-400',
  extra: 'bg-amber-400/20 text-amber-300 border-amber-400/40',
} as const;

export function MatchHeader({ match, balls = [], showCurrentOver = true }: MatchHeaderProps) {
  const chase = computeChaseRequirement(match);
  const statusText = formatStatus(match.status);
  const isLive = match.status === 'live';

  // Compute current/latest over balls strictly from persisted deliveries for this match.
  const latestOverInfo = useMemo(() => {
    const innBalls = balls.filter(
      (b) => b.matchId === match.id && b.innings === match.currentInnings,
    );
    if (innBalls.length === 0) return null;
    const lastBall = innBalls[innBalls.length - 1]!;
    const currentOverIndex = lastBall.overNumber;
    const overBalls = innBalls
      .filter((b) => b.overNumber === currentOverIndex)
      .sort((a, b) => a.seq - b.seq);
    const runsInOver = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    return {
      overNumber: currentOverIndex + 1,
      balls: overBalls,
      runsInOver,
    };
  }, [balls, match.id, match.currentInnings]);

  // First innings summary when in second innings
  const firstInningsSummary = useMemo(() => {
    if (match.currentInnings !== 2) return null;
    if (match.targetRuns !== null) {
      return {
        team: match.bowlingTeam,
        runs: Math.max(0, match.targetRuns - 1),
      };
    }
    return null;
  }, [match.bowlingTeam, match.currentInnings, match.targetRuns]);

  return (
    <section
      aria-label="Live scoreboard"
      className="overflow-hidden rounded-2xl border border-[var(--kb-hero-border)] bg-[var(--kb-hero-bg)] text-[var(--kb-hero-ink)] shadow-sm"
    >
      <div className="p-4 sm:p-6">
        {/* Top meta line: Match title & Live/Completed indicator */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/10">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--kb-hero-muted)]">
              {match.formatOvers}-Over Match · Innings {match.currentInnings}
            </p>
            <h1 className="mt-0.5 truncate font-display text-base font-bold tracking-tight text-white sm:text-xl">
              {match.title}
            </h1>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap shrink-0 ${
              isLive
                ? 'bg-red-500 text-white'
                : match.status === 'innings_break'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                  : 'bg-white/12 text-slate-200 border border-white/15'
            }`}
          >
            {isLive && (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-white animate-pulse"
              />
            )}
            {statusText}
          </span>
        </div>

        {/* Main score display */}
        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-[1.35fr_1fr] lg:items-center">
          <div className="space-y-3">
            {/* Previous innings compact line (during chase) */}
            {firstInningsSummary && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-white/6 px-3.5 py-2 text-sm">
                <div className="flex items-center gap-2.5 min-w-0">
                  <TeamBadge teamName={firstInningsSummary.team} size="sm" variant="primary" />
                  <span className="truncate font-medium text-slate-200">
                    {firstInningsSummary.team}
                  </span>
                </div>
                <span className="font-mono text-sm font-semibold text-slate-300 tabular-nums whitespace-nowrap">
                  {firstInningsSummary.runs} ({match.formatOvers}.0)
                </span>
              </div>
            )}

            {/* Active batting team hero row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <TeamBadge
                  teamName={match.battingTeam}
                  size="lg"
                  variant={match.currentInnings === 2 ? 'secondary' : 'primary'}
                />
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-bold text-white sm:text-base">
                    {match.battingTeam}
                  </p>
                  <p className="text-xs text-[var(--kb-hero-muted)]">
                    vs {match.bowlingTeam}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <p
                  aria-label={`Score ${match.runs} for ${match.wickets}`}
                  className="font-mono text-4xl font-bold leading-none tracking-tight text-white tabular-nums sm:text-5xl"
                >
                  {match.runs}/{match.wickets}
                </p>
                <p
                  aria-label={`${match.oversDisplay} overs of ${match.formatOvers}`}
                  className="mt-1 font-mono text-xs font-medium text-[var(--kb-hero-accent)] tabular-nums sm:text-sm"
                >
                  {match.oversDisplay} / {match.formatOvers}.0 ov
                </p>
              </div>
            </div>

            {/* Result / Chase line */}
            {match.resultSummary && (
              <p className="rounded-xl bg-teal-500/15 border border-teal-400/25 px-3.5 py-2 text-sm font-semibold text-teal-200">
                {match.resultSummary}
              </p>
            )}

            {chase && (
              <p className="rounded-xl bg-white/8 px-3.5 py-2 text-xs font-medium text-slate-200 tabular-nums sm:text-sm">
                Need <strong className="text-[var(--kb-hero-accent)]">{chase.requiredRuns}</strong>{' '}
                {chase.requiredRuns === 1 ? 'run' : 'runs'} from{' '}
                <strong className="text-white">{chase.ballsRemaining}</strong>{' '}
                {chase.ballsRemaining === 1 ? 'ball' : 'balls'}
                <span className="ml-2 text-slate-400">
                  · RRR {chase.requiredRunRate.toFixed(2)}
                </span>
              </p>
            )}
          </div>

          {/* Right metrics strip + crease players */}
          <div className="space-y-3 rounded-xl bg-[var(--kb-hero-surface)] p-3.5 border border-white/8">
            <div className="grid grid-cols-3 gap-2 text-center border-b border-white/10 pb-3">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  CRR
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                  {match.runRate.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {match.targetRuns !== null ? 'Target' : 'Overs'}
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                  {match.targetRuns !== null ? match.targetRuns : `${match.formatOvers}.0`}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {chase ? 'RRR' : 'Wickets'}
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold text-[var(--kb-hero-accent)] tabular-nums">
                  {chase ? chase.requiredRunRate.toFixed(2) : `${match.wickets}/10`}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-slate-400">Striker</dt>
                <dd className="mt-0.5 truncate font-semibold text-white">{match.strikerName}*</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-wide text-slate-400">Non-Striker</dt>
                <dd className="mt-0.5 truncate font-medium text-slate-300">
                  {match.nonStrikerName}
                </dd>
              </div>
              <div className="col-span-2 pt-1 border-t border-white/8 flex items-center justify-between gap-2">
                <dt className="text-[10px] uppercase tracking-wide text-slate-400">Bowling</dt>
                <dd className="truncate font-semibold text-white">{match.bowlerName}</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Current / Last Over ball-by-ball circle strip */}
        {showCurrentOver && latestOverInfo && latestOverInfo.balls.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3.5">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-400 tabular-nums">
                Over {latestOverInfo.overNumber}
              </span>
              <div className="flex items-center gap-1.5">
                {latestOverInfo.balls.map((ball) => {
                  const outcome = getBallOutcomeLabel(ball);
                  return (
                    <span
                      key={ball.seq}
                      title={ball.shortSummary}
                      className={`inline-flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-full border px-1.5 font-mono text-[11px] font-bold tabular-nums ${OVER_BALL_CLASSES[outcome.tone]}`}
                    >
                      {outcome.label}
                    </span>
                  );
                })}
              </div>
            </div>
            <span className="shrink-0 font-mono text-xs font-semibold text-slate-300 tabular-nums">
              {latestOverInfo.runsInOver} {latestOverInfo.runsInOver === 1 ? 'run' : 'runs'}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
