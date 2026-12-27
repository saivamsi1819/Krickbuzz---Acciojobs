/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type {
  AiUsageStatusResponse,
  RealtimeStatusResponse,
  WsReplayCompletePayload,
} from '../../shared/contracts.ts';
import type { ConnectionState } from '../hooks/useMatchStream.ts';
import { fetchAdminAiUsage } from '../services/api.ts';

interface DevDiagnosticsPanelProps {
  readonly connectionState: ConnectionState;
  readonly realtimeStatus: RealtimeStatusResponse | null;
  readonly matchId: string | null;
  readonly lastSeq: number;
  readonly receivedInConnection: number;
  readonly replayCompleted: boolean;
  readonly lastReplayInfo: WsReplayCompletePayload | null;
  readonly gapDetectedCount: number;
  readonly isLiveMode: boolean;
  readonly resettingDemo: boolean;
  readonly isAdmin?: boolean;
  readonly authToken?: string | null;
  readonly onDisconnect: () => void;
  readonly onReconnect: () => void;
  readonly onStartNewDemoMatch: () => Promise<void>;
}

/**
 * Strictly development-only diagnostics panel.
 * Collapsed by default so it stays separate from the regular fan experience.
 * Must only be mounted behind `import.meta.env.DEV` so production bundles exclude it.
 */
export function DevDiagnosticsPanel({
  connectionState,
  realtimeStatus,
  matchId,
  lastSeq,
  receivedInConnection,
  replayCompleted,
  lastReplayInfo,
  gapDetectedCount,
  isLiveMode,
  resettingDemo,
  isAdmin = false,
  authToken = null,
  onDisconnect,
  onReconnect,
  onStartNewDemoMatch,
}: DevDiagnosticsPanelProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageStatusResponse | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || !isAdmin || !authToken) {
      setAiUsage(null);
      return;
    }

    const controller = new AbortController();
    const load = () => {
      void fetchAdminAiUsage(authToken, matchId, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) {
            setAiUsage(data);
          }
        })
        .catch(() => {
          // Keep panel non-intrusive on transient errors.
        });
    };
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [authToken, isAdmin, matchId]);

  if (!import.meta.env.DEV) {
    return null;
  }

  const handleConfirmReset = async () => {
    setConfirmReset(false);
    await onStartNewDemoMatch();
  };

  return (
    <details className="rounded-2xl border border-dashed border-[var(--kb-border-strong)] bg-[var(--kb-surface)]/80 overflow-hidden">
      <summary className="cursor-pointer select-none px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[var(--kb-ink-muted)] hover:text-[var(--kb-ink)] sm:px-5">
        Development Diagnostics (Hidden in Production)
      </summary>
      <aside
        aria-label="Development WebSocket diagnostics"
        className="border-t border-[var(--kb-border)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kb-border)] pb-3">
          <p className="text-xs text-[var(--kb-ink-muted)]">
            Verify replay, Redis coordination, admin AI budget status, and demo replacement.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {isLiveMode && (
              <>
                <button
                  type="button"
                  onClick={onDisconnect}
                  disabled={connectionState === 'disconnected'}
                  className="rounded-lg border border-[var(--kb-danger)]/40 bg-[var(--kb-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--kb-danger)] hover:bg-[var(--kb-danger-soft)] disabled:opacity-45 whitespace-nowrap"
                >
                  Disconnect WebSocket
                </button>
                <button
                  type="button"
                  onClick={onReconnect}
                  className="rounded-lg bg-[var(--kb-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--kb-accent-hover)] whitespace-nowrap"
                >
                  Reconnect &amp; Recover
                </button>
              </>
            )}

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                disabled={resettingDemo}
                className="rounded-lg border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--kb-ink)] hover:bg-[var(--kb-surface-muted)] disabled:opacity-45 whitespace-nowrap"
              >
                {resettingDemo ? 'Starting…' : 'Start New Demo Match'}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[var(--kb-danger)]">
                  Delete current demo match?
                </span>
                <button
                  type="button"
                  onClick={() => void handleConfirmReset()}
                  className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded-lg border border-[var(--kb-border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--kb-ink-secondary)] hover:bg-[var(--kb-surface-muted)] whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-4 lg:grid-cols-8">
          <div>
            <dt className="text-[var(--kb-ink-muted)]">WS State</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)]">{connectionState}</dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Redis</dt>
            <dd
              className={`mt-0.5 font-mono font-semibold ${
                realtimeStatus?.crossInstanceReady
                  ? 'text-[var(--kb-accent-ink)]'
                  : 'text-[var(--kb-warning)]'
              }`}
            >
              {realtimeStatus?.status ?? 'unknown'}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Multi-Inst</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)]">
              {realtimeStatus?.crossInstanceReady ? 'ready' : 'degraded'}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Match ID</dt>
            <dd className="mt-0.5 truncate font-mono font-semibold text-[var(--kb-ink)]">
              {matchId ?? '—'}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Last Seq</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
              {lastSeq}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Recv (Conn)</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
              {receivedInConnection}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Replay</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)]">
              {replayCompleted
                ? lastReplayInfo
                  ? `Done (${lastReplayInfo.replayedCount}+${lastReplayInfo.bufferedFlushedCount})`
                  : 'Done'
                : 'Pending'}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--kb-ink-muted)]">Gaps</dt>
            <dd className="mt-0.5 font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
              {gapDetectedCount}
            </dd>
          </div>
        </dl>

        {aiUsage && (
          <div className="mt-3 border-t border-[var(--kb-border)] pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kb-ink-secondary)]">
                Admin AI Budget &amp; Usage ({aiUsage.usageDate})
              </p>
              <p className="text-[10px] text-[var(--kb-ink-muted)]">{aiUsage.disclaimer}</p>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4 lg:grid-cols-6">
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Today Total</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.today.totalRequests}/{aiUsage.budgets.dailyTotal}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Commentary</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.today.commentary.total}/{aiUsage.budgets.dailyCommentary}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Match Q&amp;A</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.today.qa.total}/{aiUsage.budgets.dailyQa}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Model FB (OK/Try)</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.today.fallbackSucceeded}/{aiUsage.today.fallbackAttempts}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Failed Attempts</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.today.failedAttempts}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--kb-ink-muted)]">Non-AI Fallbacks</dt>
                <dd className="font-mono font-semibold text-[var(--kb-ink)] tabular-nums">
                  {aiUsage.fallbacksToday.total}
                </dd>
              </div>
            </dl>
            <div className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-[var(--kb-ink-secondary)] sm:grid-cols-2">
              <p className="truncate font-mono">
                Comm: {aiUsage.commentaryModel}
                {aiUsage.commentaryFallbackModels.length > 0
                  ? ` → ${aiUsage.commentaryFallbackModels.join(', ')}`
                  : ' (no fallback)'}
              </p>
              <p className="truncate font-mono">
                Q&amp;A: {aiUsage.qaModel}
                {aiUsage.qaFallbackModels.length > 0
                  ? ` → ${aiUsage.qaFallbackModels.join(', ')}`
                  : ' (no fallback)'}
              </p>
            </div>
            {aiUsage.modelAvailability && aiUsage.modelAvailability.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--kb-ink-muted)]">
                {aiUsage.modelAvailability.map((entry) => (
                  <span
                    key={`${entry.feature}:${entry.model}`}
                    className={
                      entry.available ? 'text-[var(--kb-accent-ink)]' : 'text-[var(--kb-danger)]'
                    }
                  >
                    [{entry.feature}] {entry.model}:{' '}
                    {entry.available
                      ? 'available'
                      : `cooldown (${entry.lastErrorCategory ?? 'error'}, ${entry.cooldownSource})`}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>
    </details>
  );
}
