/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PREDICTION_BUCKETS, PREDICTION_WIN_POINTS } from '../../shared/constants.ts';
import type {
  DeliveryRecord,
  MatchSnapshot,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from '../../shared/contracts.ts';
import { ApiClientError, fetchMyPredictions, submitPrediction } from '../services/api.ts';

interface PredictionsPanelProps {
  readonly match: MatchSnapshot;
  readonly balls: readonly DeliveryRecord[];
  readonly user: PublicUser | null;
  readonly token: string | null;
  readonly settlementVersion: number;
  readonly onUnauthorized: () => void;
  readonly onOpenProfile?: () => void;
}

const BUCKET_LABELS: Record<PredictionBucket, string> = {
  '0-5': '0–5 runs',
  '6-10': '6–10 runs',
  '11+': '11+ runs',
};

const STATUS_STYLES = {
  pending: 'text-[var(--kb-warning)] bg-[var(--kb-warning-soft)] border-[var(--kb-warning)]/30',
  won: 'text-[var(--kb-accent-ink)] bg-[var(--kb-accent-soft)] border-[var(--kb-accent)]/30',
  lost: 'text-[var(--kb-danger)] bg-[var(--kb-danger-soft)] border-[var(--kb-danger)]/30',
  void: 'text-[var(--kb-ink-muted)] bg-[var(--kb-surface-muted)] border-[var(--kb-border-strong)]',
} as const;

export function PredictionsPanel({
  match,
  balls,
  user,
  token,
  settlementVersion,
  onUnauthorized,
  onOpenProfile,
}: PredictionsPanelProps) {
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');

  // Compute the next open over in the current innings using the exact server rule.
  const openOvers = useMemo(() => {
    if (match.status === 'completed') {
      return [] as Array<{ innings: 1 | 2; overNumber: number }>;
    }
    const items: Array<{ innings: 1 | 2; overNumber: number }> = [];
    const activeInnings: 1 | 2 = match.currentInnings === 2 ? 2 : 1;

    if (match.status !== 'innings_break') {
      const startedOverIndices = new Set<number>();
      for (const ball of balls) {
        if (ball.matchId === match.id && ball.innings === activeInnings) {
          startedOverIndices.add(ball.overNumber);
        }
      }

      for (let overNum = 1; overNum <= match.formatOvers; overNum += 1) {
        const overIndex = overNum - 1;
        if (match.legalBalls > overIndex * 6) continue;
        if (startedOverIndices.has(overIndex)) continue;
        items.push({ innings: activeInnings, overNumber: overNum });
      }
    }

    if (activeInnings === 1) {
      for (let overNum = 1; overNum <= match.formatOvers; overNum += 1) {
        items.push({ innings: 2, overNumber: overNum });
      }
    }
    return items;
  }, [balls, match.currentInnings, match.formatOvers, match.id, match.legalBalls, match.status]);

  const [selectedKey, setSelectedKey] = useState<string>('');

  const predictedKeys = useMemo(
    () => new Set(predictions.map((item) => `${item.innings}:${item.overNumber}`)),
    [predictions],
  );

  useEffect(() => {
    if (openOvers.length === 0) {
      setSelectedKey('');
      return;
    }
    const stillValid = openOvers.some(
      (item) => `${item.innings}:${item.overNumber}` === selectedKey,
    );
    if (!stillValid) {
      const firstUnpredicted = openOvers.find(
        (item) => !predictedKeys.has(`${item.innings}:${item.overNumber}`),
      );
      const fallback = firstUnpredicted ?? openOvers[0]!;
      setSelectedKey(`${fallback.innings}:${fallback.overNumber}`);
    }
  }, [openOvers, predictedKeys, selectedKey]);

  const loadPredictions = useCallback(
    async (signal?: AbortSignal) => {
      if (!user || !token) {
        setPredictions([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetchMyPredictions(match.id, token, signal);
        if (!signal?.aborted) {
          setPredictions(res.predictions);
        }
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiClientError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load predictions.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [match.id, onUnauthorized, token, user],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPredictions(controller.signal);
    return () => controller.abort();
  }, [loadPredictions, settlementVersion]);

  const handleSubmit = async () => {
    if (!token || !selectedKey) return;
    const [rawInnings, rawOver] = selectedKey.split(':');
    const innings: 1 | 2 = rawInnings === '2' ? 2 : 1;
    const overNumber = Number.parseInt(rawOver ?? '', 10);
    if (!Number.isInteger(overNumber) || overNumber < 1) return;

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await submitPrediction(match.id, token, {
        innings,
        overNumber,
        bucket: selectedBucket,
      });
      setPredictions((prev) =>
        [...prev, res.prediction].sort(
          (a, b) => a.innings - b.innings || a.overNumber - b.overNumber,
        ),
      );
      setNotice(`Locked in ${selectedBucket} for Innings ${innings}, Over ${overNumber}.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to submit prediction.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAlreadyPredicted = selectedKey ? predictedKeys.has(selectedKey) : false;

  return (
    <section
      aria-label="Match predictions"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-4 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
          Predictions
        </h2>
        <span className="text-xs font-semibold text-[var(--kb-accent-ink)] tabular-nums whitespace-nowrap">
          +{PREDICTION_WIN_POINTS} pts / win
        </span>
      </div>

      <div className="space-y-5 p-4 sm:p-6">
        {!user ? (
          <div className="rounded-xl bg-[var(--kb-surface-muted)] p-4 text-sm text-[var(--kb-ink-secondary)] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p>Sign in to predict total runs for upcoming overs before the first ball is bowled.</p>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="min-h-[40px] shrink-0 rounded-xl bg-[var(--kb-accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)]"
              >
                Sign In
              </button>
            )}
          </div>
        ) : match.status === 'completed' ? (
          <div className="rounded-xl bg-[var(--kb-surface-muted)] px-4 py-3.5 text-sm text-[var(--kb-ink-secondary)]">
            This match is complete. New predictions are closed.
          </div>
        ) : openOvers.length === 0 ? (
          <div className="rounded-xl bg-[var(--kb-surface-muted)] px-4 py-3.5 text-sm text-[var(--kb-ink-secondary)]">
            No upcoming overs remain open for prediction in this match.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="block flex-1 text-xs font-semibold text-[var(--kb-ink-secondary)]">
                Upcoming Over
                <select
                  value={selectedKey}
                  onChange={(e) => {
                    setSelectedKey(e.target.value);
                    setError(null);
                    setNotice(null);
                  }}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3 text-sm font-medium text-[var(--kb-ink)] tabular-nums focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20"
                >
                  {openOvers.map((item) => {
                    const key = `${item.innings}:${item.overNumber}`;
                    const done = predictedKeys.has(key);
                    return (
                      <option key={key} value={key}>
                        Innings {item.innings} · Over {item.overNumber}
                        {done ? ' (Submitted)' : ''}
                      </option>
                    );
                  })}
                </select>
              </label>

              <button
                type="button"
                disabled={submitting || selectedAlreadyPredicted || !selectedKey}
                onClick={() => void handleSubmit()}
                className="min-h-[44px] rounded-xl bg-[var(--kb-accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
              >
                {submitting
                  ? 'Saving…'
                  : selectedAlreadyPredicted
                    ? 'Already Predicted'
                    : 'Lock Prediction'}
              </button>
            </div>

            <fieldset>
              <legend className="text-xs font-semibold text-[var(--kb-ink-secondary)]">
                Total Runs in Over (including extras)
              </legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {PREDICTION_BUCKETS.map((bucket) => {
                  const active = selectedBucket === bucket;
                  return (
                    <button
                      key={bucket}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedBucket(bucket)}
                      className={`min-h-[46px] rounded-xl border px-3 text-center text-sm font-semibold tabular-nums transition-colors ${
                        active
                          ? 'border-[var(--kb-accent)] bg-[var(--kb-accent)] text-white'
                          : 'border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)]/60 text-[var(--kb-ink)] hover:border-[var(--kb-accent)]/50'
                      }`}
                    >
                      {BUCKET_LABELS[bucket]}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-[var(--kb-danger)]/25 bg-[var(--kb-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--kb-danger)]"
              >
                {error}
              </p>
            )}
            {notice && (
              <p className="rounded-xl border border-[var(--kb-accent)]/25 bg-[var(--kb-accent-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--kb-accent-ink)]">
                {notice}
              </p>
            )}
          </div>
        )}

        {user && (
          <div className="border-t border-[var(--kb-border)] pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)]">
              Your Predictions ({predictions.length})
            </h3>

            {loading && predictions.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--kb-ink-muted)]">Loading your predictions…</p>
            ) : predictions.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--kb-ink-muted)]">
                You have not placed any predictions for this match yet.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[var(--kb-border)]">
                {predictions.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--kb-ink)] tabular-nums">
                        Inn {item.innings} · Over {item.overNumber}
                      </span>
                      <span className="ml-2 text-[var(--kb-ink-secondary)] tabular-nums">
                        Pick: {item.bucket}
                      </span>
                      {item.actualRuns !== null && item.actualBucket && (
                        <span className="ml-2 text-xs text-[var(--kb-ink-muted)] tabular-nums">
                          Actual: {item.actualRuns} ({item.actualBucket})
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_STYLES[item.status]}`}
                      >
                        {item.status}
                      </span>
                      <span className="w-14 text-right font-mono text-xs font-semibold text-[var(--kb-ink)] tabular-nums">
                        {item.status === 'won' ? `+${item.pointsAwarded} pts` : '0 pts'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
