/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  CommentarySource,
  DeliveryRecord,
  MatchSnapshot,
  RealtimeStatusResponse,
  WsReplayCompletePayload,
  WsServerEvent,
} from '../../shared/contracts.ts';
import {
  fetchMatchBalls,
  fetchMatches,
  fetchRealtimeStatus,
  getWebSocketUrl,
  requestNewDemoMatch,
} from '../services/api.ts';
import { mergeBallIntoFeed, pickDefaultMatch } from '../services/matchClient.ts';

export type ConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'recovering'
  | 'disconnected';

export interface LiveCommentaryEntry {
  readonly commentary: string;
  readonly source: CommentarySource;
}

export interface UseMatchStreamResult {
  readonly matches: readonly MatchSnapshot[];
  readonly selectedMatchId: string | null;
  readonly match: MatchSnapshot | null;
  readonly balls: readonly DeliveryRecord[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly connectionState: ConnectionState;
  readonly realtimeStatus: RealtimeStatusResponse | null;
  readonly lastSeq: number;
  readonly receivedInConnection: number;
  readonly replayCompleted: boolean;
  readonly lastReplayInfo: WsReplayCompletePayload | null;
  readonly gapDetectedCount: number;
  readonly isLiveMode: boolean;
  readonly resettingDemo: boolean;
  readonly liveChatMessages: readonly ChatMessage[];
  readonly liveCommentaryBySeq: Readonly<Record<number, LiveCommentaryEntry>>;
  readonly settlementVersion: number;
  readonly selectMatch: (matchId: string) => void;
  readonly refreshMatches: () => Promise<void>;
  readonly manualDisconnect: () => void;
  readonly manualReconnectAndRecover: () => void;
  readonly startNewDemoMatch: () => Promise<void>;
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 8000;

export function useMatchStream(): UseMatchStreamResult {
  const [matches, setMatches] = useState<MatchSnapshot[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchSnapshot | null>(null);
  const [balls, setBalls] = useState<DeliveryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatusResponse | null>(null);
  const [lastSeq, setLastSeq] = useState(0);
  const [receivedInConnection, setReceivedInConnection] = useState(0);
  const [replayCompleted, setReplayCompleted] = useState(false);
  const [lastReplayInfo, setLastReplayInfo] = useState<WsReplayCompletePayload | null>(null);
  const [gapDetectedCount, setGapDetectedCount] = useState(0);
  const [isLiveMode, setIsLiveMode] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [liveChatMessages, setLiveChatMessages] = useState<ChatMessage[]>([]);
  const [liveCommentaryBySeq, setLiveCommentaryBySeq] = useState<Record<number, LiveCommentaryEntry>>({});
  const [settlementVersion, setSettlementVersion] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const manualDisconnectRef = useRef(false);
  const lastSeqRef = useRef(0);
  const ballsRef = useRef<DeliveryRecord[]>([]);
  const selectedMatchIdRef = useRef<string | null>(null);
  const connectFnRef = useRef<((matchId: string, sinceSeq: number, isRecovery: boolean) => void) | null>(null);

  useEffect(() => {
    selectedMatchIdRef.current = selectedMatchId;
  }, [selectedMatchId]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeSocket = useCallback(() => {
    clearReconnectTimer();
    const current = socketRef.current;
    socketRef.current = null;
    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      if (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING) {
        current.close(1000, 'Client closing');
      }
    }
  }, [clearReconnectTimer]);

  const updateMatchInList = useCallback((snapshot: MatchSnapshot) => {
    setMatches((prev) => {
      const idx = prev.findIndex((item) => item.id === snapshot.id);
      if (idx === -1) {
        return [...prev, snapshot];
      }
      const next = [...prev];
      next[idx] = snapshot;
      return next;
    });
  }, []);

  const refreshRealtimeStatus = useCallback(async () => {
    try {
      const next = await fetchRealtimeStatus();
      setRealtimeStatus(next);
    } catch {
      // Keep prior status; do not mask match loading errors.
    }
  }, []);

  const refreshMatches = useCallback(async () => {
    try {
      const [data] = await Promise.all([fetchMatches(), refreshRealtimeStatus()]);
      setMatches(data.matches);
      setError(null);
      const currentId = selectedMatchIdRef.current;
      const stillExists = currentId ? data.matches.some((m) => m.id === currentId) : false;
      if (!currentId || !stillExists) {
        const picked = pickDefaultMatch(data.matches);
        if (picked) {
          setSelectedMatchId(picked.id);
          setMatch(picked);
        } else {
          setSelectedMatchId(null);
          setMatch(null);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load matches.');
    } finally {
      setLoading(false);
    }
  }, [refreshRealtimeStatus]);

  useEffect(() => {
    void refreshMatches();
    const timer = window.setInterval(() => {
      void refreshRealtimeStatus();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshMatches, refreshRealtimeStatus]);

  const applyDemoReset = useCallback((previousMatchIds: readonly string[], nextMatch: MatchSnapshot) => {
    const removedSet = new Set(previousMatchIds);
    setMatches((prev) => {
      const kept = prev.filter((item) => !removedSet.has(item.id) && item.id !== nextMatch.id);
      return [...kept, nextMatch];
    });
    ballsRef.current = [];
    lastSeqRef.current = 0;
    setBalls([]);
    setLastSeq(0);
    setReceivedInConnection(0);
    setReplayCompleted(false);
    setLastReplayInfo(null);
    setGapDetectedCount(0);
    setError(null);
    setLiveChatMessages([]);
    setLiveCommentaryBySeq({});
    setSettlementVersion((v) => v + 1);
    setMatch(nextMatch);
    setIsLiveMode(nextMatch.status !== 'completed');
    setSelectedMatchId(nextMatch.id);
  }, []);

  const applyDemoRotated = useCallback((completedMatch: MatchSnapshot, nextMatch: MatchSnapshot) => {
    setMatches((prev) => {
      let sawCompleted = false;
      const updated = prev
        .filter((item) => item.id !== nextMatch.id)
        .map((item) => {
          if (item.id === completedMatch.id) {
            sawCompleted = true;
            return completedMatch;
          }
          return item;
        });
      if (!sawCompleted) {
        updated.push(completedMatch);
      }
      updated.push(nextMatch);
      return updated;
    });

    // Only auto-switch viewers who were watching the just-completed match (or none),
    // leaving users browsing historical completed matches undisturbed.
    const currentId = selectedMatchIdRef.current;
    if (!currentId || currentId === completedMatch.id) {
      ballsRef.current = [];
      lastSeqRef.current = 0;
      setBalls([]);
      setLastSeq(0);
      setReceivedInConnection(0);
      setReplayCompleted(false);
      setLastReplayInfo(null);
      setGapDetectedCount(0);
      setError(null);
      setLiveChatMessages([]);
      setLiveCommentaryBySeq({});
      setSettlementVersion((v) => v + 1);
      setMatch(nextMatch);
      setIsLiveMode(nextMatch.status !== 'completed');
      setSelectedMatchId(nextMatch.id);
    }
  }, []);

  const connectWebSocket = useCallback(
    (matchId: string, sinceSeq: number, isRecovery: boolean) => {
      closeSocket();
      manualDisconnectRef.current = false;
      setReceivedInConnection(0);
      setReplayCompleted(false);
      setConnectionState(isRecovery ? 'recovering' : 'connecting');
      setError(null);

      const url = getWebSocketUrl(matchId, sinceSeq);
      const ws = new WebSocket(url);
      socketRef.current = ws;

      ws.onopen = () => {
        if (socketRef.current !== ws) {
          return;
        }
        reconnectAttemptRef.current = 0;
        setConnectionState(isRecovery ? 'recovering' : 'connected');
      };

      ws.onmessage = (event) => {
        if (socketRef.current !== ws) {
          return;
        }

        let parsed: WsServerEvent;
        try {
          parsed = JSON.parse(String(event.data)) as WsServerEvent;
        } catch {
          return;
        }

        if (parsed.type === 'system:connected') {
          setConnectionState(sinceSeq > 0 ? 'recovering' : 'connected');
          return;
        }

        if (parsed.type === 'match:snapshot') {
          const snapshot = parsed.payload;
          if (snapshot.id === selectedMatchIdRef.current) {
            setMatch(snapshot);
            updateMatchInList(snapshot);
            setIsLiveMode(snapshot.status !== 'completed');
          }
          return;
        }

        if (parsed.type === 'ball') {
          const { ball, match: snapshot } = parsed.payload;
          if (ball.matchId !== selectedMatchIdRef.current) {
            return;
          }

          const merged = mergeBallIntoFeed(ballsRef.current, ball, lastSeqRef.current);
          if (merged.status === 'duplicate') {
            return;
          }

          if (merged.status === 'gap') {
            setGapDetectedCount((c) => c + 1);
            // Recover strictly from persisted DB records starting at lastSeqRef.current
            connectFnRef.current?.(matchId, lastSeqRef.current, true);
            return;
          }

          ballsRef.current = merged.balls;
          lastSeqRef.current = merged.lastSeq;
          setBalls(merged.balls);
          setLastSeq(merged.lastSeq);
          setReceivedInConnection((count) => count + 1);

          if (snapshot) {
            setMatch(snapshot);
            updateMatchInList(snapshot);
            if (snapshot.status === 'completed') {
              setIsLiveMode(false);
            }
          }
          return;
        }

        if (parsed.type === 'replay:complete') {
          setReplayCompleted(true);
          setLastReplayInfo(parsed.payload);
          setConnectionState('connected');
          return;
        }

        if (parsed.type === 'demo:reset') {
          applyDemoReset(parsed.payload.previousMatchIds, parsed.payload.match);
          return;
        }

        if (parsed.type === 'demo:rotated') {
          applyDemoRotated(parsed.payload.completedMatch, parsed.payload.match);
          return;
        }

        if (parsed.type === 'chat:message') {
          const incoming = parsed.payload;
          if (incoming.matchId !== selectedMatchIdRef.current) {
            return;
          }
          setLiveChatMessages((prev) => {
            if (prev.some((item) => item.id === incoming.id)) {
              return prev;
            }
            return [...prev, incoming].sort((a, b) => a.id - b.id);
          });
          return;
        }

        if (parsed.type === 'prediction:settled') {
          if (parsed.payload.matchId !== selectedMatchIdRef.current) {
            return;
          }
          setSettlementVersion((v) => v + 1);
          return;
        }

        if (parsed.type === 'commentary:added') {
          const incoming = parsed.payload;
          if (incoming.matchId !== selectedMatchIdRef.current) {
            return;
          }
          setLiveCommentaryBySeq((prev) => ({
            ...prev,
            [incoming.seq]: {
              commentary: incoming.commentary,
              source: incoming.source,
            },
          }));
          return;
        }

        if (parsed.type === 'system:error') {
          setError(parsed.payload.message);
        }
      };

      ws.onclose = () => {
        if (socketRef.current !== ws) {
          return;
        }
        socketRef.current = null;
        if (manualDisconnectRef.current || selectedMatchIdRef.current !== matchId) {
          setConnectionState('disconnected');
          return;
        }

        setConnectionState('reconnecting');
        const delay = Math.min(
          RECONNECT_BASE_MS * 2 ** reconnectAttemptRef.current,
          RECONNECT_MAX_MS,
        );
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          if (!manualDisconnectRef.current && selectedMatchIdRef.current === matchId) {
            connectFnRef.current?.(matchId, lastSeqRef.current, true);
          }
        }, delay);
      };

      ws.onerror = () => {
        // onclose handles reconnect transition cleanly
      };
    },
    [applyDemoReset, applyDemoRotated, closeSocket, updateMatchInList],
  );

  useEffect(() => {
    connectFnRef.current = connectWebSocket;
  }, [connectWebSocket]);

  // Switch between active (WebSocket + replay) and completed (read-only REST history) matches.
  useEffect(() => {
    if (!selectedMatchId) {
      return;
    }

    const controller = new AbortController();
    closeSocket();
    manualDisconnectRef.current = false;
    ballsRef.current = [];
    lastSeqRef.current = 0;
    setBalls([]);
    setLastSeq(0);
    setReceivedInConnection(0);
    setReplayCompleted(false);
    setLastReplayInfo(null);
    setGapDetectedCount(0);
    setLiveChatMessages([]);
    setLiveCommentaryBySeq({});
    setError(null);

    const selectedSummary = matches.find((item) => item.id === selectedMatchId) ?? null;
    if (selectedSummary) {
      setMatch(selectedSummary);
    }

    if (selectedSummary && selectedSummary.status === 'completed') {
      setIsLiveMode(false);
      setConnectionState('disconnected');
      setLoading(true);
      void fetchMatchBalls(selectedMatchId, 0, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          ballsRef.current = res.balls;
          const maxSeq = res.balls.length > 0 ? res.balls[res.balls.length - 1].seq : 0;
          lastSeqRef.current = maxSeq;
          setBalls(res.balls);
          setLastSeq(maxSeq);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : 'Unable to load match history.');
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    } else {
      setIsLiveMode(true);
      setLoading(false);
      connectWebSocket(selectedMatchId, 0, false);
    }

    return () => {
      controller.abort();
      closeSocket();
    };
    // Intentionally keyed only on selectedMatchId so live match updates never re-trigger reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMatchId]);

  const selectMatch = useCallback((matchId: string) => {
    setSelectedMatchId(matchId);
  }, []);

  const manualDisconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    closeSocket();
    setConnectionState('disconnected');
    setReplayCompleted(false);
  }, [closeSocket]);

  const manualReconnectAndRecover = useCallback(() => {
    const id = selectedMatchIdRef.current;
    if (!id) return;
    connectWebSocket(id, lastSeqRef.current, true);
  }, [connectWebSocket]);

  const startNewDemoMatch = useCallback(async () => {
    if (!import.meta.env.DEV) {
      return;
    }
    setResettingDemo(true);
    setError(null);
    try {
      const result = await requestNewDemoMatch();
      applyDemoReset(result.deletedMatchIds, result.match);
      void refreshRealtimeStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start a new demo match.');
    } finally {
      setResettingDemo(false);
    }
  }, [applyDemoReset, refreshRealtimeStatus]);

  return {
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
  };
}
