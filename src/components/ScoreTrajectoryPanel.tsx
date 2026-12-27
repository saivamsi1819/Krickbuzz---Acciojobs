/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo, useState } from 'react';
import type { DeliveryRecord, MatchSnapshot } from '../../shared/contracts.ts';
import type {
  InningsTrajectory,
  MatchTrajectoryData,
  TrajectoryPoint,
} from '../services/trajectory.ts';
import { buildMatchTrajectories } from '../services/trajectory.ts';

interface ScoreTrajectoryPanelProps {
  readonly match: MatchSnapshot;
  readonly balls: readonly DeliveryRecord[];
  readonly loading: boolean;
}

type ChartMode = 'worm' | 'manhattan' | 'runrate';
type InningsFilter = 'both' | '1' | '2';

function getShortTeamName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return name.slice(0, 3).toUpperCase();
}

function getNiceYMax(maxVal: number, stepOptions: readonly number[]): { max: number; step: number } {
  const target = Math.max(maxVal, 6);
  for (const step of stepOptions) {
    const rounded = Math.ceil(target / step) * step;
    if (rounded / step <= 6 && rounded / step >= 3) {
      return { max: rounded, step };
    }
  }
  const fallbackStep = Math.ceil(target / 4 / 10) * 10 || 10;
  return { max: fallbackStep * 4, step: fallbackStep };
}

function findPointAtOver(
  innings: InningsTrajectory,
  oversFloat: number,
): TrajectoryPoint {
  let best = innings.points[0]!;
  for (const pt of innings.points) {
    if (pt.oversFloat <= oversFloat + 0.0001) {
      best = pt;
    } else {
      break;
    }
  }
  return best;
}

export function ScoreTrajectoryPanel({ match, balls, loading }: ScoreTrajectoryPanelProps) {
  const [chartMode, setChartMode] = useState<ChartMode>('worm');
  const [inningsFilter, setInningsFilter] = useState<InningsFilter>('both');
  const [hoverOver, setHoverOver] = useState<number | null>(null);

  const trajectory = useMemo<MatchTrajectoryData>(
    () => buildMatchTrajectories(match, balls),
    [match, balls],
  );

  const hasInnings2 = trajectory.innings2 !== null && trajectory.innings2.deliveryCount > 0;
  const effectiveFilter: InningsFilter =
    !hasInnings2 && inningsFilter !== '1' ? '1' : inningsFilter;

  const showInn1 = effectiveFilter === 'both' || effectiveFilter === '1';
  const showInn2 = hasInnings2 && (effectiveFilter === 'both' || effectiveFilter === '2');

  const totalDeliveries =
    trajectory.innings1.deliveryCount + (trajectory.innings2?.deliveryCount ?? 0);

  if (loading && totalDeliveries === 0) {
    return (
      <section
        aria-label="Innings score trajectory"
        className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-5"
      >
        <div className="h-5 w-44 animate-pulse rounded bg-[var(--kb-surface-muted)]" />
        <div className="mt-4 h-64 w-full animate-pulse rounded-xl bg-[var(--kb-surface-muted)]" />
      </section>
    );
  }

  const latestActive =
    showInn2 && trajectory.innings2
      ? trajectory.innings2
      : trajectory.innings1;

  const maxOverReached = Math.max(
    trajectory.innings1.points[trajectory.innings1.points.length - 1]?.oversFloat ?? 0,
    trajectory.innings2?.points[trajectory.innings2.points.length - 1]?.oversFloat ?? 0,
  );
  const xAxisMax = Math.max(
    match.formatOvers > 0 ? match.formatOvers : 20,
    Math.ceil(maxOverReached),
    1,
  );
  const xTickStep = xAxisMax <= 6 ? 1 : xAxisMax <= 12 ? 2 : xAxisMax <= 20 ? 4 : 5;
  const xTicks: number[] = [];
  for (let t = 0; t <= xAxisMax; t += xTickStep) {
    xTicks.push(t);
  }
  if (xTicks[xTicks.length - 1] !== xAxisMax) {
    xTicks.push(xAxisMax);
  }

  // Active readout over (hovered or latest bowled)
  const activeOver = hoverOver !== null ? hoverOver : maxOverReached;
  const inn1Readout = findPointAtOver(trajectory.innings1, activeOver);
  const inn2Readout = trajectory.innings2 ? findPointAtOver(trajectory.innings2, activeOver) : null;

  return (
    <section
      aria-label="Innings score trajectory"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <div>
          <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
            Match Trajectory
          </h2>
          <p className="text-xs text-[var(--kb-ink-muted)] tabular-nums">
            {latestActive.teamName} {latestActive.totalRuns}/{latestActive.totalWickets} ({latestActive.oversDisplay} / {match.formatOvers}.0 ov)
          </p>
        </div>

        {/* Innings scope switcher */}
        <div
          role="group"
          aria-label="Select innings to display"
          className="inline-flex items-center rounded-xl bg-[var(--kb-surface-muted)] p-1"
        >
          <button
            type="button"
            onClick={() => setInningsFilter('1')}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
              effectiveFilter === '1'
                ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
            }`}
          >
            {getShortTeamName(trajectory.innings1.teamName)}
          </button>
          {hasInnings2 && trajectory.innings2 && (
            <>
              <button
                type="button"
                onClick={() => setInningsFilter('2')}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveFilter === '2'
                    ? 'bg-[var(--kb-surface)] text-[var(--kb-ink)] shadow-xs'
                    : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                }`}
              >
                {getShortTeamName(trajectory.innings2.teamName)}
              </button>
              <button
                type="button"
                onClick={() => setInningsFilter('both')}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                  effectiveFilter === 'both'
                    ? 'bg-[var(--kb-ink)] text-[var(--kb-surface)]'
                    : 'text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)]'
                }`}
              >
                Both
              </button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-4 px-4 py-4 sm:px-6 sm:py-5">
        {/* Mini visual chart selector cards inspired by modern cricket apps */}
        <div
          role="tablist"
          aria-label="Chart view"
          className="grid grid-cols-3 gap-2.5 sm:max-w-md"
        >
          {(
            [
              { id: 'worm', label: 'Worm Graph' },
              { id: 'manhattan', label: 'Over Runs' },
              { id: 'runrate', label: 'Run Rate' },
            ] as const
          ).map((item) => {
            const active = chartMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setChartMode(item.id);
                  setHoverOver(null);
                }}
                className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 transition-all min-h-[68px] ${
                  active
                    ? 'border-[var(--kb-accent)] bg-[var(--kb-accent-soft)] text-[var(--kb-ink)]'
                    : 'border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/60 text-[var(--kb-ink-muted)] hover:border-[var(--kb-border-strong)] hover:text-[var(--kb-ink)]'
                }`}
              >
                <svg
                  viewBox="0 0 64 26"
                  className="h-6 w-14 overflow-visible"
                  aria-hidden="true"
                >
                  {item.id === 'worm' && (
                    <>
                      <path
                        d="M2 24 L16 19 L28 15 L44 8 L62 3"
                        fill="none"
                        stroke="var(--kb-chart-team1)"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <path
                        d="M2 24 L16 21 L28 13 L44 10 L62 6"
                        fill="none"
                        stroke="var(--kb-chart-team2)"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        opacity="0.85"
                      />
                      <circle cx="28" cy="15" r="2.2" fill="var(--kb-chart-wicket)" />
                      <circle cx="44" cy="10" r="2.2" fill="var(--kb-chart-wicket)" />
                    </>
                  )}
                  {item.id === 'manhattan' && (
                    <>
                      <rect x="4" y="14" width="6" height="10" rx="1" fill="var(--kb-chart-team1)" />
                      <rect x="14" y="8" width="6" height="16" rx="1" fill="var(--kb-chart-team1)" opacity="0.85" />
                      <rect x="24" y="11" width="6" height="13" rx="1" fill="var(--kb-chart-team2)" />
                      <rect x="34" y="4" width="6" height="20" rx="1" fill="var(--kb-chart-team1)" />
                      <rect x="44" y="10" width="6" height="14" rx="1" fill="var(--kb-chart-team2)" opacity="0.85" />
                      <rect x="54" y="6" width="6" height="18" rx="1" fill="var(--kb-chart-team1)" />
                    </>
                  )}
                  {item.id === 'runrate' && (
                    <>
                      <path
                        d="M2 18 L14 8 L26 17 L38 6 L50 13 L62 9"
                        fill="none"
                        stroke="var(--kb-chart-team1)"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M2 16 L14 13 L26 11 L38 15 L50 9 L62 12"
                        fill="none"
                        stroke="var(--kb-chart-team2)"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity="0.85"
                      />
                    </>
                  )}
                </svg>
                <span className="text-[11px] font-semibold whitespace-nowrap">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Empty state */}
        {totalDeliveries === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)]/50 px-6 py-12 text-center">
            <p className="font-display text-sm font-bold text-[var(--kb-ink)]">
              Waiting for the first delivery
            </p>
            <p className="mt-1 max-w-sm text-xs text-[var(--kb-ink-muted)]">
              The score trajectory begins at 0.0 overs and updates automatically from persisted deliveries as the match unfolds.
            </p>
          </div>
        ) : (
          <>
            {/* Live scrubber readout bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--kb-surface-muted)] px-3.5 py-2 text-xs tabular-nums">
              <span className="font-semibold text-[var(--kb-ink)]">
                At {hoverOver !== null ? `${hoverOver.toFixed(1)} Ov` : `${latestActive.oversDisplay} Ov`}
              </span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {showInn1 && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--kb-ink-secondary)]">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: 'var(--kb-chart-team1)' }}
                    />
                    {getShortTeamName(trajectory.innings1.teamName)}{' '}
                    <strong className="font-mono text-[var(--kb-ink)]">
                      {chartMode === 'runrate'
                        ? inn1Readout.runRate.toFixed(2)
                        : `${inn1Readout.runs}/${inn1Readout.wickets}`}
                    </strong>
                    <span className="text-[var(--kb-ink-muted)]">({inn1Readout.oversLabel})</span>
                  </span>
                )}
                {showInn2 && trajectory.innings2 && inn2Readout && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--kb-ink-secondary)]">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: 'var(--kb-chart-team2)' }}
                    />
                    {getShortTeamName(trajectory.innings2.teamName)}{' '}
                    <strong className="font-mono text-[var(--kb-ink)]">
                      {chartMode === 'runrate'
                        ? inn2Readout.runRate.toFixed(2)
                        : `${inn2Readout.runs}/${inn2Readout.wickets}`}
                    </strong>
                    <span className="text-[var(--kb-ink-muted)]">({inn2Readout.oversLabel})</span>
                  </span>
                )}
              </div>
            </div>

            {/* Chart canvas */}
            {chartMode === 'worm' && (
              <WormChartSvg
                trajectory={trajectory}
                showInn1={showInn1}
                showInn2={showInn2}
                xAxisMax={xAxisMax}
                xTicks={xTicks}
                targetRuns={match.targetRuns}
                hoverOver={hoverOver}
                onHoverOver={setHoverOver}
              />
            )}

            {chartMode === 'manhattan' && (
              <ManhattanChartSvg
                trajectory={trajectory}
                showInn1={showInn1}
                showInn2={showInn2}
                xAxisMax={xAxisMax}
              />
            )}

            {chartMode === 'runrate' && (
              <RunRateChartSvg
                trajectory={trajectory}
                showInn1={showInn1}
                showInn2={showInn2}
                xAxisMax={xAxisMax}
                xTicks={xTicks}
                hoverOver={hoverOver}
                onHoverOver={setHoverOver}
              />
            )}

            {/* Legend */}
            <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-[var(--kb-border)] pt-3 text-xs text-[var(--kb-ink-secondary)]">
              {showInn1 && (
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: 'var(--kb-chart-team1)' }}
                  />
                  {trajectory.innings1.teamName}
                </span>
              )}
              {showInn2 && trajectory.innings2 && (
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: 'var(--kb-chart-team2)' }}
                  />
                  {trajectory.innings2.teamName}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span
                  aria-hidden="true"
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ backgroundColor: 'var(--kb-chart-wicket)' }}
                >
                  W
                </span>
                Wickets
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

interface WormChartSvgProps {
  readonly trajectory: MatchTrajectoryData;
  readonly showInn1: boolean;
  readonly showInn2: boolean;
  readonly xAxisMax: number;
  readonly xTicks: readonly number[];
  readonly targetRuns: number | null;
  readonly hoverOver: number | null;
  readonly onHoverOver: (over: number | null) => void;
}

function WormChartSvg({
  trajectory,
  showInn1,
  showInn2,
  xAxisMax,
  xTicks,
  targetRuns,
  hoverOver,
  onHoverOver,
}: WormChartSvgProps) {
  const width = 680;
  const height = 280;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxRunsRaw = Math.max(
    showInn1 ? trajectory.innings1.totalRuns : 0,
    showInn2 && trajectory.innings2 ? trajectory.innings2.totalRuns : 0,
    showInn2 && targetRuns !== null ? targetRuns : 0,
    20,
  );
  const { max: yMax, step: yStep } = getNiceYMax(maxRunsRaw * 1.08, [10, 20, 40, 50, 60, 80, 100]);
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax; v += yStep) {
    yTicks.push(v);
  }

  const xScale = (ov: number) => padLeft + (Math.min(ov, xAxisMax) / xAxisMax) * plotW;
  const yScale = (runs: number) => padTop + plotH - (Math.min(runs, yMax) / yMax) * plotH;

  const buildPath = (innings: InningsTrajectory) =>
    innings.points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xScale(pt.oversFloat).toFixed(1)},${yScale(pt.runs).toFixed(1)}`)
      .join(' ');

  const handlePointerMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    onHoverOver(Number((relX * xAxisMax).toFixed(1)));
  };

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label={`Cumulative runs worm graph comparing innings up to ${xAxisMax} overs`}
      >
        {/* Horizontal gridlines + Y labels */}
        {yTicks.map((tick) => {
          const y = yScale(tick);
          return (
            <g key={`y-${tick}`}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--kb-chart-grid)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--kb-chart-axis)"
                className="font-mono tabular-nums"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Vertical gridlines + X labels */}
        {xTicks.map((tick) => {
          const x = xScale(tick);
          return (
            <g key={`x-${tick}`}>
              <line
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + plotH}
                stroke="var(--kb-chart-grid)"
                strokeWidth="1"
              />
              <text
                x={x}
                y={padTop + plotH + 18}
                textAnchor="middle"
                fontSize="11"
                fill="var(--kb-chart-axis)"
                className="font-mono tabular-nums"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Axis titles */}
        <text x={padLeft - 8} y={padTop - 8} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          Runs
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          Overs
        </text>

        {/* Target reference line during chase */}
        {showInn2 && targetRuns !== null && targetRuns <= yMax && (
          <g>
            <line
              x1={padLeft}
              y1={yScale(targetRuns)}
              x2={width - padRight}
              y2={yScale(targetRuns)}
              stroke="var(--kb-chart-team1)"
              strokeDasharray="4 4"
              strokeWidth="1.2"
              opacity="0.5"
            />
            <text
              x={width - padRight}
              y={yScale(targetRuns) - 5}
              textAnchor="end"
              fontSize="10"
              fill="var(--kb-chart-axis)"
              className="font-mono"
            >
              Target {targetRuns}
            </text>
          </g>
        )}

        {/* Innings 1 line */}
        {showInn1 && trajectory.innings1.points.length > 1 && (
          <path
            d={buildPath(trajectory.innings1)}
            fill="none"
            stroke="var(--kb-chart-team1)"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Innings 2 line */}
        {showInn2 && trajectory.innings2 && trajectory.innings2.points.length > 1 && (
          <path
            d={buildPath(trajectory.innings2)}
            fill="none"
            stroke="var(--kb-chart-team2)"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Wicket markers — Innings 1 */}
        {showInn1 &&
          trajectory.innings1.wicketPoints.map((pt) => (
            <g key={`w1-${pt.seq}`}>
              <title>
                {trajectory.innings1.teamName} Wicket #{pt.wickets}: {pt.runs}/{pt.wickets} ({pt.oversLabel} ov) — {pt.batterName}
              </title>
              <circle
                cx={xScale(pt.oversFloat)}
                cy={yScale(pt.runs)}
                r="6.5"
                fill="var(--kb-chart-wicket)"
                stroke="var(--kb-surface)"
                strokeWidth="1.6"
              />
              <text
                x={xScale(pt.oversFloat)}
                y={yScale(pt.runs) + 3}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
              >
                W
              </text>
            </g>
          ))}

        {/* Wicket markers — Innings 2 */}
        {showInn2 &&
          trajectory.innings2?.wicketPoints.map((pt) => (
            <g key={`w2-${pt.seq}`}>
              <title>
                {trajectory.innings2!.teamName} Wicket #{pt.wickets}: {pt.runs}/{pt.wickets} ({pt.oversLabel} ov) — {pt.batterName}
              </title>
              <circle
                cx={xScale(pt.oversFloat)}
                cy={yScale(pt.runs)}
                r="6.5"
                fill="var(--kb-chart-wicket)"
                stroke="var(--kb-surface)"
                strokeWidth="1.6"
              />
              <text
                x={xScale(pt.oversFloat)}
                y={yScale(pt.runs) + 3}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill="#ffffff"
              >
                W
              </text>
            </g>
          ))}

        {/* Hover crosshair */}
        {hoverOver !== null && (
          <line
            x1={xScale(hoverOver)}
            y1={padTop}
            x2={xScale(hoverOver)}
            y2={padTop + plotH}
            stroke="var(--kb-ink-muted)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* Transparent interactive overlay for mouse/touch scrubbing */}
        <rect
          x={padLeft}
          y={padTop}
          width={plotW}
          height={plotH}
          fill="transparent"
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerMove}
          onPointerLeave={() => onHoverOver(null)}
        />
      </svg>
    </div>
  );
}

interface ManhattanChartSvgProps {
  readonly trajectory: MatchTrajectoryData;
  readonly showInn1: boolean;
  readonly showInn2: boolean;
  readonly xAxisMax: number;
}

function ManhattanChartSvg({ trajectory, showInn1, showInn2, xAxisMax }: ManhattanChartSvgProps) {
  const width = 680;
  const height = 260;
  const padLeft = 38;
  const padRight = 14;
  const padTop = 22;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxOverRuns = Math.max(
    ...trajectory.innings1.overSummaries.map((o) => o.runs),
    ...(trajectory.innings2?.overSummaries.map((o) => o.runs) ?? []),
    12,
  );
  const { max: yMax, step: yStep } = getNiceYMax(maxOverRuns * 1.15, [4, 5, 6, 8, 10]);
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax; v += yStep) yTicks.push(v);

  const inn1Map = new Map(trajectory.innings1.overSummaries.map((o) => [o.overNumber, o]));
  const inn2Map = new Map((trajectory.innings2?.overSummaries ?? []).map((o) => [o.overNumber, o]));
  const slotW = plotW / xAxisMax;
  const dual = showInn1 && showInn2 && trajectory.innings2 !== null;
  const barW = Math.max(2, dual ? slotW * 0.36 : slotW * 0.62);

  const yScale = (runs: number) => padTop + plotH - (Math.min(runs, yMax) / yMax) * plotH;

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label="Runs scored per over Manhattan bar chart"
      >
        {yTicks.map((tick) => (
          <g key={`my-${tick}`}>
            <line
              x1={padLeft}
              y1={yScale(tick)}
              x2={width - padRight}
              y2={yScale(tick)}
              stroke="var(--kb-chart-grid)"
            />
            <text
              x={padLeft - 6}
              y={yScale(tick) + 4}
              textAnchor="end"
              fontSize="11"
              fill="var(--kb-chart-axis)"
              className="font-mono tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}

        {Array.from({ length: xAxisMax }, (_, idx) => idx + 1).map((ovNum) => {
          const centerX = padLeft + (ovNum - 0.5) * slotW;
          const o1 = showInn1 ? inn1Map.get(ovNum) : undefined;
          const o2 = showInn2 ? inn2Map.get(ovNum) : undefined;
          const showLabel = xAxisMax <= 10 || ovNum === 1 || ovNum % 2 === 0 || ovNum === xAxisMax;

          return (
            <g key={`ov-${ovNum}`}>
              {o1 && (
                <g>
                  <title>
                    {trajectory.innings1.teamName} Over {ovNum}: {o1.runs} runs, {o1.wickets} wkt(s)
                  </title>
                  <rect
                    x={dual ? centerX - barW - 1 : centerX - barW / 2}
                    y={yScale(o1.runs)}
                    width={barW}
                    height={Math.max(2, padTop + plotH - yScale(o1.runs))}
                    rx="2"
                    fill="var(--kb-chart-team1)"
                  />
                  {o1.wickets > 0 && (
                    <circle
                      cx={dual ? centerX - barW / 2 - 1 : centerX}
                      cy={Math.max(padTop + 4, yScale(o1.runs) - 6)}
                      r="3.2"
                      fill="var(--kb-chart-wicket)"
                    />
                  )}
                </g>
              )}
              {o2 && (
                <g>
                  <title>
                    {trajectory.innings2!.teamName} Over {ovNum}: {o2.runs} runs, {o2.wickets} wkt(s)
                  </title>
                  <rect
                    x={dual ? centerX + 1 : centerX - barW / 2}
                    y={yScale(o2.runs)}
                    width={barW}
                    height={Math.max(2, padTop + plotH - yScale(o2.runs))}
                    rx="2"
                    fill="var(--kb-chart-team2)"
                  />
                  {o2.wickets > 0 && (
                    <circle
                      cx={dual ? centerX + barW / 2 + 1 : centerX}
                      cy={Math.max(padTop + 4, yScale(o2.runs) - 6)}
                      r="3.2"
                      fill="var(--kb-chart-wicket)"
                    />
                  )}
                </g>
              )}
              {showLabel && (
                <text
                  x={centerX}
                  y={padTop + plotH + 17}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--kb-chart-axis)"
                  className="font-mono tabular-nums"
                >
                  {ovNum}
                </text>
              )}
            </g>
          );
        })}

        <text x={padLeft - 6} y={padTop - 8} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          Runs
        </text>
        <text x={width - padRight} y={height - 4} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          Over
        </text>
      </svg>
    </div>
  );
}

interface RunRateChartSvgProps {
  readonly trajectory: MatchTrajectoryData;
  readonly showInn1: boolean;
  readonly showInn2: boolean;
  readonly xAxisMax: number;
  readonly xTicks: readonly number[];
  readonly hoverOver: number | null;
  readonly onHoverOver: (over: number | null) => void;
}

function RunRateChartSvg({
  trajectory,
  showInn1,
  showInn2,
  xAxisMax,
  xTicks,
  hoverOver,
  onHoverOver,
}: RunRateChartSvgProps) {
  const width = 680;
  const height = 260;
  const padLeft = 42;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 36;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxRr = Math.max(
    showInn1 ? Math.max(...trajectory.innings1.overSummaries.map((o) => o.runRate), 0) : 0,
    showInn2 && trajectory.innings2
      ? Math.max(...trajectory.innings2.overSummaries.map((o) => o.runRate), 0)
      : 0,
    8,
  );
  const { max: yMax, step: yStep } = getNiceYMax(maxRr * 1.15, [2, 3, 4, 5, 6]);
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax; v += yStep) yTicks.push(v);

  const xScale = (ov: number) => padLeft + (Math.min(ov, xAxisMax) / xAxisMax) * plotW;
  const yScale = (rr: number) => padTop + plotH - (Math.min(rr, yMax) / yMax) * plotH;

  const buildRrPath = (innings: InningsTrajectory) =>
    innings.overSummaries
      .map((o, idx) => `${idx === 0 ? 'M' : 'L'}${xScale(o.overNumber).toFixed(1)},${yScale(o.runRate).toFixed(1)}`)
      .join(' ');

  const handlePointerMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    onHoverOver(Number((relX * xAxisMax).toFixed(1)));
  };

  return (
    <div className="w-full overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label="Run rate progression chart by over"
      >
        {yTicks.map((tick) => (
          <g key={`ry-${tick}`}>
            <line
              x1={padLeft}
              y1={yScale(tick)}
              x2={width - padRight}
              y2={yScale(tick)}
              stroke="var(--kb-chart-grid)"
            />
            <text
              x={padLeft - 8}
              y={yScale(tick) + 4}
              textAnchor="end"
              fontSize="11"
              fill="var(--kb-chart-axis)"
              className="font-mono tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}

        {xTicks.map((tick) => (
          <g key={`rx-${tick}`}>
            <line
              x1={xScale(tick)}
              y1={padTop}
              x2={xScale(tick)}
              y2={padTop + plotH}
              stroke="var(--kb-chart-grid)"
            />
            <text
              x={xScale(tick)}
              y={padTop + plotH + 18}
              textAnchor="middle"
              fontSize="11"
              fill="var(--kb-chart-axis)"
              className="font-mono tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}

        {showInn1 && trajectory.innings1.overSummaries.length > 0 && (
          <path
            d={buildRrPath(trajectory.innings1)}
            fill="none"
            stroke="var(--kb-chart-team1)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {showInn2 && trajectory.innings2 && trajectory.innings2.overSummaries.length > 0 && (
          <path
            d={buildRrPath(trajectory.innings2)}
            fill="none"
            stroke="var(--kb-chart-team2)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {hoverOver !== null && (
          <line
            x1={xScale(hoverOver)}
            y1={padTop}
            x2={xScale(hoverOver)}
            y2={padTop + plotH}
            stroke="var(--kb-ink-muted)"
            strokeDasharray="3 3"
          />
        )}

        <rect
          x={padLeft}
          y={padTop}
          width={plotW}
          height={plotH}
          fill="transparent"
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerMove}
          onPointerLeave={() => onHoverOver(null)}
        />

        <text x={padLeft - 8} y={padTop - 8} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          RR
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fontSize="10" fill="var(--kb-chart-axis)">
          Overs
        </text>
      </svg>
    </div>
  );
}

interface MiniWormCardProps {
  readonly match: MatchSnapshot;
  readonly balls: readonly DeliveryRecord[];
  readonly onExpand: () => void;
}

/** Compact desktop sidebar trajectory preview linking directly to the full Trajectory tab. */
export function MiniWormCard({ match, balls, onExpand }: MiniWormCardProps) {
  const trajectory = useMemo(() => buildMatchTrajectories(match, balls), [match, balls]);
  const hasAny = trajectory.innings1.deliveryCount > 0;
  const maxRuns = Math.max(
    trajectory.innings1.totalRuns,
    trajectory.innings2?.totalRuns ?? 0,
    20,
  );
  const maxOv = Math.max(match.formatOvers, 1);

  const toPoints = (inn: InningsTrajectory) =>
    inn.points
      .map(
        (p) =>
          `${((p.oversFloat / maxOv) * 260).toFixed(1)},${(88 - (p.runs / (maxRuns * 1.1)) * 78).toFixed(1)}`,
      )
      .join(' ');

  return (
    <section
      aria-label="Trajectory preview"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-bold text-[var(--kb-ink)]">Worm Graph</h3>
        <button
          type="button"
          onClick={onExpand}
          className="text-xs font-semibold text-[var(--kb-accent-ink)] hover:underline whitespace-nowrap"
        >
          Full chart
        </button>
      </div>

      {!hasAny ? (
        <p className="mt-3 py-5 text-center text-xs text-[var(--kb-ink-muted)]">
          No deliveries yet.
        </p>
      ) : (
        <>
          <svg viewBox="0 0 260 96" className="mt-3 h-24 w-full" aria-hidden="true">
            <line x1="0" y1="88" x2="260" y2="88" stroke="var(--kb-chart-grid)" />
            <line x1="0" y1="48" x2="260" y2="48" stroke="var(--kb-chart-grid)" />
            <line x1="0" y1="10" x2="260" y2="10" stroke="var(--kb-chart-grid)" />
            <polyline
              points={toPoints(trajectory.innings1)}
              fill="none"
              stroke="var(--kb-chart-team1)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {trajectory.innings2 && trajectory.innings2.points.length > 1 && (
              <polyline
                points={toPoints(trajectory.innings2)}
                fill="none"
                stroke="var(--kb-chart-team2)"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {trajectory.innings1.wicketPoints.map((pt) => (
              <circle
                key={`mw1-${pt.seq}`}
                cx={(pt.oversFloat / maxOv) * 260}
                cy={88 - (pt.runs / (maxRuns * 1.1)) * 78}
                r="3.2"
                fill="var(--kb-chart-wicket)"
              />
            ))}
            {trajectory.innings2?.wicketPoints.map((pt) => (
              <circle
                key={`mw2-${pt.seq}`}
                cx={(pt.oversFloat / maxOv) * 260}
                cy={88 - (pt.runs / (maxRuns * 1.1)) * 78}
                r="3.2"
                fill="var(--kb-chart-wicket)"
              />
            ))}
          </svg>
          <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--kb-ink-muted)] tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--kb-chart-team1)' }}
              />
              {getShortTeamName(trajectory.innings1.teamName)} {trajectory.innings1.totalRuns}/{trajectory.innings1.totalWickets}
            </span>
            {trajectory.innings2 && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--kb-chart-team2)' }}
                />
                {getShortTeamName(trajectory.innings2.teamName)} {trajectory.innings2.totalRuns}/{trajectory.innings2.totalWickets}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
