/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  ArrowRight,
  BarChart3,
  ListChecks,
  MessageCircle,
  MessageSquareText,
  Radio,
  Target,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/AppShell.tsx';
import type { PrimaryRoute } from '../components/AppShell.tsx';
import { AuthBar } from '../components/AuthBar.tsx';
import { BallFeed } from '../components/BallFeed.tsx';
import type { BallCommentaryDisplay } from '../components/BallFeed.tsx';
import { ChatPanel } from '../components/ChatPanel.tsx';
import { ConnectionBanner } from '../components/ConnectionBanner.tsx';
import { DevDiagnosticsPanel } from '../components/DevDiagnosticsPanel.tsx';
import { LeaderboardPanel } from '../components/LeaderboardPanel.tsx';
import { MatchHeader } from '../components/MatchHeader.tsx';
import { MatchQaPanel } from '../components/MatchQaPanel.tsx';
import { MatchSelector } from '../components/MatchSelector.tsx';
import { PredictionsPanel } from '../components/PredictionsPanel.tsx';
import { ScorecardPanel } from '../components/ScorecardPanel.tsx';
import { MiniWormCard, ScoreTrajectoryPanel } from '../components/ScoreTrajectoryPanel.tsx';
import { useAuth } from '../hooks/useAuth.ts';
import { useMatchStream } from '../hooks/useMatchStream.ts';
import { useTheme } from '../hooks/useTheme.ts';
import { fetchMatchCommentary } from '../services/api.ts';

type MatchCentreTab =
  | 'commentary'
  | 'scorecard'
  | 'trajectory'
  | 'predictions'
  | 'qa'
  | 'chat';

const MATCH_TABS: readonly {
  readonly id: MatchCentreTab;
  readonly label: string;
  readonly icon: typeof Radio;
}[] = [
  { id: 'commentary', label: 'Commentary', icon: Radio },
  { id: 'scorecard', label: 'Scorecard', icon: ListChecks },
  { id: 'trajectory', label: 'Trajectory', icon: BarChart3 },
  { id: 'predictions', label: 'Predictions', icon: Target },
  { id: 'qa', label: 'Match Q&A', icon: MessageSquareText },
  { id: 'chat', label: 'Fan Chat', icon: MessageCircle },
];

export function MatchCentrePage() {
  const { preference: themePreference, theme, setPreference: setThemePreference, toggleTheme } =
    useTheme();

  const [activeRoute, setActiveRoute] = useState<PrimaryRoute>('live');
  const [activeTab, setActiveTab] = useState<MatchCentreTab>('commentary');

  const {
    user,
    token,
    submitting: authSubmitting,
    authError,
    clearAuthError,
    signIn,
    signUp,
    signOut,
  } = useAuth();

  const {
    matches,
    selectedMatchId,
    match,
    balls,
    loading,
    error,
    connectionState,
    realtimeStatus,
    lastSeq,
    receivedInConnection,
    replayCompleted,
    lastReplayInfo,
    gapDetectedCount,
    isLiveMode,
    resettingDemo,
    liveChatMessages,
    liveCommentaryBySeq,
    settlementVersion,
    selectMatch,
    refreshMatches,
    manualDisconnect,
    manualReconnectAndRecover,
    startNewDemoMatch,
  } = useMatchStream();

  const [persistedCommentaryBySeq, setPersistedCommentaryBySeq] = useState<
    Record<number, BallCommentaryDisplay>
  >({});

  useEffect(() => {
    const matchId = match?.id;
    if (!matchId) {
      setPersistedCommentaryBySeq({});
      return;
    }

    const controller = new AbortController();
    setPersistedCommentaryBySeq({});
    void fetchMatchCommentary(matchId, 0, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const map: Record<number, BallCommentaryDisplay> = {};
        for (const item of res.commentary) {
          map[item.seq] = {
            commentary: item.commentary,
            source: item.source,
          };
        }
        setPersistedCommentaryBySeq(map);
      })
      .catch(() => {
        // Non-blocking: delivery summaries remain visible if commentary load fails.
      });

    return () => controller.abort();
  }, [match?.id]);

  const commentaryBySeq = useMemo<Record<number, BallCommentaryDisplay>>(
    () => ({
      ...persistedCommentaryBySeq,
      ...liveCommentaryBySeq,
    }),
    [persistedCommentaryBySeq, liveCommentaryBySeq],
  );

  const isMatchLive = Boolean(match && (match.status === 'live' || match.status === 'innings_break'));
  const isCompletedMatch = match?.status === 'completed';

  const openLiveTab = (tab: MatchCentreTab) => {
    setActiveTab(tab);
    setActiveRoute('live');
  };

  const handleSelectMatchFromList = (matchId: string) => {
    selectMatch(matchId);
    setActiveRoute('live');
  };

  return (
    <AppShell
      activeRoute={activeRoute}
      onSelectRoute={setActiveRoute}
      theme={theme}
      onToggleTheme={toggleTheme}
      user={user}
      isMatchLive={isMatchLive}
    >
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-4 sm:px-6 sm:py-6">
        {/* Global non-blocking stream error banner */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--kb-danger)]/25 bg-[var(--kb-danger-soft)] px-4 py-3 text-sm text-[var(--kb-danger)]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                if (isLiveMode && selectedMatchId) {
                  manualReconnectAndRecover();
                } else {
                  void refreshMatches();
                }
              }}
              className="font-semibold underline underline-offset-2 whitespace-nowrap"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loading && !match && matches.length === 0 ? (
          <div className="space-y-4">
            <div className="h-52 w-full animate-pulse rounded-2xl bg-[var(--kb-surface)] border border-[var(--kb-border)]" />
            <div className="h-12 w-full animate-pulse rounded-2xl bg-[var(--kb-surface)] border border-[var(--kb-border)]" />
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="h-80 animate-pulse rounded-2xl bg-[var(--kb-surface)] border border-[var(--kb-border)] lg:col-span-8" />
              <div className="h-80 animate-pulse rounded-2xl bg-[var(--kb-surface)] border border-[var(--kb-border)] lg:col-span-4" />
            </div>
          </div>
        ) : !match && matches.length === 0 ? (
          <div className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-10 text-center">
            <h1 className="font-display text-xl font-bold text-[var(--kb-ink)]">
              {error ? 'Unable to Load Matches' : 'No Matches Available'}
            </h1>
            <p className="mt-2 text-sm text-[var(--kb-ink-muted)]">
              {error ?? 'No matches have been initialized on the server yet.'}
            </p>
            <button
              type="button"
              onClick={() => void refreshMatches()}
              className="mt-5 min-h-[44px] rounded-xl bg-[var(--kb-accent)] px-6 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)]"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* HOME VIEW */}
            {activeRoute === 'home' && (
              <div className="space-y-6">
                <section className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--kb-ink)] sm:text-3xl">
                      Match Overview
                    </h1>
                    <p className="mt-1 text-sm text-[var(--kb-ink-muted)]">
                      Follow live cricket scores, ball-by-ball commentary, worm trajectory, and fan predictions.
                    </p>
                  </div>
                  {match && (
                    <button
                      type="button"
                      onClick={() => setActiveRoute('live')}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--kb-accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)]"
                    >
                      <span>Open Match Centre</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </section>

                {match && <MatchHeader match={match} balls={balls} />}

                <section className="space-y-3">
                  <h2 className="font-display text-base font-bold text-[var(--kb-ink)]">
                    Available Matches
                  </h2>
                  <MatchSelector
                    matches={matches}
                    selectedMatchId={selectedMatchId}
                    onSelectMatch={handleSelectMatchFromList}
                    variant="grid"
                  />
                </section>

                {match && (
                  <div className="grid gap-5 lg:grid-cols-12">
                    <div className="lg:col-span-7">
                      <ScoreTrajectoryPanel match={match} balls={balls} loading={loading} />
                    </div>
                    <div className="space-y-4 lg:col-span-5">
                      <div className="grid grid-cols-2 gap-3">
                        {(
                          [
                            { id: 'scorecard', label: 'Scorecard', desc: 'Batting & bowling' },
                            { id: 'commentary', label: 'Commentary', desc: 'Ball-by-ball feed' },
                            { id: 'predictions', label: 'Predictions', desc: 'Over run picks' },
                            { id: 'qa', label: 'Match Q&A', desc: 'Grounded answers' },
                          ] as const
                        ).map((card) => (
                          <button
                            key={card.id}
                            type="button"
                            onClick={() => openLiveTab(card.id)}
                            className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-4 text-left transition-all hover:border-[var(--kb-accent)]"
                          >
                            <p className="font-display text-sm font-bold text-[var(--kb-ink)]">
                              {card.label}
                            </p>
                            <p className="mt-0.5 text-xs text-[var(--kb-ink-muted)]">{card.desc}</p>
                          </button>
                        ))}
                      </div>
                      <LeaderboardPanel
                        matchId={match.id}
                        currentUserId={user?.id ?? null}
                        settlementVersion={settlementVersion}
                        maxRows={5}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* LIVE MATCH CENTRE VIEW */}
            {activeRoute === 'live' && match && (
              <div className="space-y-4">
                {matches.length > 1 && (
                  <MatchSelector
                    matches={matches}
                    selectedMatchId={selectedMatchId}
                    onSelectMatch={selectMatch}
                  />
                )}

                <MatchHeader match={match} balls={balls} />

                <ConnectionBanner
                  state={connectionState}
                  isLiveMode={isLiveMode}
                  isCompletedMatch={Boolean(isCompletedMatch)}
                  realtimeStatus={realtimeStatus}
                />

                {/* Compact horizontally scrollable match-centre tabs */}
                <div
                  role="tablist"
                  aria-label="Match centre sections"
                  className="flex gap-1.5 overflow-x-auto no-scrollbar rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] p-1.5"
                >
                  {MATCH_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(tab.id)}
                        className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors whitespace-nowrap sm:text-sm ${
                          active
                            ? 'bg-[var(--kb-accent)] text-white shadow-xs'
                            : 'text-[var(--kb-ink-muted)] hover:bg-[var(--kb-surface-muted)] hover:text-[var(--kb-ink)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Responsive content grid: full 12 cols for Trajectory, 8+4 split for others on desktop */}
                <div
                  className={
                    activeTab === 'trajectory'
                      ? 'space-y-5'
                      : 'grid gap-5 lg:grid-cols-12 lg:items-start'
                  }
                >
                  <div className={activeTab === 'trajectory' ? 'w-full' : 'lg:col-span-8'}>
                    {activeTab === 'commentary' && (
                      <BallFeed
                        balls={balls}
                        loading={loading}
                        isLiveMode={isLiveMode}
                        commentaryBySeq={commentaryBySeq}
                      />
                    )}
                    {activeTab === 'scorecard' && (
                      <ScorecardPanel match={match} balls={balls} loading={loading} />
                    )}
                    {activeTab === 'trajectory' && (
                      <ScoreTrajectoryPanel match={match} balls={balls} loading={loading} />
                    )}
                    {activeTab === 'predictions' && (
                      <PredictionsPanel
                        match={match}
                        balls={balls}
                        user={user}
                        token={token}
                        settlementVersion={settlementVersion}
                        onUnauthorized={signOut}
                        onOpenProfile={() => setActiveRoute('profile')}
                      />
                    )}
                    {activeTab === 'qa' && (
                      <MatchQaPanel
                        matchId={match.id}
                        user={user}
                        token={token}
                        onUnauthorized={signOut}
                        onOpenProfile={() => setActiveRoute('profile')}
                      />
                    )}
                    {activeTab === 'chat' && (
                      <ChatPanel
                        matchId={match.id}
                        liveMessages={liveChatMessages}
                        user={user}
                        token={token}
                        onUnauthorized={signOut}
                        onOpenProfile={() => setActiveRoute('profile')}
                      />
                    )}
                  </div>

                  {activeTab !== 'trajectory' && (
                    <aside className="hidden lg:block lg:col-span-4 space-y-5">
                      <MiniWormCard
                        match={match}
                        balls={balls}
                        onExpand={() => setActiveTab('trajectory')}
                      />
                      {activeTab !== 'predictions' && (
                        <LeaderboardPanel
                          matchId={match.id}
                          currentUserId={user?.id ?? null}
                          settlementVersion={settlementVersion}
                          maxRows={5}
                        />
                      )}
                    </aside>
                  )}
                </div>
              </div>
            )}

            {/* LEADERBOARD VIEW */}
            {activeRoute === 'leaderboard' && match && (
              <div className="space-y-5">
                <section>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--kb-ink)] sm:text-3xl">
                    Prediction Leaderboard
                  </h1>
                  <p className="mt-1 text-sm text-[var(--kb-ink-muted)]">
                    Live standings ranked from settled over predictions for {match.title}.
                  </p>
                </section>

                {matches.length > 1 && (
                  <MatchSelector
                    matches={matches}
                    selectedMatchId={selectedMatchId}
                    onSelectMatch={selectMatch}
                  />
                )}

                <LeaderboardPanel
                  matchId={match.id}
                  currentUserId={user?.id ?? null}
                  settlementVersion={settlementVersion}
                />
              </div>
            )}

            {/* PROFILE VIEW */}
            {activeRoute === 'profile' && (
              <div className="mx-auto max-w-2xl space-y-5">
                <section>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--kb-ink)] sm:text-3xl">
                    Account &amp; Preferences
                  </h1>
                  <p className="mt-1 text-sm text-[var(--kb-ink-muted)]">
                    Manage your fan account and display theme. Switching views never interrupts live updates.
                  </p>
                </section>

                <AuthBar
                  user={user}
                  submitting={authSubmitting}
                  authError={authError}
                  onClearError={clearAuthError}
                  onSignIn={signIn}
                  onSignUp={signUp}
                  onSignOut={signOut}
                  themePreference={themePreference}
                  onChangeTheme={setThemePreference}
                  expandedByDefault
                />
              </div>
            )}
          </>
        )}

        {/* Strictly dev-only diagnostics, collapsed by default and excluded from prod builds */}
        {import.meta.env.DEV && (
          <DevDiagnosticsPanel
            connectionState={connectionState}
            realtimeStatus={realtimeStatus}
            matchId={selectedMatchId}
            lastSeq={lastSeq}
            receivedInConnection={receivedInConnection}
            replayCompleted={replayCompleted}
            lastReplayInfo={lastReplayInfo}
            gapDetectedCount={gapDetectedCount}
            isLiveMode={isLiveMode}
            resettingDemo={resettingDemo}
            isAdmin={user?.role === 'admin'}
            authToken={token}
            onDisconnect={manualDisconnect}
            onReconnect={manualReconnectAndRecover}
            onStartNewDemoMatch={startNewDemoMatch}
          />
        )}
      </div>
    </AppShell>
  );
}
