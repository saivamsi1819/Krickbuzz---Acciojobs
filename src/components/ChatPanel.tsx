/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CHAT_DEFAULT_PAGE_LIMIT, CHAT_MAX_MESSAGE_LENGTH } from '../../shared/constants.ts';
import type { ChatMessage, PublicUser } from '../../shared/contracts.ts';
import { ApiClientError, fetchChatHistory, postChatMessage } from '../services/api.ts';

interface ChatPanelProps {
  readonly matchId: string;
  readonly liveMessages: readonly ChatMessage[];
  readonly user: PublicUser | null;
  readonly token: string | null;
  readonly onUnauthorized: () => void;
  readonly onOpenProfile?: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({
  matchId,
  liveMessages,
  user,
  token,
  onUnauthorized,
  onOpenProfile,
}: ChatPanelProps) {
  const [historyMessages, setHistoryMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const wasNearBottomRef = useRef(true);

  const mergedMessages = useMemo(() => {
    const byId = new Map<number, ChatMessage>();
    for (const msg of historyMessages) {
      if (msg.matchId === matchId) {
        byId.set(msg.id, msg);
      }
    }
    for (const msg of liveMessages) {
      if (msg.matchId === matchId) {
        byId.set(msg.id, msg);
      }
    }
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }, [historyMessages, liveMessages, matchId]);

  const loadInitialHistory = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchChatHistory(matchId, null, CHAT_DEFAULT_PAGE_LIMIT, signal);
        if (!signal?.aborted) {
          setHistoryMessages(res.messages);
          setHasMore(res.hasMore);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load chat history.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [matchId],
  );

  useEffect(() => {
    setHistoryMessages([]);
    setHasMore(false);
    const controller = new AbortController();
    void loadInitialHistory(controller.signal);
    return () => controller.abort();
  }, [loadInitialHistory]);

  const handleLoadEarlier = async () => {
    if (loadingEarlier || mergedMessages.length === 0) return;
    const oldestId = mergedMessages[0]!.id;
    setLoadingEarlier(true);
    setError(null);
    try {
      const res = await fetchChatHistory(matchId, oldestId, CHAT_DEFAULT_PAGE_LIMIT);
      setHistoryMessages((prev) => {
        const map = new Map<number, ChatMessage>();
        for (const item of res.messages) map.set(item.id, item);
        for (const item of prev) map.set(item.id, item);
        return [...map.values()].sort((a, b) => a.id - b.id);
      });
      setHasMore(res.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load earlier messages.');
    } finally {
      setLoadingEarlier(false);
    }
  };

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    wasNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el || !wasNearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [mergedMessages.length]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) return;
    const trimmed = draft.trim();
    if (trimmed.length === 0) return;

    setSending(true);
    setError(null);
    try {
      const res = await postChatMessage(matchId, token, trimmed);
      setDraft('');
      setHistoryMessages((prev) => {
        if (prev.some((item) => item.id === res.message.id)) {
          return prev;
        }
        return [...prev, res.message].sort((a, b) => a.id - b.id);
      });
      wasNearBottomRef.current = true;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Fan chat"
      className="flex flex-col rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-4 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
          Fan Chat
        </h2>
        <span className="text-xs font-medium text-[var(--kb-ink-muted)] tabular-nums whitespace-nowrap">
          {mergedMessages.length} {mergedMessages.length === 1 ? 'message' : 'messages'}
        </span>
      </div>

      <div
        ref={listRef}
        onScroll={handleScroll}
        className="max-h-[26rem] min-h-[14rem] overflow-y-auto px-4 py-4 sm:px-6"
      >
        {hasMore && (
          <div className="mb-3 text-center">
            <button
              type="button"
              disabled={loadingEarlier}
              onClick={() => void handleLoadEarlier()}
              className="min-h-[36px] rounded-xl border border-[var(--kb-border-strong)] px-3.5 text-xs font-semibold text-[var(--kb-ink)] hover:bg-[var(--kb-surface-muted)] disabled:opacity-60"
            >
              {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
            </button>
          </div>
        )}

        {loading && mergedMessages.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--kb-ink-muted)]">Loading chat…</p>
        ) : mergedMessages.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--kb-ink-muted)]">
            No messages yet. Start the match conversation.
          </p>
        ) : (
          <ol className="space-y-3" aria-label="Chat messages ordered oldest to newest">
            {mergedMessages.map((msg) => {
              const isOwn = user !== null && msg.userId === user.id;
              return (
                <li
                  key={msg.id}
                  className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                      isOwn
                        ? 'bg-[var(--kb-accent)] text-white'
                        : 'bg-[var(--kb-surface-muted)] text-[var(--kb-ink)]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span
                        className={`text-[11px] font-bold ${
                          isOwn ? 'text-white/90' : 'text-[var(--kb-accent-ink)]'
                        }`}
                      >
                        {isOwn ? 'You' : msg.name}
                      </span>
                      <span
                        className={`font-mono text-[10px] tabular-nums whitespace-nowrap ${
                          isOwn ? 'text-white/75' : 'text-[var(--kb-ink-muted)]'
                        }`}
                      >
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>
                    {/* Plain-text React text node only; never render user chat as raw HTML. */}
                    <p className="mt-1 break-words text-sm leading-snug">{msg.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="border-t border-[var(--kb-border)] bg-[var(--kb-surface-muted)]/35 px-4 py-3.5 sm:px-6">
        {error && (
          <p
            role="alert"
            className="mb-2.5 rounded-xl border border-[var(--kb-danger)]/25 bg-[var(--kb-danger-soft)] px-3 py-2 text-xs font-medium text-[var(--kb-danger)]"
          >
            {error}
          </p>
        )}

        {!user ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--kb-ink-muted)]">Sign in to post in fan chat.</p>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="min-h-[38px] rounded-xl bg-[var(--kb-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--kb-accent-hover)]"
              >
                Sign In
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-1.5">
            <div className="flex gap-2">
              <label htmlFor="fan-chat-input" className="sr-only">
                Chat message
              </label>
              <input
                id="fan-chat-input"
                type="text"
                value={draft}
                maxLength={CHAT_MAX_MESSAGE_LENGTH}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Share your thoughts on the match…"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-sm text-[var(--kb-ink)] placeholder:text-[var(--kb-ink-muted)] focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20"
              />
              <button
                type="submit"
                disabled={sending || draft.trim().length === 0}
                className="min-h-[44px] rounded-xl bg-[var(--kb-accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap"
              >
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
            <p className="text-right font-mono text-[11px] text-[var(--kb-ink-muted)] tabular-nums">
              {draft.length}/{CHAT_MAX_MESSAGE_LENGTH}
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
