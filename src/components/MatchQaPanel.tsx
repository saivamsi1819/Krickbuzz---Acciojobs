/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { MessageSquareText } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { AI_QA_MAX_QUESTION_LENGTH } from '../../shared/constants.ts';
import type { CommentarySource, PublicUser } from '../../shared/contracts.ts';
import { ApiClientError, askMatchQuestion } from '../services/api.ts';

interface MatchQaPanelProps {
  readonly matchId: string;
  readonly user: PublicUser | null;
  readonly token: string | null;
  readonly onUnauthorized: () => void;
  readonly onOpenProfile?: () => void;
}

interface QaExchange {
  readonly id: number;
  readonly question: string;
  readonly answer: string;
  readonly source: CommentarySource;
  readonly groundedSeq: number;
  readonly cached?: boolean;
}

const SAMPLE_QUESTIONS = [
  'Who is batting?',
  'What is the score?',
  'Runs needed to win?',
  'Most recent wicket?',
  'Overs remaining?',
] as const;

export function MatchQaPanel({
  matchId,
  user,
  token,
  onUnauthorized,
  onOpenProfile,
}: MatchQaPanelProps) {
  const [question, setQuestion] = useState('');
  const [exchanges, setExchanges] = useState<QaExchange[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextId, setNextId] = useState(1);

  useEffect(() => {
    setExchanges([]);
    setError(null);
    setQuestion('');
  }, [matchId]);

  const submitQuestionText = async (raw: string) => {
    if (!token || !user) {
      setError('Sign in to ask match questions.');
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed || submitting) return;
    if (trimmed.length > AI_QA_MAX_QUESTION_LENGTH) {
      setError(`Questions cannot exceed ${AI_QA_MAX_QUESTION_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await askMatchQuestion(matchId, token, trimmed);
      setExchanges((prev) => [
        {
          id: nextId,
          question: trimmed,
          answer: response.answer,
          source: response.source,
          groundedSeq: response.groundedSeq,
          cached: response.cached,
        },
        ...prev.slice(0, 5),
      ]);
      setNextId((n) => n + 1);
      setQuestion('');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          onUnauthorized();
          setError('Your session expired. Please sign in again.');
        } else if (err.status === 404) {
          setError('This match is no longer available. Please refresh the match list.');
        } else if (err.status === 429) {
          setError('Too many questions sent recently. Please wait a moment and try again.');
        } else if (err.code === 'INVALID_RESPONSE') {
          setError('Received an unexpected response. Please try again in a moment.');
        } else if (err.status >= 500) {
          setError(
            'Unable to answer this question right now. Please try again or use a quick factual question above.',
          );
        } else {
          setError(err.message);
        }
      } else {
        setError('Unable to reach the server right now. Check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitQuestionText(question);
  };

  const remaining = AI_QA_MAX_QUESTION_LENGTH - question.length;

  return (
    <section
      aria-label="Match Q&A"
      className="rounded-2xl border border-[var(--kb-border)] bg-[var(--kb-surface)] overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kb-border)] px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-[var(--kb-accent-ink)]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-bold tracking-tight text-[var(--kb-ink)]">
              Match Q&amp;A
            </h2>
          </div>
        </div>
        <span className="text-xs font-medium text-[var(--kb-ink-muted)]">
          Grounded in match data
        </span>
      </div>

      <div className="space-y-4 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap gap-2" aria-label="Quick match questions">
          {SAMPLE_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={!user || !token || submitting}
              onClick={() => void submitQuestionText(sample)}
              className="min-h-[38px] rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface-muted)]/70 px-3 text-xs font-semibold text-[var(--kb-ink-secondary)] transition-colors hover:border-[var(--kb-accent)]/50 hover:bg-[var(--kb-accent-soft)] hover:text-[var(--kb-accent-ink)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sample}
            </button>
          ))}
        </div>

        {!user || !token ? (
          <div className="rounded-xl bg-[var(--kb-surface-muted)] p-4 text-sm text-[var(--kb-ink-secondary)] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p>Sign in to ask live factual or open-ended questions about this match.</p>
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
        ) : (
          <form onSubmit={handleSubmit} className="space-y-2">
            <label htmlFor="match-qa-input" className="sr-only">
              Ask a question about this match
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="match-qa-input"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                maxLength={AI_QA_MAX_QUESTION_LENGTH}
                placeholder="Ask about score, batters, bowler, target, or recent wicket…"
                disabled={submitting}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--kb-border-strong)] bg-[var(--kb-surface)] px-3.5 text-sm text-[var(--kb-ink)] placeholder:text-[var(--kb-ink-muted)] focus:border-[var(--kb-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--kb-accent)]/20 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={submitting || question.trim().length === 0}
                className="min-h-[44px] shrink-0 rounded-xl bg-[var(--kb-accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--kb-accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--kb-accent)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Checking…' : 'Ask'}
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--kb-ink-muted)] tabular-nums">
              <span>Quick factual lookups use zero AI quota</span>
              <span className={remaining < 30 ? 'font-semibold text-[var(--kb-warning)]' : ''}>
                {question.length}/{AI_QA_MAX_QUESTION_LENGTH}
              </span>
            </div>
          </form>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--kb-danger)]/25 bg-[var(--kb-danger-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--kb-danger)]"
          >
            {error}
          </div>
        )}

        {exchanges.length > 0 && (
          <div className="space-y-3 border-t border-[var(--kb-border)] pt-4" aria-live="polite">
            {exchanges.map((item) => (
              <article
                key={item.id}
                className="rounded-xl bg-[var(--kb-surface-muted)]/75 px-4 py-3.5"
              >
                <p className="text-xs font-semibold text-[var(--kb-ink-muted)]">{item.question}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--kb-ink)]">
                  {item.answer}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--kb-ink-muted)] tabular-nums">
                  <span
                    className={`font-bold uppercase tracking-wide ${
                      item.source === 'gemini'
                        ? 'text-[var(--kb-accent-ink)]'
                        : 'text-[var(--kb-ink-secondary)]'
                    }`}
                  >
                    {item.source === 'gemini' ? 'AI Answer' : 'Grounded Lookup'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">seq #{item.groundedSeq}</span>
                  {item.cached && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Cached</span>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
