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
import type { ServerEnv } from '../server/config/env.ts';
import {
  answerMatchQuestion,
  answerQuestionDeterministically,
  buildGeminiGenerationConfig,
  classifyAiError,
  QaRateLimiter,
} from '../server/services/ai/index.ts';
import type { AiTextGenerator, MatchQaContext, QaRequestTrace } from '../server/services/ai/index.ts';
import type { MatchQaResponse, MatchSnapshot } from '../shared/contracts.ts';

function makeEnv(overrides: Partial<ServerEnv> = {}): ServerEnv {
  return {
    port: 0,
    nodeEnv: 'test',
    appUrl: undefined,
    databaseUrl: undefined,
    databaseSsl: false,
    databaseSslCa: undefined,
    databaseSslCaPath: undefined,
    databaseSslRejectUnauthorized: true,
    redisUrl: undefined,
    jwtSecret: 'qa-root-cause-test-secret-minimum-32-chars!!',
    jwtExpiresIn: '1h',
    geminiApiKey: 'mock-key',
    geminiModel: 'gemini-helium',
    geminiCommentaryModel: 'gemini-3.5-flash-lite',
    geminiCommentaryFallbackModels: [],
    geminiQaModel: 'gemini-helium',
    geminiQaFallbackModels: ['gemini-3.5-flash-lite'],
    aiPolicy: {
      commentaryEnabled: true,
      overSummariesEnabled: false,
      maxCommentaryPerMatch: 30,
      maxQaPerMatch: 15,
      maxDailyRequests: 150,
      maxDailyCommentaryRequests: 100,
      maxDailyQaRequests: 50,
      minIntervalMs: 10_000,
      commentaryMaxOutputTokens: 96,
      qaMaxOutputTokens: 256,
      maxFallbackAttempts: 2,
    },
    demoMatchId: 'demo-qa',
    ...overrides,
  };
}

function makeSnapshot(): MatchSnapshot {
  const now = '2026-12-27T00:00:00.000Z';
  return {
    id: 'demo-qa',
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live',
    teamHome: 'Royal Strikers',
    teamAway: 'Coastal Titans',
    formatOvers: 20,
    currentInnings: 2,
    battingTeam: 'Coastal Titans',
    bowlingTeam: 'Royal Strikers',
    runs: 120,
    wickets: 3,
    legalBalls: 72,
    oversDisplay: '12.0',
    runRate: 10,
    targetRuns: 181,
    seq: 72,
    strikerName: 'R. Verma',
    nonStrikerName: 'K. Nair',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeContext(): MatchQaContext {
  return {
    match: makeSnapshot(),
    totalBallsRecorded: 72,
    batters: [
      { name: 'P. Roy', runs: 42, balls: 28, fours: 5, sixes: 1, isOut: true },
      { name: 'R. Verma', runs: 31, balls: 22, fours: 3, sixes: 1, isOut: false },
    ],
    bowlers: [{ name: 'M. Patel', legalBalls: 18, runsConceded: 24, wickets: 2 }],
    lastWicket: null,
    recentDeliveries: [],
  };
}

function makeFakePool(options: {
  failContextDb?: boolean;
  failBudgetDb?: boolean;
}) {
  const userRow = {
    id: 'user-qa-1234',
    email: 'fan@example.com',
    name: 'Test Fan',
    role: 'fan' as const,
    created_at: '2026-12-27T00:00:00.000Z',
    updated_at: '2026-12-27T00:00:00.000Z',
  };
  const matchRow = {
    id: 'demo-qa',
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live' as const,
    team_home: 'Royal Strikers',
    team_away: 'Coastal Titans',
    format_overs: 20,
    current_innings: 2 as const,
    batting_team: 'Coastal Titans',
    bowling_team: 'Royal Strikers',
    runs: 120,
    wickets: 3,
    legal_balls: 72,
    target_runs: 181,
    last_seq: 72,
    result_summary: null,
    state_json: {
      homeLineup: ['P. Roy', 'A. Sharma', 'S. Gill', 'N. Joshi', 'D. Iyer', 'T. Khan', 'M. Patel'],
      awayLineup: ['R. Verma', 'K. Nair', 'V. Rao', 'H. Singh', 'L. Das', 'J. Kumar', 'B. Sen'],
      strikerIndex: 0,
      nonStrikerIndex: 1,
      nextBatterIndex: 2,
      bowlerIndex: 6,
      innings1Summary: null,
    },
    created_at: '2026-12-27T00:00:00.000Z',
    updated_at: '2026-12-27T00:00:00.000Z',
  };
  const logs: Array<{ id: number; model: string; status: string; is_fallback: boolean }> = [];
  let nextId = 1;

  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
      return { rows: [userRow], rowCount: 1 };
    }
    if (sql.includes('FROM matches') && sql.includes('WHERE id = $1')) {
      if (options.failContextDb) {
        throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
      }
      return { rows: [matchRow], rowCount: 1 };
    }
    if (sql.includes('FROM deliveries')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('ai_request_log') || sql.includes('ai_fallback_daily')) {
      if (options.failBudgetDb) {
        throw Object.assign(new Error('budget connection refused'), { code: 'ECONNREFUSED' });
      }
      if (sql.includes('SELECT COUNT(*)::int AS count')) {
        return { rows: [{ count: logs.length }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO ai_request_log')) {
        const row = {
          id: nextId++,
          model: String(params[5]),
          status: 'reserved',
          is_fallback: Boolean(params[6]),
        };
        logs.push(row);
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (sql.includes('UPDATE ai_request_log')) {
        const target = logs.find((l) => l.id === Number(params[0]));
        if (target) target.status = String(params[1]);
        return { rows: [], rowCount: target ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    logs,
    pool: {
      query,
      connect: async () => ({ query, release: () => undefined }),
    } as unknown as pg.Pool,
  };
}

describe('Match Q&A root-cause regressions', () => {
  it('builds model-safe generation_config (avoids minimal thinking hang/400 and thought-token starvation)', () => {
    const flashLite = buildGeminiGenerationConfig('gemini-3.5-flash-lite', 256);
    assert.deepEqual(flashLite, { thinking_level: 'minimal', max_output_tokens: 256 });

    const helium = buildGeminiGenerationConfig('gemini-helium', 256);
    assert.equal(helium, undefined);

    const heliumLarge = buildGeminiGenerationConfig('gemini-helium', 1024);
    assert.deepEqual(heliumLarge, { max_output_tokens: 1024 });

    const hydrogen = buildGeminiGenerationConfig('gemini-4-hydrogen', 256);
    assert.equal(hydrogen, undefined);
  });

  it('defaults GEMINI_QA_MODEL to gemini-3.5-flash-lite and GEMINI_QA_FALLBACK_MODELS to Flash-Lite fallbacks when unset', () => {
    const defaults = loadServerEnv({});
    assert.equal(defaults.geminiQaModel, 'gemini-3.5-flash-lite');
    assert.deepEqual(defaults.geminiQaFallbackModels, [
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
    ]);

    const samePrimary = loadServerEnv({ GEMINI_QA_MODEL: 'gemini-3.1-flash-lite' });
    assert.deepEqual(samePrimary.geminiQaFallbackModels, ['gemini-flash-lite-latest']);

    const explicit = loadServerEnv({
      GEMINI_QA_MODEL: 'gemini-helium',
      GEMINI_QA_FALLBACK_MODELS: 'custom-fb-1',
    });
    assert.deepEqual(explicit.geminiQaFallbackModels, ['custom-fb-1']);
  });

  it('matches batter names on word boundaries so team names like Royal do not hijack custom questions', () => {
    const ctx = makeContext();
    assert.equal(
      answerQuestionDeterministically('How did Royal Strikers perform so far?', ctx),
      null,
    );
    assert.equal(
      answerQuestionDeterministically('Summarize how close the chase was in one sentence.', ctx),
      null,
    );
    assert.ok(answerQuestionDeterministically('Runs needed to win?', ctx)?.includes('target of 181'));
    assert.ok(answerQuestionDeterministically('What is the target?', ctx)?.includes('target of 181'));
    const batterAnswer = answerQuestionDeterministically('How did Roy perform so far?', ctx);
    assert.ok(batterAnswer?.includes('P. Roy'));
    assert.ok(batterAnswer?.includes('42 run(s)'));
  });

  it('classifies APIConnectionTimeoutError and preserves safe httpStatus on AI errors', () => {
    const timeoutErr = Object.assign(new Error('Request timed out'), {
      name: 'APIConnectionTimeoutError',
    });
    const classifiedTimeout = classifyAiError(timeoutErr);
    assert.equal(classifiedTimeout.code, 'AI_TIMEOUT');
    assert.equal(classifiedTimeout.status, 'timeout');
    assert.equal(classifiedTimeout.retryable, true);

    const authErr = classifyAiError(Object.assign(new Error('forbidden'), { status: 403 }));
    assert.equal(authErr.httpStatus, 403);
    assert.equal(authErr.retryable, false);

    const rateErr = classifyAiError(Object.assign(new Error('rate limit'), { status: 429 }));
    assert.equal(rateErr.httpStatus, 429);
    assert.equal(rateErr.retryable, true);

    const overloadErr = classifyAiError(Object.assign(new Error('overloaded'), { status: 503 }));
    assert.equal(overloadErr.httpStatus, 503);
    assert.equal(overloadErr.retryable, true);
  });

  it('fails over from gemini-helium 503/timeout to gemini-3.5-flash-lite and records safe trace', async () => {
    const fake = makeFakePool({});
    const env = makeEnv();
    const called: string[] = [];

    const app = createApp({
      env,
      pool: fake.pool,
      qaRateLimiter: new QaRateLimiter({ maxRequests: 10, windowMs: 30_000 }),
      resolveQaGenerator: (model): AiTextGenerator => ({
        model,
        generateText: async () => 'Coastal Titans are 120/3 needing 61 more runs.',
        generateTextWithUsage: async () => {
          called.push(model);
          if (model === 'gemini-helium') {
            throw Object.assign(new Error('503 high demand'), { status: 503 });
          }
          return {
            text: 'Coastal Titans have scored 120/3 in 12.0 overs and need 61 more runs.',
            inputTokens: 320,
            outputTokens: 20,
            thoughtTokens: 0,
          };
        },
      }),
    });

    const server = createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const token = signAccessToken({ userId: 'user-qa-1234', role: 'fan' }, env);

    try {
      const res = await fetch(`${base}/api/matches/demo-qa/qa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question: 'How has the batting side performed so far?' }),
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('x-request-id'));
      const body = (await res.json()) as MatchQaResponse;
      assert.equal(body.source, 'gemini');
      assert.equal(body.groundedSeq, 72);
      assert.match(body.answer, /120\/3/);
      assert.deepEqual(called, ['gemini-helium', 'gemini-3.5-flash-lite']);
      assert.equal(fake.logs.length, 2);
      assert.equal(fake.logs[0]?.is_fallback, false);
      assert.equal(fake.logs[0]?.status, 'failed');
      assert.equal(fake.logs[1]?.is_fallback, true);
      assert.equal(fake.logs[1]?.status, 'succeeded');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  it('handles DB context failure with safe 500 and budget DB failure with honest fallback', async () => {
    const ctxFail = makeFakePool({ failContextDb: true });
    const env = makeEnv();
    const appCtx = createApp({
      env,
      pool: ctxFail.pool,
      qaRateLimiter: new QaRateLimiter({ maxRequests: 10, windowMs: 30_000 }),
    });
    const srvCtx = createServer(appCtx);
    await new Promise<void>((r) => srvCtx.listen(0, '127.0.0.1', r));
    const baseCtx = `http://127.0.0.1:${(srvCtx.address() as AddressInfo).port}`;
    const token = signAccessToken({ userId: 'user-qa-1234', role: 'fan' }, env);

    try {
      const res = await fetch(`${baseCtx}/api/matches/demo-qa/qa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question: 'How has the batting side performed so far?' }),
      });
      assert.equal(res.status, 500);
      assert.ok(res.headers.get('x-request-id'));
      const text = await res.text();
      assert.equal(text.includes('127.0.0.1:5432'), false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        srvCtx.close((err) => (err ? reject(err) : resolve())),
      );
    }

    const budgetFail = makeFakePool({ failBudgetDb: true });
    const trace: QaRequestTrace = {
      path: 'fallback',
      budget: 'skipped',
      model: null,
      geminiCalled: false,
      usedFallback: false,
      errorCode: null,
      httpStatus: null,
    };
    let called = 0;
    const answer = await answerMatchQuestion({
      question: 'How has the batting side performed so far?',
      context: makeContext(),
      aiGenerator: null,
      modelRoute: {
        primaryModel: 'gemini-helium',
        fallbackModels: ['gemini-3.5-flash-lite'],
        maxFallbackAttempts: 1,
      },
      resolveGenerator: (model) => ({
        model,
        generateText: async () => {
          called += 1;
          return 'Should never run without budget reservation.';
        },
      }),
      pool: budgetFail.pool,
      policy: env.aiPolicy,
      trace,
    });
    assert.equal(answer.source, 'fallback');
    assert.equal(called, 0);
    assert.equal(trace.budget, 'unavailable');
    assert.equal(trace.geminiCalled, false);
    assert.match(answer.answer, /temporarily unavailable/i);
  });

  it('propagates valid X-Request-Id, skips AI budget for non-Gemini categories, rejects unauth, and falls back on Gemini 503', async () => {
    const fake = makeFakePool({});
    const env = makeEnv({
      geminiQaModel: 'gemini-3.5-flash-lite',
      geminiQaFallbackModels: ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest'],
    });
    const calledModels: string[] = [];

    const app = createApp({
      env,
      pool: fake.pool,
      qaRateLimiter: new QaRateLimiter({ maxRequests: 20, windowMs: 30_000 }),
      resolveQaGenerator: (model): AiTextGenerator => ({
        model,
        generateText: async () => {
          throw Object.assign(new Error('503 temporary overload'), { status: 503 });
        },
        generateTextWithUsage: async () => {
          calledModels.push(model);
          throw Object.assign(new Error('503 temporary overload'), { status: 503 });
        },
      }),
    });

    const server = createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const token = signAccessToken({ userId: 'user-qa-1234', role: 'fan' }, env);

    try {
      const unauth = await fetch(`${base}/api/matches/demo-qa/qa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-unauth-1',
        },
        body: JSON.stringify({ question: 'Hi' }),
      });
      assert.equal(unauth.status, 401);
      assert.equal(unauth.headers.get('x-request-id'), 'req-unauth-1');

      const badHeader = await fetch(`${base}/api/matches/demo-qa/qa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Request-Id': 'bad id!!',
        },
        body: JSON.stringify({ question: 'Hi' }),
      });
      assert.equal(badHeader.status, 200);
      const replacedId = badHeader.headers.get('x-request-id');
      assert.ok(replacedId && replacedId !== 'bad id!!');

      for (const [reqId, question, pattern] of [
        ['req-greet-01', 'Hi', /live match stats/i],
        ['req-fact-001', 'What is the current score?', /120\/3/],
        ['req-scope-01', 'What is the weather tomorrow?', /mainly here to help with cricket/i],
      ] as const) {
        const res = await fetch(`${base}/api/matches/demo-qa/qa`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Request-Id': reqId,
          },
          body: JSON.stringify({ question }),
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-request-id'), reqId);
        const body = (await res.json()) as MatchQaResponse;
        assert.equal(body.source, 'fallback');
        assert.match(body.answer, pattern);
      }

      assert.equal(fake.logs.length, 0);
      assert.equal(calledModels.length, 0);

      const general = await fetch(`${base}/api/matches/demo-qa/qa`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Request-Id': 'req-gen-0001',
        },
        body: JSON.stringify({ question: 'What is LBW?' }),
      });
      assert.equal(general.status, 200);
      assert.equal(general.headers.get('x-request-id'), 'req-gen-0001');
      const genBody = (await general.json()) as MatchQaResponse;
      assert.equal(genBody.source, 'fallback');
      assert.doesNotMatch(genBody.answer, /cannot be determined/i);
      assert.match(genBody.answer, /general cricket/i);
      assert.ok(calledModels.length >= 2);
      assert.equal(calledModels[0], 'gemini-3.5-flash-lite');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
