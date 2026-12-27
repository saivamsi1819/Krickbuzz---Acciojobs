/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type pg from 'pg';
import { createApp } from '../server/app.ts';
import { signAccessToken } from '../server/auth/jwt.ts';
import { loadServerEnv } from '../server/config/env.ts';
import {
  answerMatchQuestion,
  answerQuestionDeterministically,
  classifyQaQuestion,
  CRICKET_GENERAL_SYSTEM_INSTRUCTION,
  MATCH_QA_SYSTEM_INSTRUCTION,
} from '../server/services/ai/index.ts';
import type { AiTextGenerator, MatchQaContext, QaRequestTrace } from '../server/services/ai/index.ts';
import type { MatchQaResponse, MatchSnapshot } from '../shared/contracts.ts';

function makeContext(overrides?: Partial<MatchSnapshot>): MatchQaContext {
  const match: MatchSnapshot = {
    id: 'demo-1766583800000-qa01',
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live',
    teamHome: 'Royal Strikers',
    teamAway: 'Coastal Titans',
    formatOvers: 20,
    currentInnings: 2,
    battingTeam: 'Coastal Titans',
    bowlingTeam: 'Royal Strikers',
    runs: 112,
    wickets: 3,
    legalBalls: 78,
    oversDisplay: '13.0',
    runRate: 8.62,
    targetRuns: 175,
    seq: 81,
    strikerName: 'L. Brooks',
    nonStrikerName: 'E. Hayes',
    bowlerName: 'D. Nair',
    resultSummary: null,
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:30:00.000Z',
    ...overrides,
  };

  return {
    match,
    totalBallsRecorded: 81,
    batters: [
      { name: 'L. Brooks', runs: 54, balls: 35, fours: 6, sixes: 2, isOut: false },
      { name: 'H. Reed', runs: 28, balls: 20, fours: 3, sixes: 1, isOut: true },
      { name: 'E. Hayes', runs: 19, balls: 15, fours: 2, sixes: 0, isOut: false },
    ],
    bowlers: [
      { name: 'D. Nair', legalBalls: 18, runsConceded: 24, wickets: 2 },
      { name: 'T. Singh', legalBalls: 18, runsConceded: 31, wickets: 1 },
    ],
    lastWicket: {
      seq: 68,
      innings: 2,
      overBall: '11.2',
      batterName: 'H. Reed',
      bowlerName: 'D. Nair',
      wicketType: 'bowled',
    },
    recentDeliveries: [
      {
        seq: 76,
        innings: 2,
        overNumber: 12,
        ballInOver: 1,
        batterName: 'L. Brooks',
        bowlerName: 'D. Nair',
        totalRuns: 1,
        extraType: null,
        isWicket: false,
        wicketType: null,
        shortSummary: '12.1 single',
      },
      {
        seq: 77,
        innings: 2,
        overNumber: 12,
        ballInOver: 2,
        batterName: 'E. Hayes',
        bowlerName: 'D. Nair',
        totalRuns: 4,
        extraType: null,
        isWicket: false,
        wicketType: null,
        shortSummary: '12.2 FOUR',
      },
      {
        seq: 78,
        innings: 2,
        overNumber: 12,
        ballInOver: 3,
        batterName: 'E. Hayes',
        bowlerName: 'D. Nair',
        totalRuns: 1,
        extraType: 'wide',
        isWicket: false,
        wicketType: null,
        shortSummary: '12.3 wide',
      },
      {
        seq: 79,
        innings: 2,
        overNumber: 12,
        ballInOver: 3,
        batterName: 'E. Hayes',
        bowlerName: 'D. Nair',
        totalRuns: 0,
        extraType: null,
        isWicket: false,
        wicketType: null,
        shortSummary: '12.3 dot',
      },
      {
        seq: 80,
        innings: 2,
        overNumber: 12,
        ballInOver: 4,
        batterName: 'E. Hayes',
        bowlerName: 'D. Nair',
        totalRuns: 2,
        extraType: null,
        isWicket: false,
        wicketType: null,
        shortSummary: '12.4 two',
      },
      {
        seq: 81,
        innings: 2,
        overNumber: 12,
        ballInOver: 5,
        batterName: 'E. Hayes',
        bowlerName: 'D. Nair',
        totalRuns: 0,
        extraType: null,
        isWicket: true,
        wicketType: 'caught',
        shortSummary: '12.5 WICKET',
      },
    ],
  };
}

function makeFakeGenerator(replyText: string) {
  const calls: Array<{ systemInstruction: string; prompt: string }> = [];
  const generator: AiTextGenerator = {
    model: 'gemini-3.5-flash-lite',
    generateText: async (req) => {
      calls.push({ systemInstruction: req.systemInstruction, prompt: req.prompt });
      return replyText;
    },
  };
  return { generator, calls };
}

describe('Match Q&A question classification and routing', () => {
  it('classifies greetings accurately and returns friendly non-AI responses with zero Gemini calls', async () => {
    const context = makeContext();
    const { generator, calls } = makeFakeGenerator('should never be called');

    for (const greeting of ['Hi', 'Hello!', 'Hey there', 'Good morning', 'How are you?', 'Thanks!', 'Bye']) {
      assert.equal(classifyQaQuestion(greeting, context), 'GREETING', `expected GREETING for "${greeting}"`);
      const trace: QaRequestTrace = {
        path: 'fallback',
        budget: 'skipped',
        model: null,
        geminiCalled: false,
        usedFallback: false,
        errorCode: null,
        httpStatus: null,
      };
      const res = await answerMatchQuestion({
        question: greeting,
        context,
        aiGenerator: generator,
        trace,
      });
      assert.equal(res.source, 'fallback');
      assert.equal(trace.category, 'GREETING');
      assert.equal(trace.geminiCalled, false);
      assert.equal(trace.budget, 'skipped');
      assert.doesNotMatch(res.answer, /cannot be determined/i);
      assert.ok(res.answer.length > 5);
    }
    assert.equal(calls.length, 0);
  });

  it('does not swallow compound questions or player names containing greeting substrings', () => {
    const context = makeContext({ strikerName: 'Rohit Verma', bowlerName: 'D. Roy' });
    assert.equal(classifyQaQuestion('Hi, who is batting?', context), 'MATCH_FACTUAL');
    assert.equal(classifyQaQuestion('Hello what is the current score?', context), 'MATCH_FACTUAL');
    assert.equal(classifyQaQuestion('How many runs has Rohit scored?', context), 'MATCH_FACTUAL');
    assert.equal(classifyQaQuestion('What is hit wicket?', context), 'CRICKET_GENERAL');
    assert.equal(classifyQaQuestion('Hey, what is LBW?', context), 'CRICKET_GENERAL');
  });

  it('answers live match factual questions deterministically with zero Gemini calls', async () => {
    const context = makeContext();
    const { generator, calls } = makeFakeGenerator('should never be called');

    const cases: Array<[string, RegExp]> = [
      ['Who is batting?', /L\. Brooks.*E\. Hayes/i],
      ['Who is bowling?', /D\. Nair/i],
      ['What is the current score?', /112\/3/],
      ['How many overs have been completed?', /13\.0 of 20 overs/i],
      ['Who scored the most runs?', /L\. Brooks.*54 run/i],
      ['How many wickets have fallen?', /3 wicket/i],
      ['What happened in the last over?', /Over 13.*8 run\(s\) and 1 wicket\(s\)/i],
      ['Who took the last wicket?', /D\. Nair/i],
      ['How many runs are needed to win?', /63 run\(s\) from 42 legal ball/i],
      ['What is the current run rate?', /8\.62/],
      ['What is the required run rate?', /9\.00/],
    ];

    for (const [question, pattern] of cases) {
      assert.equal(classifyQaQuestion(question, context), 'MATCH_FACTUAL', `expected MATCH_FACTUAL for "${question}"`);
      const res = await answerMatchQuestion({
        question,
        context,
        aiGenerator: generator,
      });
      assert.equal(res.source, 'fallback');
      assert.match(res.answer, pattern, `unexpected answer for "${question}": ${res.answer}`);
      assert.equal(answerQuestionDeterministically(question, context) !== null, true);
    }
    assert.equal(calls.length, 0);
  });

  it('routes general cricket rules questions to Gemini with general cricket instructions (not match-data refusal)', async () => {
    const context = makeContext();
    const { generator, calls } = makeFakeGenerator(
      'LBW stands for Leg Before Wicket. A batter is out LBW when the ball strikes the body in line without hitting the bat and would have hit the stumps.',
    );

    for (const q of [
      'What is LBW?',
      'What is a no-ball?',
      'What is a powerplay?',
      'What is the difference between ODI, T20, and Test cricket?',
      'What is DLS?',
      'What is a hat-trick?',
    ]) {
      assert.equal(classifyQaQuestion(q, context), 'CRICKET_GENERAL', `expected CRICKET_GENERAL for "${q}"`);
    }

    const trace: QaRequestTrace = {
      path: 'fallback',
      budget: 'skipped',
      model: null,
      geminiCalled: false,
      usedFallback: false,
      errorCode: null,
      httpStatus: null,
    };
    const res = await answerMatchQuestion({
      question: 'What is LBW?',
      context,
      aiGenerator: generator,
      trace,
    });

    assert.equal(res.source, 'gemini');
    assert.equal(trace.category, 'CRICKET_GENERAL');
    assert.equal(trace.geminiCalled, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].systemInstruction, CRICKET_GENERAL_SYSTEM_INSTRUCTION);
    assert.doesNotMatch(calls[0].prompt, /MATCH_DATA:/);
    assert.match(res.answer, /Leg Before Wicket/i);
  });

  it('never says "cannot be determined from the available match data" if Gemini is unavailable for a general cricket question', async () => {
    const context = makeContext();
    const res = await answerMatchQuestion({
      question: 'What is a maiden over?',
      context,
      aiGenerator: null,
    });
    assert.equal(res.source, 'fallback');
    assert.doesNotMatch(res.answer, /cannot be determined/i);
    assert.match(res.answer, /general cricket/i);
  });

  it('routes match analysis questions to Gemini with grounded match context', async () => {
    const context = makeContext();
    const { generator, calls } = makeFakeGenerator(
      'Coastal Titans are slightly behind because they need 9.00 runs per over, though L. Brooks on 54 keeps the chase alive.',
    );

    for (const q of [
      'Why is this team in a strong position?',
      'Is the current run rate good?',
      'What should the batting team aim for?',
      'How has the bowling team performed?',
      'What are the key turning points?',
    ]) {
      assert.equal(classifyQaQuestion(q, context), 'MATCH_ANALYSIS', `expected MATCH_ANALYSIS for "${q}"`);
    }

    const res = await answerMatchQuestion({
      question: 'Is the current run rate good?',
      context,
      aiGenerator: generator,
    });

    assert.equal(res.source, 'gemini');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].systemInstruction, MATCH_QA_SYSTEM_INSTRUCTION);
    assert.match(calls[0].prompt, /MATCH_DATA:/);
    assert.match(calls[0].prompt, /Coastal Titans/);
  });

  it('politely redirects out-of-scope questions with zero Gemini calls', async () => {
    const context = makeContext();
    const { generator, calls } = makeFakeGenerator('should never be called');

    for (const q of [
      'What is the weather tomorrow?',
      'Give me a pasta recipe',
      'Write a python script to sort a list',
      'Who won the basketball game?',
    ]) {
      assert.equal(classifyQaQuestion(q, context), 'OUT_OF_SCOPE', `expected OUT_OF_SCOPE for "${q}"`);
      const res = await answerMatchQuestion({
        question: q,
        context,
        aiGenerator: generator,
      });
      assert.equal(res.source, 'fallback');
      assert.match(res.answer, /mainly here to help with cricket/i);
    }
    assert.equal(calls.length, 0);
  });
});
