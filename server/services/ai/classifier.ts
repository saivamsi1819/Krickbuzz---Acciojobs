/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MatchQaContext } from './fallback.ts';

export type QaQuestionCategory =
  | 'GREETING'
  | 'MATCH_FACTUAL'
  | 'CRICKET_GENERAL'
  | 'MATCH_ANALYSIS'
  | 'OUT_OF_SCOPE';

/**
 * Pure greeting / conversational phrases. Matched only when the entire message
 * (after trimming punctuation) is a greeting/courtesy so compound queries like
 * "Hi, who is batting?" route to MATCH_FACTUAL instead of GREETING.
 */
const PURE_GREETING_PATTERN =
  /^(?:(?:hi+|hello+|hey+|heya+|hiya+|yo+|sup+|namaste|hola|greetings|good\s+(?:morning|afternoon|evening|night)|howdy)(?:\s+(?:there|team|bot|friend|everyone|all|krikbuzz))?|how\s+are\s+(?:you|u)(?:\s+doing|\s+today)?|how's\s+it\s+going|what'?s\s+up|thanks?(?:\s+(?:a\s+lot|so\s+much|very\s+much|you))?|thank\s+you(?:\s+(?:so\s+much|very\s+much))?|ty|cheers|bye+|goodbye|see\s+(?:you|ya)(?:\s+later)?|take\s+care|have\s+a\s+(?:good|great|nice)\s+(?:one|day|evening))$/;

const THANK_YOU_PATTERN = /^(?:thanks?|thank\s+you|ty|cheers)\b/;
const FAREWELL_PATTERN = /^(?:bye+|goodbye|see\s+(?:you|ya)|take\s+care|good\s+night)\b/;
const HOW_ARE_YOU_PATTERN = /^(?:how\s+are\s+(?:you|u)|how's\s+it\s+going|what'?s\s+up)\b/;
const TIME_GREETING_PATTERN = /^good\s+(morning|afternoon|evening)\b/;

/** High-precision factual live-match lookup patterns. */
const MATCH_FACTUAL_PATTERN =
  /\b(who is (?:currently )?batting|current batters?|on strike|non-?striker|striker|batting now|who is (?:currently )?bowling|current bowler|bowling now|current score|what(?:'s| is) the score|score right now|match score|scoreboard|runs? required|required runs?|runs? needed|need to win|needed to win|runs? left to chase|left to chase|chase target|target score|what(?:'s| is) the target|how many overs|overs? (?:left|remaining|completed|done|bowled|played)|balls? (?:left|remaining)|who scored (?:the )?most|top scorer|leading scorer|highest scorer|most runs|how many wickets|wickets? (?:have )?fallen|wickets? lost|total wickets|last over|previous over|recent over|last wicket|recent wicket|latest wicket|who took.*wicket|most recent wicket|current run rate|required run rate|\bcrr\b|\brrr\b|who won|final result|match result|\bresult\b|winner|status of the match|which innings|current innings)\b|^(?:score|target|crr|rrr|result|overs)\??$/;

/** Evaluative / strategic / opinion-oriented match analysis patterns. */
const MATCH_ANALYSIS_PATTERN =
  /\b(why\s+(?:is|are|did|has|have|was)|strong position|weak position|good position|dominant|dominating|control(?:ling)? the match|ahead in the match|who has the edge|who(?:'s| is) winning|who will win|chance(?:s)? (?:of winning|to win)|aim for|par score|good score|good total|competitive total|run rate (?:good|bad|enough|high|low|healthy|competitive|behind|ahead)|is (?:the )?(?:current )?run rate (?:good|bad|enough|high|low|healthy|competitive|behind|ahead)|turning point(?:s)?|key moment(?:s)?|momentum|performed|performance|how has .* (?:played|batted|bowled|performed)|should .* (?:do|bat|bowl|attack|defend|aim)|strategy|game plan|tactics|tactical|approach|outlook|prediction|predict|assess|assessment|evaluate|summary|summarize|recap|analysis|analyze|analyse|pressure|chase possible|can .* (?:win|chase|defend))\b/;

/** General cricket rules, formats, terminology, and concepts (independent of live match state). */
const CRICKET_GENERAL_PATTERN =
  /\b(no[- ]?ball|wide(?: ball)?|lbw|leg before wicket|power\s*play|maiden(?: over)?|odi|t20(?:i)?|test (?:cricket|match|matches)|one[- ]?day international|difference between (?:odi|t20|test)|duckworth[- ]?lewis|dls|hat[- ]?trick|strike rate|economy rate|yorker|bouncer|full toss|googly|doosra|arm ball|off[- ]?spin|leg[- ]?spin|swing bowling|seam bowling|drs|review system|free hit|super over|follow[- ]?on|leg[- ]?bye|dead ball|obstructing the field|timed out|handled the ball|hit wicket|stumped|run out|caught(?: and bowled| behind)?|bowled out|dismissal(?:s)?|out rules?|cricket rules?|how (?:does|do) .* work in cricket|what (?:is|are) (?:a |an |the )?(?:cricket|over|innings|wicket|boundary|four|six|century|half[- ]?century|fifty|duck|golden duck|diamond duck|maiden|bye|wide|no[- ]?ball|lbw|power\s*play|yorker|bouncer|googly|free hit|super over|dls|hat[- ]?trick|strike rate|economy rate|drs|crease|pitch|stumps|bails|umpire|slip|cover|mid[- ]?wicket|fine leg|third man|extra cover|long on|long off|deep square leg|wicket[- ]?keeper|all[- ]?rounder|opener|finisher|death overs|middle overs|batting order|dot ball|declaration|nightwatchman|silly point|gully|mankad|switch hit|reverse sweep|scoop|helicopter shot|upper cut|yorkers|bouncers)|explain (?:lbw|dls|power\s*play|maiden|no[- ]?ball|wide|super over|free hit|strike rate|economy rate|cricket|drs|odi|t20|test)|rules of cricket|scoring system|how (?:is|are) (?:run rate|strike rate|economy rate|net run rate|nrr) calculated|net run rate|\bnrr\b|fielding restriction|umpire signal|cricket format(?:s)?)\b/;

/** Clearly non-cricket domains so we redirect politely without burning Gemini quota. */
const OUT_OF_SCOPE_PATTERN =
  /\b(weather|forecast|temperature|rain tomorrow|recipe|cook(?:ing)?|bake|pasta|pizza|biryani|python|javascript|typescript|java\b|c\+\+|html|css|sql|react|code|coding|program(?:ming)?|algorithm|debug|politics|election|president|prime minister|government|senate|movie(?:s)?|film|netflix|song|music|lyrics|crypto|bitcoin|ethereum|stock market|forex|investment|loan|mortgage|math|calculus|algebra|homework|essay|poem|story|joke|translate|translation|travel|flight|hotel|football|soccer|basketball|nba|nfl|tennis|golf|baseball|hockey|chess|video game)\b/;

/** Non-cricket sport/topic terms that should redirect even if paired with generic words like "who won" or "game". */
const OTHER_SPORT_OR_TOPIC_PATTERN =
  /\b(football|soccer|basketball|nba|nfl|tennis|golf|baseball|hockey|chess|video game|recipe|pasta|pizza|biryani|python|javascript|typescript|sql|crypto|bitcoin|stock market|movie|film|netflix)\b/;

/** Signals that a query refers to cricket or the current match even if phrased freely. */
const CRICKET_OR_MATCH_SIGNAL =
  /\b(cricket|match|team|player|batter|batsman|bowler|batting|bowling|innings|over|overs|ball|balls|delivery|score|runs?|wickets?|target|chase|chasing|defend|defending|strike|economy|run rate|boundary|four|six|extra|wide|no[- ]?ball|bye|lbw|out|dismissed|partnership|power\s*play|death overs|captain|keeper|umpire|pitch|crease|result|winner|win|winning|won|lost|loss|tie|draw)\b/;

function normalizeForClassification(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTrailingAndEdgePunctuation(normalized: string): string {
  return normalized.replace(/^[.,!?;:\s]+|[.,!?;:\s]+$/g, '').trim();
}

function mentionsMatchEntity(normalized: string, context?: MatchQaContext): boolean {
  if (!context) {
    return false;
  }
  const { match } = context;
  const teams = [match.teamHome, match.teamAway];
  for (const team of teams) {
    const t = team.toLowerCase();
    if (t.length > 2 && normalized.includes(t)) {
      return true;
    }
    const tokens = t.split(/\s+/).filter((part) => part.length >= 4);
    if (tokens.some((tok) => new RegExp(`\\b${escapeRegex(tok)}\\b`).test(normalized))) {
      return true;
    }
  }

  const playerNames = new Set<string>([
    match.strikerName,
    match.nonStrikerName,
    match.bowlerName,
    ...context.batters.map((b) => b.name),
    ...context.bowlers.map((b) => b.name),
  ]);
  for (const name of playerNames) {
    const full = name.toLowerCase().trim();
    if (full.length > 2 && normalized.includes(full)) {
      return true;
    }
    const parts = full.split(/\s+/).filter((part) => part.length >= 3);
    if (parts.some((part) => new RegExp(`\\b${escapeRegex(part)}\\b`).test(normalized))) {
      return true;
    }
  }
  return false;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Classifies a Match Q&A user prompt before deterministic lookup or Gemini routing.
 * Never consumes AI quota or calls external services.
 */
export function classifyQaQuestion(
  rawQuestion: string,
  context?: MatchQaContext,
): QaQuestionCategory {
  const normalized = normalizeForClassification(rawQuestion);
  if (!normalized) {
    return 'GREETING';
  }

  const stripped = stripTrailingAndEdgePunctuation(normalized);

  // 1. Pure greeting / conversational pleasantries (never matches compound cricket queries).
  if (stripped && PURE_GREETING_PATTERN.test(stripped)) {
    return 'GREETING';
  }

  const hasMatchEntity = mentionsMatchEntity(normalized, context);
  const hasCricketSignal = CRICKET_OR_MATCH_SIGNAL.test(normalized) || hasMatchEntity;

  // 2. Explicit non-cricket sports/topics override generic words like "who won" / "game".
  if (OTHER_SPORT_OR_TOPIC_PATTERN.test(normalized) && !/\bcricket\b/.test(normalized) && !hasMatchEntity) {
    return 'OUT_OF_SCOPE';
  }

  // 3. Direct live-match factual questions (check before analysis so "What is the current run rate?"
  //    always routes to deterministic lookup rather than Gemini).
  const isFactualMatchQuery =
    MATCH_FACTUAL_PATTERN.test(normalized) ||
    (hasMatchEntity && /\b(runs?|score|stats?|balls?|wickets?|fours?|sixes?|sr|strike rate|economy|how many|how did|how has)\b/.test(normalized));

  if (CRICKET_GENERAL_PATTERN.test(normalized) && !isFactualMatchQuery && !hasMatchEntity) {
    return 'CRICKET_GENERAL';
  }

  // 4. Analytical / strategic questions about this match (momentum, turning points, tactical advice, etc.).
  if (MATCH_ANALYSIS_PATTERN.test(normalized)) {
    return 'MATCH_ANALYSIS';
  }

  // 5. Direct live-match factual questions.
  if (isFactualMatchQuery) {
    return 'MATCH_FACTUAL';
  }

  // 6. General cricket question fallback (e.g., phrasing with "cricket" / rules).
  if (CRICKET_GENERAL_PATTERN.test(normalized) && !hasMatchEntity) {
    return 'CRICKET_GENERAL';
  }

  // 7. Clearly unrelated non-cricket topics (redirect politely, zero Gemini quota).
  if (OUT_OF_SCOPE_PATTERN.test(normalized) && !hasCricketSignal) {
    return 'OUT_OF_SCOPE';
  }

  // 8. If there is no cricket/match signal at all, redirect politely instead of
  //    returning a match-data error or wasting Gemini budget.
  if (!hasCricketSignal) {
    return 'OUT_OF_SCOPE';
  }

  // 9. Remaining cricket/match queries go to grounded match analysis.
  return 'MATCH_ANALYSIS';
}

/**
 * Generates a brief, friendly deterministic greeting response without requiring
 * match data or calling Gemini.
 */
export function buildGreetingResponse(rawQuestion: string): string {
  const cleaned = stripTrailingAndEdgePunctuation(normalizeForClassification(rawQuestion));

  if (THANK_YOU_PATTERN.test(cleaned)) {
    return "You're welcome! Ask me anytime about the match, players, or cricket rules.";
  }
  if (FAREWELL_PATTERN.test(cleaned)) {
    return 'See you around! Enjoy the cricket and drop back in anytime for match updates.';
  }
  if (HOW_ARE_YOU_PATTERN.test(cleaned)) {
    return "I'm doing great and ready for some cricket! Ask me about the score, players, strategy, or cricket rules.";
  }
  const timeMatch = TIME_GREETING_PATTERN.exec(cleaned);
  if (timeMatch) {
    return `Good ${timeMatch[1]}! Ask me about the live match, player stats, match analysis, or cricket rules.`;
  }
  return 'Hi there! I can help with live match stats, match analysis, and cricket rules. What would you like to know?';
}

/**
 * Polite cricket-focused redirect for unrelated questions (zero Gemini quota).
 */
export function buildOutOfScopeResponse(): string {
  return "I'm mainly here to help with cricket! Ask me about the match, players, rules, or cricket strategy.";
}
