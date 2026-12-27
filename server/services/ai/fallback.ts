/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { DeliveryRecord, MatchSnapshot } from '../../../shared/contracts.ts';

export interface BatterStatsSummary {
  readonly name: string;
  readonly runs: number;
  readonly balls: number;
  readonly fours: number;
  readonly sixes: number;
  readonly isOut: boolean;
}

export interface BowlerStatsSummary {
  readonly name: string;
  readonly legalBalls: number;
  readonly runsConceded: number;
  readonly wickets: number;
}

export interface LastWicketSummary {
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly overBall: string;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly wicketType: string | null;
}

export interface MatchQaContext {
  readonly match: MatchSnapshot;
  readonly totalBallsRecorded: number;
  readonly batters: readonly BatterStatsSummary[];
  readonly bowlers: readonly BowlerStatsSummary[];
  readonly lastWicket: LastWicketSummary | null;
  readonly recentDeliveries: readonly Pick<
    DeliveryRecord,
    'seq' | 'innings' | 'overNumber' | 'ballInOver' | 'batterName' | 'bowlerName' | 'totalRuns' | 'extraType' | 'isWicket' | 'wicketType' | 'shortSummary'
  >[];
}

function formatBallsAsOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.trunc(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

/**
 * Generates crisp, 100% deterministic cricket commentary strictly from the committed
 * delivery and match snapshot. Never fabricates players, runs, extras, or wickets.
 */
export function generateFallbackCommentary(match: MatchSnapshot, ball: DeliveryRecord): string {
  const overBall = `${ball.overNumber}.${ball.ballInOver}`;
  const score = `${match.battingTeam} ${match.runs}/${match.wickets} (${match.oversDisplay})`;

  if (ball.isWicket) {
    const method = ball.wicketType ? ball.wicketType.replace('_', ' ') : 'out';
    const runsNote = ball.totalRuns > 0 ? ` after ${ball.totalRuns} run(s)` : '';
    return `${overBall} WICKET! ${ball.bowlerName} dismisses ${ball.batterName} (${method})${runsNote}. ${score}.`;
  }

  if (ball.extraType === 'wide') {
    return `${overBall} Wide from ${ball.bowlerName}, ${ball.extraRuns} extra run(s) added to ${match.battingTeam}. ${score}.`;
  }

  if (ball.extraType === 'no_ball') {
    const extraNote =
      ball.batterRuns > 0
        ? ` plus ${ball.batterRuns} off ${ball.batterName}'s bat`
        : '';
    return `${overBall} No-ball by ${ball.bowlerName}${extraNote} — ${ball.totalRuns} total run(s). ${score}.`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
    const kind = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    return `${overBall} ${ball.bowlerName} to ${ball.batterName}, ${ball.extraRuns} ${kind}(s) taken. ${score}.`;
  }

  if (ball.batterRuns === 6) {
    return `${overBall} SIX! ${ball.batterName} launches ${ball.bowlerName} over the rope. ${score}.`;
  }
  if (ball.batterRuns === 4) {
    return `${overBall} FOUR! ${ball.batterName} finds the boundary off ${ball.bowlerName}. ${score}.`;
  }
  if (ball.batterRuns === 0) {
    return `${overBall} Dot ball — tidy delivery from ${ball.bowlerName} to ${ball.batterName}. ${score}.`;
  }
  const unit = ball.batterRuns === 1 ? 'run' : 'runs';
  return `${overBall} ${ball.batterName} collects ${ball.batterRuns} ${unit} off ${ball.bowlerName}. ${score}.`;
}

/**
 * Answers common factual match questions deterministically from PostgreSQL-backed
 * match context so simple queries remain fast, accurate, and zero-quota.
 * Returns null when the question requires open-ended phrasing from Gemini.
 */
export function answerQuestionDeterministically(
  rawQuestion: string,
  context: MatchQaContext,
): string | null {
  const q = rawQuestion.toLowerCase().trim();
  const { match } = context;

  // Match result / winner questions
  if (/\b(who won|result|winner|final result)\b/.test(q)) {
    if (match.status === 'completed') {
      return match.resultSummary
        ? `Match completed: ${match.resultSummary}. Final state: ${match.battingTeam} ${match.runs}/${match.wickets} in ${match.oversDisplay} overs.`
        : `Match is completed. Final state: ${match.battingTeam} ${match.runs}/${match.wickets} in ${match.oversDisplay} overs.`;
    }
    return `The match is still in progress (${match.status}). Current score: ${match.battingTeam} ${match.runs}/${match.wickets} in ${match.oversDisplay} overs.`;
  }

  // Runs required to win
  if (
    /\b(runs? required|required runs?|runs? needed|need to win|needed to win|to win|what(?:'s| is) the target|target score|chase target|runs? left to chase|left to chase)\b|^target\??$/.test(
      q,
    )
  ) {
    if (match.status === 'completed') {
      return match.resultSummary
        ? `This match has already ended: ${match.resultSummary}.`
        : 'This match has already completed.';
    }
    if (match.currentInnings === 2 && match.targetRuns !== null) {
      const remainingRuns = Math.max(0, match.targetRuns - match.runs);
      const remainingBalls = Math.max(0, match.formatOvers * 6 - match.legalBalls);
      return `${match.battingTeam} need ${remainingRuns} run(s) from ${remainingBalls} legal ball(s) to reach the target of ${match.targetRuns}.`;
    }
    return `The target is not set yet because ${match.battingTeam} are still batting in innings 1 (${match.runs}/${match.wickets} in ${match.oversDisplay} overs).`;
  }

  // Overs remaining
  if (/\b(overs? (left|remaining)|balls? (left|remaining)|how many overs)\b/.test(q)) {
    if (match.status === 'completed') {
      return `No overs remain; the match is completed (${match.oversDisplay}/${match.formatOvers} overs in innings ${match.currentInnings}).`;
    }
    const remainingBalls = Math.max(0, match.formatOvers * 6 - match.legalBalls);
    return `${formatBallsAsOvers(remainingBalls)} overs (${remainingBalls} legal ball(s)) remain in innings ${match.currentInnings} of ${match.formatOvers}.`;
  }

  // Most recent wicket
  if (/\b(last wicket|recent wicket|latest wicket|who took.*wicket|most recent wicket)\b/.test(q)) {
    if (!context.lastWicket) {
      return 'No wicket has been recorded in this match yet.';
    }
    const w = context.lastWicket;
    const method = w.wicketType ? ` (${w.wicketType.replace('_', ' ')})` : '';
    return `The most recent wicket was ${w.batterName}${method}, dismissed by ${w.bowlerName} at ${w.overBall} in innings ${w.innings} (delivery #${w.seq}).`;
  }

  // Current batters
  if (/\b(who is (currently )?batting|current batters?|on strike|striker|batting now)\b/.test(q)) {
    if (match.status === 'completed') {
      return `The match is completed. Last batting pair for ${match.battingTeam}: ${match.strikerName} and ${match.nonStrikerName}.`;
    }
    return `${match.strikerName} (striker) and ${match.nonStrikerName} (non-striker) are currently batting for ${match.battingTeam}.`;
  }

  // Current bowler
  if (/\b(who is (currently )?bowling|current bowler|bowling now)\b/.test(q)) {
    if (match.status === 'completed') {
      return `The match is completed. Last bowler for ${match.bowlingTeam} was ${match.bowlerName}.`;
    }
    return `${match.bowlerName} is currently bowling for ${match.bowlingTeam}.`;
  }

  // Current score
  if (/\b(current score|what is the score|score right now|match score|^score\??$)\b/.test(q)) {
    const targetNote =
      match.currentInnings === 2 && match.targetRuns !== null
        ? `, target ${match.targetRuns}`
        : '';
    return `${match.battingTeam}: ${match.runs}/${match.wickets} in ${match.oversDisplay} overs (RR ${match.runRate.toFixed(2)}${targetNote}, status: ${match.status}).`;
  }

  // Specific batter lookup if a recorded batter name is mentioned directly
  if (/\b(how (has|did)|stats?|runs?|score|batting)\b/.test(q)) {
    const matchedBatter = context.batters.find((b) => {
      const full = b.name.toLowerCase();
      if (q.includes(full)) {
        return true;
      }
      const parts = full.split(/\s+/).filter((p) => p.length > 2);
      return parts.some((p) => {
        const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escaped}\\b`).test(q);
      });
    });
    if (matchedBatter) {
      const sr =
        matchedBatter.balls > 0
          ? ((matchedBatter.runs * 100) / matchedBatter.balls).toFixed(1)
          : '0.0';
      const statusText = matchedBatter.isOut ? 'out' : 'not out';
      return `${matchedBatter.name}: ${matchedBatter.runs} run(s) off ${matchedBatter.balls} ball(s) (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${sr}, ${statusText}) in this match.`;
    }
  }

  return null;
}

/**
 * Produces a grounded non-AI response when Gemini is unavailable, fails, or application budget is exhausted.
 */
export function buildUnavailableAiFallbackAnswer(
  context: MatchQaContext,
  reason: 'unavailable' | 'budget_exhausted' | 'budget_unavailable' | 'quota_error' = 'unavailable',
): string {
  const { match } = context;
  const lead =
    reason === 'budget_exhausted'
      ? 'AI capacity for open-ended questions is currently full for this match or day.'
      : reason === 'budget_unavailable'
        ? 'Open-ended AI answers are temporarily unavailable right now.'
        : reason === 'quota_error'
          ? 'The AI service is temporarily rate-limited.'
          : 'I could not reach the AI assistant right now, so I cannot answer open-ended questions.';
  return (
    `${lead} ` +
    `From the saved match record: ${match.battingTeam} are ${match.runs}/${match.wickets} in ` +
    `${match.oversDisplay} overs (status: ${match.status}, seq #${match.seq}). ` +
    `Try asking about the score, current batters, overs remaining, runs required, or most recent wicket.`
  );
}
