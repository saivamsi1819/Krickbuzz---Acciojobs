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
import {
  loadServerEnv,
  parseGeminiFallbackModelList,
  parseGeminiModelId,
} from '../server/config/env.ts';
import type { AiPolicyConfig, ServerEnv } from '../server/config/env.ts';
import {
  AiModelAvailabilityTracker,
  answerMatchQuestion,
  buildModelCandidateSequence,
  classifyAiError,
  executeWithModelFallback,
  GEMINI_SDK_RETRY_CONFIG,
  generateBudgetedAiCommentaryUpgrade,
  getAiUsageStatus,
  getMatchQaContext,
  QaRateLimiter,
  saveDeliveryCommentary,
  upgradeDeliveryCommentaryToGemini,
} from '../server/services/ai/index.ts';
import type { AiTextGenerator } from '../server/services/ai/index.ts';
import type {
  AiUsageStatusResponse,
  CommentaryRecord,
  DeliveryRecord,
  MatchSnapshot,
  MatchStatus,
} from '../shared/contracts.ts';

function makePolicy(overrides: Partial<AiPolicyConfig> = {}): AiPolicyConfig {
  return {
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
    ...overrides,
  };
}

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
    jwtSecret: 'fallback-router-test-secret-minimum-32-chars!!',
    jwtExpiresIn: '1h',
    geminiApiKey: 'mock-key-never-real',
    geminiModel: 'gemini-helium',
    geminiCommentaryModel: 'comm-primary',
    geminiCommentaryFallbackModels: ['comm-fb-1', 'comm-fb-2'],
    geminiQaModel: 'qa-primary',
    geminiQaFallbackModels: ['qa-fb-1', 'qa-fb-2'],
    aiPolicy: makePolicy(),
    demoMatchId: 'demo-fb',
    ...overrides,
  };
}

interface FakeLogRow {
  id: number;
  usage_date: string;
  match_id: string | null;
  feature: 'commentary' | 'qa';
  event_key: string | null;
  event_type: string | null;
  model: string;
  status: 'reserved' | 'succeeded' | 'failed' | 'timeout' | 'quota_error';
  is_fallback: boolean;
  attempt_number: number;
  input_tokens: number | null;
  output_tokens: number | null;
  thought_tokens: number | null;
  latency_ms: number | null;
  error_code: string | null;
  created_at: string;
}

interface FakeMatchRow {
  id: string;
  title: string;
  status: MatchStatus;
  team_home: string;
  team_away: string;
  format_overs: number;
  current_innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  target_runs: number | null;
  last_seq: number;
  result_summary: string | null;
  state_json: {
    homeLineup: string[];
    awayLineup: string[];
    strikerIndex: number;
    nonStrikerIndex: number;
    nextBatterIndex: number;
    bowlerIndex: number;
    innings1Summary: null;
  };
  created_at: string;
  updated_at: string;
}

function makeMatchRow(id = 'match-fb'): FakeMatchRow {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id,
    title: 'Royal Strikers vs Coastal Titans',
    status: 'live',
    team_home: 'Royal Strikers',
    team_away: 'Coastal Titans',
    format_overs: 20,
    current_innings: 2,
    batting_team: 'Coastal Titans',
    bowling_team: 'Royal Strikers',
    runs: 120,
    wickets: 3,
    legal_balls: 72,
    target_runs: 180,
    last_seq: 12,
    result_summary: null,
    state_json: {
      homeLineup: ['A. Sharma', 'S. Gill', 'P. Roy', 'N. Joshi', 'D. Iyer', 'T. Khan', 'M. Patel'],
      awayLineup: ['R. Verma', 'K. Nair', 'V. Rao', 'H. Singh', 'L. Das', 'J. Kumar', 'B. Sen'],
      strikerIndex: 0,
      nonStrikerIndex: 1,
      nextBatterIndex: 2,
      bowlerIndex: 6,
      innings1Summary: null,
    },
    created_at: now,
    updated_at: now,
  };
}

function makeSnapshot(id = 'match-fb'): MatchSnapshot {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id,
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
    runRate: 10.0,
    targetRuns: 180,
    seq: 12,
    strikerName: 'R. Verma',
    nonStrikerName: 'K. Nair',
    bowlerName: 'M. Patel',
    resultSummary: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeBall(seq = 12): DeliveryRecord {
  return {
    id: seq,
    matchId: 'match-fb',
    seq,
    innings: 2,
    overNumber: 11,
    ballInOver: 6,
    isLegal: true,
    batterName: 'R. Verma',
    bowlerName: 'M. Patel',
    batterRuns: 6,
    extraType: null,
    extraRuns: 0,
    totalRuns: 6,
    isWicket: false,
    wicketType: null,
    shortSummary: 'M. Patel to R. Verma: SIX!',
    createdAt: '2026-12-26T10:00:00.000Z',
  };
}

/** Serialized fake PostgreSQL pool mirroring advisory-lock + partial-unique-index semantics. */
function createFakeRouterPool(options?: {
  users?: Array<{ id: string; email: string; name: string; role: 'fan' | 'admin'; created_at: string; updated_at: string }>;
  matches?: FakeMatchRow[];
}) {
  const users = [...(options?.users ?? [])];
  const matches = [...(options?.matches ?? [])];
  const logs: FakeLogRow[] = [];
  const commentary: Array<{
    id: number;
    match_id: string;
    seq: number;
    commentary: string;
    source: CommentaryRecord['source'];
    model: string | null;
    created_at: string;
  }> = [];
  const fallbacks = new Map<string, number>();
  let nextLogId = 1;
  let nextCommId = 1;
  let lockChain: Promise<void> = Promise.resolve();

  const runQuery = async (sql: string, params: unknown[] = []) => {
    const q = sql.trim();

    if (q.includes('FROM users') && q.includes('WHERE id = $1')) {
      const user = users.find((u) => u.id === params[0]);
      return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
    }
    if (q.includes('SELECT EXISTS (SELECT 1 FROM matches WHERE id = $1)')) {
      return { rows: [{ exists: matches.some((m) => m.id === params[0]) }], rowCount: 1 };
    }
    if (q.includes('FROM matches') && q.includes('WHERE id = $1')) {
      const match = matches.find((m) => m.id === params[0]);
      return { rows: match ? [match] : [], rowCount: match ? 1 : 0 };
    }
    if (q.includes('FROM deliveries') && q.includes('WHERE match_id = $1')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes('INSERT INTO delivery_commentary')) {
      const [matchId, seq, text, source, model] = params as [string, number, string, CommentaryRecord['source'], string | null];
      if (commentary.some((c) => c.match_id === matchId && c.seq === Number(seq))) {
        return { rows: [], rowCount: 0 };
      }
      const row = {
        id: nextCommId++,
        match_id: matchId,
        seq: Number(seq),
        commentary: text,
        source,
        model,
        created_at: new Date().toISOString(),
      };
      commentary.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (q.includes('UPDATE delivery_commentary')) {
      const [matchId, seq, text, model] = params as [string, number, string, string];
      const row = commentary.find((c) => c.match_id === matchId && c.seq === Number(seq) && c.source === 'fallback');
      if (!row) return { rows: [], rowCount: 0 };
      row.commentary = text;
      row.source = 'gemini';
      row.model = model;
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (q.includes('SELECT EXISTS (SELECT 1 FROM ai_request_log WHERE event_key = $1)')) {
      return { rows: [{ exists: logs.some((l) => l.event_key === params[0]) }], rowCount: 1 };
    }
    if (q.includes('GROUP BY model, status, is_fallback')) {
      const grouped = new Map<string, { model: string; status: FakeLogRow['status']; is_fallback: boolean; cnt: number }>();
      for (const l of logs) {
        if (l.usage_date !== params[0]) continue;
        const k = `${l.model}|${l.status}|${l.is_fallback}`;
        const cur = grouped.get(k) ?? { model: l.model, status: l.status, is_fallback: l.is_fallback, cnt: 0 };
        cur.cnt += 1;
        grouped.set(k, cur);
      }
      const rows = [...grouped.values()];
      return { rows, rowCount: rows.length };
    }
    if (q.includes('GROUP BY feature, status')) {
      const grouped = new Map<string, { feature: 'commentary' | 'qa'; status: FakeLogRow['status']; cnt: number; input_tokens: number; output_tokens: number; thought_tokens: number }>();
      for (const l of logs) {
        if (l.usage_date !== params[0]) continue;
        const k = `${l.feature}|${l.status}`;
        const cur = grouped.get(k) ?? { feature: l.feature, status: l.status, cnt: 0, input_tokens: 0, output_tokens: 0, thought_tokens: 0 };
        cur.cnt += 1;
        cur.input_tokens += l.input_tokens ?? 0;
        cur.output_tokens += l.output_tokens ?? 0;
        cur.thought_tokens += l.thought_tokens ?? 0;
        grouped.set(k, cur);
      }
      const rows = [...grouped.values()];
      return { rows, rowCount: rows.length };
    }
    if (q.includes('WHERE match_id = $1') && q.includes('GROUP BY feature')) {
      const grouped = new Map<string, number>();
      for (const l of logs) {
        if (l.match_id !== params[0]) continue;
        grouped.set(l.feature, (grouped.get(l.feature) ?? 0) + 1);
      }
      const rows = [...grouped.entries()].map(([feature, cnt]) => ({ feature, cnt }));
      return { rows, rowCount: rows.length };
    }
    if (q.includes("feature = 'commentary'") && q.includes('ORDER BY created_at DESC')) {
      const last = logs
        .filter((l) => l.usage_date === params[0] && l.feature === 'commentary')
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];
      return { rows: last ? [{ created_at: last.created_at }] : [], rowCount: last ? 1 : 0 };
    }
    if (q.includes('WHERE usage_date = $1::date AND feature = $2')) {
      return { rows: [{ count: logs.filter((l) => l.usage_date === params[0] && l.feature === params[1]).length }], rowCount: 1 };
    }
    if (q.includes('WHERE usage_date = $1::date')) {
      if (q.includes('FROM ai_fallback_daily')) {
        const grouped = new Map<string, number>();
        for (const [key, cnt] of fallbacks.entries()) {
          const [date, , , reason] = key.split('|');
          if (date !== params[0]) continue;
          grouped.set(reason, (grouped.get(reason) ?? 0) + cnt);
        }
        const rows = [...grouped.entries()].map(([reason, cnt]) => ({ reason, cnt }));
        return { rows, rowCount: rows.length };
      }
      return { rows: [{ count: logs.filter((l) => l.usage_date === params[0]).length }], rowCount: 1 };
    }
    if (q.includes('WHERE match_id = $1 AND feature = $2')) {
      return { rows: [{ count: logs.filter((l) => l.match_id === params[0] && l.feature === params[1]).length }], rowCount: 1 };
    }
    if (q.includes('INSERT INTO ai_request_log')) {
      const eventKey = params[3] ? String(params[3]) : null;
      if (eventKey && logs.some((l) => l.event_key === eventKey)) {
        return { rows: [], rowCount: 0 };
      }
      const row: FakeLogRow = {
        id: nextLogId++,
        usage_date: String(params[0]),
        match_id: params[1] ? String(params[1]) : null,
        feature: params[2] as 'commentary' | 'qa',
        event_key: eventKey,
        event_type: params[4] ? String(params[4]) : null,
        model: String(params[5]),
        status: 'reserved',
        is_fallback: Boolean(params[6]),
        attempt_number: Number(params[7] ?? 0),
        input_tokens: null,
        output_tokens: null,
        thought_tokens: null,
        latency_ms: null,
        error_code: null,
        created_at: String(params[8]),
      };
      logs.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (q.includes('UPDATE ai_request_log')) {
      const target = logs.find((l) => l.id === Number(params[0]));
      if (target) {
        target.status = params[1] as FakeLogRow['status'];
        target.input_tokens = params[2] === null ? null : Number(params[2]);
        target.output_tokens = params[3] === null ? null : Number(params[3]);
        target.thought_tokens = params[4] === null ? null : Number(params[4]);
        target.latency_ms = params[5] === null ? null : Number(params[5]);
        target.error_code = params[6] === null ? null : String(params[6]);
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (q.includes('INSERT INTO ai_fallback_daily')) {
      const key = `${params[0]}|${params[1]}|${params[2]}|${params[3]}`;
      fallbacks.set(key, (fallbacks.get(key) ?? 0) + 1);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL in router test pool: ${q}`);
  };

  const pool = {
    query: runQuery,
    connect: async () => {
      let releaseLock: (() => void) | null = null;
      return {
        query: async (sql: string, params: unknown[] = []) => {
          const q = sql.trim();
          if (q === 'BEGIN') return { rows: [], rowCount: 0 };
          if (q.includes('pg_advisory_xact_lock')) {
            const prev = lockChain;
            let nextResolve!: () => void;
            lockChain = new Promise<void>((r) => {
              nextResolve = r;
            });
            await prev;
            releaseLock = nextResolve;
            return { rows: [], rowCount: 0 };
          }
          if (q === 'COMMIT' || q === 'ROLLBACK') {
            const fn = releaseLock;
            releaseLock = null;
            fn?.();
            return { rows: [], rowCount: 0 };
          }
          return runQuery(sql, params);
        },
        release: () => {
          const fn = releaseLock;
          releaseLock = null;
          fn?.();
        },
      };
    },
  } as unknown as pg.Pool;

  return { pool, logs, commentary, fallbacks };
}

function makeMockGenerator(
  model: string,
  behavior: () => Promise<{ text: string; inputTokens?: number; outputTokens?: number }>,
): AiTextGenerator {
  return {
    model,
    generateText: async () => (await behavior()).text,
    generateTextWithUsage: async () => {
      const res = await behavior();
      return {
        text: res.text,
        inputTokens: res.inputTokens ?? 50,
        outputTokens: res.outputTokens ?? 12,
        thoughtTokens: 0,
      };
    },
  };
}

describe('Fallback Router: Environment validation & candidate sequencing', () => {
  it('parses primary and comma-separated fallback model variables, deduplicates, and rejects invalid configs', () => {
    const env = loadServerEnv({
      GEMINI_QA_MODEL: 'qa-primary',
      GEMINI_QA_FALLBACK_MODELS: ' qa-fb-1 , qa-primary , qa-fb-2 , qa-fb-1 , ',
      GEMINI_COMMENTARY_MODEL: 'comm-primary',
      GEMINI_COMMENTARY_FALLBACK_MODELS: 'comm-fb-1,comm-fb-2',
      AI_MAX_FALLBACK_ATTEMPTS: '2',
    });
    assert.equal(env.geminiQaModel, 'qa-primary');
    assert.deepEqual(env.geminiQaFallbackModels, ['qa-fb-1', 'qa-fb-2']);
    assert.equal(env.geminiCommentaryModel, 'comm-primary');
    assert.deepEqual(env.geminiCommentaryFallbackModels, ['comm-fb-1', 'comm-fb-2']);
    assert.equal(env.aiPolicy.maxFallbackAttempts, 2);

    // Reject comma-separated primary model list and unsafe characters
    assert.throws(() => parseGeminiModelId('model-a,model-b', 'GEMINI_QA_MODEL'));
    assert.throws(() => parseGeminiModelId('bad model/id', 'GEMINI_COMMENTARY_MODEL'));
    assert.throws(() => parseGeminiFallbackModelList('ok-model,bad$id', 'GEMINI_QA_FALLBACK_MODELS'));
    assert.throws(() => loadServerEnv({ AI_MAX_FALLBACK_ATTEMPTS: '99' }));

    // Candidate sequence honors maxFallbackAttempts cap
    assert.deepEqual(
      buildModelCandidateSequence({
        primaryModel: 'm0',
        fallbackModels: ['m1', 'm2', 'm3'],
        maxFallbackAttempts: 1,
      }),
      ['m0', 'm1'],
    );
  });

  it('classifies recoverable vs permanent errors strictly', () => {
    assert.equal(classifyAiError(Object.assign(new Error('NOT_FOUND'), { status: 404 })).retryable, true);
    assert.equal(classifyAiError(Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 })).retryable, true);
    assert.equal(classifyAiError(Object.assign(new Error('UNAVAILABLE'), { status: 503 })).retryable, true);
    assert.equal(classifyAiError(new Error('AI_TIMEOUT')).retryable, true);

    assert.equal(classifyAiError(Object.assign(new Error('API_KEY_INVALID'), { status: 401 })).retryable, false);
    assert.equal(classifyAiError(Object.assign(new Error('PERMISSION_DENIED'), { status: 403 })).retryable, false);
    assert.equal(classifyAiError(Object.assign(new Error('INVALID_ARGUMENT'), { status: 400 })).retryable, false);
    assert.equal(classifyAiError(new Error('AI_EMPTY_OUTPUT')).retryable, false);
  });
});

describe('Fallback Router: Sequential mocked failover, error gating & quota safety', () => {
  it('succeeds on primary model without calling any fallback', async () => {
    const fake = createFakeRouterPool();
    const called: string[] = [];
    const result = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1', 'f2'], maxFallbackAttempts: 2 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          called.push(m);
          return { text: 'Primary answer.' };
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.model, 'p0');
      assert.equal(result.usedFallback, false);
    }
    assert.deepEqual(called, ['p0']);
    assert.equal(fake.logs.length, 1);
    assert.equal(fake.logs[0]!.is_fallback, false);
  });

  it('falls back sequentially on model unavailable (404), rate limit (429), timeout, and succeeds on fallback', async () => {
    const fake = createFakeRouterPool();
    const called: string[] = [];
    const diagnostics: string[] = [];

    const result = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1', 'f2', 'f3'], maxFallbackAttempts: 2 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          called.push(m);
          if (m === 'p0') throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
          if (m === 'f1') throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
          return { text: 'Recovered on f2.' };
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
      onDiagnostic: (msg) => diagnostics.push(msg),
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.model, 'f2');
      assert.equal(result.usedFallback, true);
    }
    assert.deepEqual(called, ['p0', 'f1', 'f2']);
    assert.equal(fake.logs.length, 3);
    assert.equal(fake.logs[0]!.status, 'failed');
    assert.equal(fake.logs[1]!.status, 'quota_error');
    assert.equal(fake.logs[2]!.status, 'succeeded');
    assert.equal(fake.logs[2]!.is_fallback, true);
    assert.ok(diagnostics.some((d) => d.includes('fallback_succeeded')));

    // Timeout triggers fallback too
    const tCalled: string[] = [];
    const timeoutRes = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1'], maxFallbackAttempts: 1 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          tCalled.push(m);
          if (m === 'p0') throw new Error('AI_TIMEOUT');
          return { text: 'Timeout recovered.' };
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(timeoutRes.ok, true);
    assert.deepEqual(tCalled, ['p0', 'f1']);
  });

  it('stops immediately on invalid API key (401/403) and returns failure when all models fail', async () => {
    const fake = createFakeRouterPool();
    const authCalled: string[] = [];
    const authRes = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1', 'f2'], maxFallbackAttempts: 2 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          authCalled.push(m);
          throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(authRes.ok, false);
    assert.deepEqual(authCalled, ['p0']);
    assert.equal(authRes.lastErrorCode, 'AUTH_ERROR');

    const allCalled: string[] = [];
    const allFailRes = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1', 'f2', 'f3'], maxFallbackAttempts: 2 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          allCalled.push(m);
          throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(allFailRes.ok, false);
    // Bounded to primary + 2 fallbacks (f3 is never attempted)
    assert.deepEqual(allCalled, ['p0', 'f1', 'f2']);
  });

  it('counts every fallback attempt against global, per-task, and per-match budgets and stops when exhausted', async () => {
    // Global budget = 2 -> primary consumes 1, fallback 1 consumes 1, fallback 2 blocked!
    const gFake = createFakeRouterPool();
    const gCalled: string[] = [];
    const gRes = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1', 'f2'], maxFallbackAttempts: 2 },
      pool: gFake.pool,
      policy: makePolicy({ maxDailyRequests: 2 }),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          gCalled.push(m);
          throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(gRes.ok, false);
    if (!gRes.ok) assert.equal(gRes.reason, 'budget_exhausted');
    assert.deepEqual(gCalled, ['p0', 'f1']);
    assert.equal(gFake.logs.length, 2);

    // Per-task budget = 1 -> primary fails, fallback blocked!
    const tFake = createFakeRouterPool();
    const tCalled: string[] = [];
    const tRes = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'm1',
      route: { primaryModel: 'p0', fallbackModels: ['f1'], maxFallbackAttempts: 1 },
      pool: tFake.pool,
      policy: makePolicy({ maxDailyQaRequests: 1 }),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          tCalled.push(m);
          throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(tRes.ok, false);
    if (!tRes.ok) assert.equal(tRes.reason, 'budget_exhausted');
    assert.deepEqual(tCalled, ['p0']);

    // Per-match budget = 1 -> primary fails, fallback blocked!
    const mFake = createFakeRouterPool();
    const mRes = await executeWithModelFallback({
      feature: 'commentary',
      matchId: 'm1',
      route: { primaryModel: 'c0', fallbackModels: ['c1'], maxFallbackAttempts: 1 },
      pool: mFake.pool,
      policy: makePolicy({ maxCommentaryPerMatch: 1 }),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
        }),
      request: { systemInstruction: 'sys', prompt: 'hi' },
      sanitizeText: (s) => s.trim(),
    });
    assert.equal(mRes.ok, false);
    if (!mRes.ok) assert.equal(mRes.reason, 'budget_exhausted');
    assert.equal(mFake.logs.length, 1);
  });

  it('prevents duplicate commentary rows on fallback upgrades and enforces shared multi-instance budget', async () => {
    const fake = createFakeRouterPool({ matches: [makeMatchRow('match-fb')] });
    const match = makeSnapshot('match-fb');
    const ball = makeBall(12);

    await saveDeliveryCommentary(fake.pool, {
      matchId: match.id,
      seq: ball.seq,
      commentary: 'Instant deterministic SIX.',
      source: 'fallback',
      model: null,
    });

    const route = { primaryModel: 'c0', fallbackModels: ['c1'], maxFallbackAttempts: 1 };
    const resolveGen = (m: string) =>
      makeMockGenerator(m, async () => {
        if (m === 'c0') throw Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 });
        return { text: 'Verma launches M. Patel over the rope for a towering six.' };
      });

    // Simulate two instances racing to upgrade the exact same delivery.
    const [r1, r2] = await Promise.all([
      generateBudgetedAiCommentaryUpgrade({
        pool: fake.pool,
        policy: makePolicy({ maxDailyRequests: 10 }),
        match,
        ball,
        aiGenerator: null,
        modelRoute: route,
        resolveGenerator: resolveGen,
        eventType: 'six',
        priority: 'standard',
      }),
      generateBudgetedAiCommentaryUpgrade({
        pool: fake.pool,
        policy: makePolicy({ maxDailyRequests: 10 }),
        match,
        ball,
        aiGenerator: null,
        modelRoute: route,
        resolveGenerator: resolveGen,
        eventType: 'six',
        priority: 'standard',
      }),
    ]);

    const successes = [r1, r2].filter((r) => r !== null);
    assert.equal(successes.length, 1);
    assert.equal(successes[0]!.model, 'c1');

    const upgraded = await upgradeDeliveryCommentaryToGemini(fake.pool, {
      matchId: match.id,
      seq: ball.seq,
      commentary: successes[0]!.commentary,
      model: successes[0]!.model!,
    });
    assert.ok(upgraded);
    assert.equal(fake.commentary.length, 1);
    assert.equal(fake.commentary[0]!.source, 'gemini');
    assert.equal(fake.commentary[0]!.model, 'c1');

    // Only 2 API rows total (c0 failed + c1 succeeded), zero duplicate attempts from instance 2.
    assert.equal(fake.logs.length, 2);

    // Multi-instance shared daily cap = 4 across 6 concurrent Q&A requests
    const multiFake = createFakeRouterPool({ matches: [makeMatchRow('match-fb')] });
    const ctx = await getMatchQaContext(multiFake.pool, 'match-fb');
    const qaRoute = { primaryModel: 'q0', fallbackModels: ['q1'], maxFallbackAttempts: 1 };
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        answerMatchQuestion({
          question: `What tactical plan helps side ${i + 1}?`,
          context: ctx,
          aiGenerator: null,
          modelRoute: qaRoute,
          resolveGenerator: (m) =>
            makeMockGenerator(m, async () => {
              if (m === 'q0') throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
              return { text: 'Tight yorkers at the death.' };
            }),
          pool: multiFake.pool,
          policy: makePolicy({ maxDailyRequests: 4, maxDailyQaRequests: 4, maxQaPerMatch: 4 }),
        }),
      ),
    );
    assert.equal(multiFake.logs.length, 4);
  });

  it('exposes per-model, fallback attempt, and failure diagnostics on admin-only GET /api/admin/ai/usage', async () => {
    const admin = {
      id: 'admin-1',
      email: 'admin@example.com',
      name: 'Admin',
      role: 'admin' as const,
      created_at: '2026-12-26T00:00:00Z',
      updated_at: '2026-12-26T00:00:00Z',
    };
    const fake = createFakeRouterPool({ users: [admin], matches: [makeMatchRow('match-fb')] });
    const env = makeEnv();
    const app = createApp({
      env,
      pool: fake.pool,
      qaRateLimiter: new QaRateLimiter({ maxRequests: 10, windowMs: 30_000 }),
      resolveQaGenerator: (m) =>
        makeMockGenerator(m, async () => {
          if (m === 'qa-primary') throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
          return { text: 'Grounded fallback model answer.' };
        }),
    });
    const server = createServer(app);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const adminToken = signAccessToken({ userId: admin.id, role: 'admin' }, env);

    try {
      const qaRes = await fetch(`${base}/api/matches/match-fb/qa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ question: 'How can the bowling unit slow down the scoring?' }),
      });
      assert.equal(qaRes.status, 200);
      const qaBody = (await qaRes.json()) as { answer: string; source: string; groundedSeq: number };
      assert.equal(qaBody.source, 'gemini');
      assert.equal(qaBody.groundedSeq, 12);

      const usageRes = await fetch(`${base}/api/admin/ai/usage?matchId=match-fb`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(usageRes.status, 200);
      const usage = (await usageRes.json()) as AiUsageStatusResponse;
      assert.equal(usage.today.totalRequests, 2);
      assert.equal(usage.today.fallbackAttempts, 1);
      assert.equal(usage.today.fallbackSucceeded, 1);
      assert.equal(usage.today.failedAttempts, 1);
      assert.deepEqual(usage.qaFallbackModels, ['qa-fb-1', 'qa-fb-2']);
      assert.ok(usage.today.byModel.some((m) => m.model === 'qa-primary' && m.failed === 1));
      assert.ok(usage.today.byModel.some((m) => m.model === 'qa-fb-1' && m.fallbackSucceeded === 1));
      assert.equal(usage.sdkRetryMode, 'disabled_per_attempt');
      assert.ok(Array.isArray(usage.modelAvailability));
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('disables hidden SDK retries so each budget reservation maps 1:1 to a single Gemini call', () => {
    assert.equal(GEMINI_SDK_RETRY_CONFIG.apiClientAttempts, 1);
    assert.equal(GEMINI_SDK_RETRY_CONFIG.interactionsRetry.strategy, 'none');
  });

  it('distinguishes hard daily quota exhaustion from transient rate limits and parses API Retry-After safely', () => {
    const hardDaily = classifyAiError(
      Object.assign(new Error('RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier'), {
        status: 429,
      }),
    );
    assert.equal(hardDaily.code, 'QUOTA_EXHAUSTED_HARD');
    assert.equal(hardDaily.quotaKind, 'hard_quota');
    assert.equal(hardDaily.status, 'quota_error');
    assert.equal(hardDaily.retryable, true);
    assert.equal(hardDaily.retryAfterMs, null);

    const transientRate = classifyAiError(
      Object.assign(new Error('RESOURCE_EXHAUSTED: too many requests per minute'), {
        status: 429,
      }),
    );
    assert.equal(transientRate.code, 'RESOURCE_EXHAUSTED');
    assert.equal(transientRate.quotaKind, 'rate_limit');
    assert.equal(transientRate.retryable, true);

    const overload = classifyAiError(
      Object.assign(new Error('UNAVAILABLE: model overloaded'), { status: 503 }),
    );
    assert.equal(overload.code, 'SERVICE_UNAVAILABLE');
    assert.equal(overload.quotaKind, 'none');
    assert.equal(overload.retryable, true);

    const withHeader = classifyAiError(
      Object.assign(new Error('RESOURCE_EXHAUSTED: daily quota limit reached'), {
        status: 429,
        response: {
          headers: {
            get: (name: string) => (name === 'retry-after' ? '120' : null),
          },
        },
      }),
    );
    assert.equal(withHeader.code, 'QUOTA_EXHAUSTED_HARD');
    assert.equal(withHeader.retryAfterMs, 120_000);
  });

  it('cools down models per request class after repeated hard quota errors and skips budget waste until expiry', async () => {
    const tracker = new AiModelAvailabilityTracker({
      hardQuotaThreshold: 2,
      hardQuotaCooldownMs: 60_000,
    });
    const fake = createFakeRouterPool({ matches: [makeMatchRow('match-fb')] });
    let clock = 1_000_000;
    const calls: string[] = [];

    const route = { primaryModel: 'p1', fallbackModels: ['f1'], maxFallbackAttempts: 1 };
    const resolveGen = (m: string) =>
      makeMockGenerator(m, async () => {
        calls.push(m);
        if (m === 'p1') {
          throw Object.assign(
            new Error('RESOURCE_EXHAUSTED: daily quota exceeded for model'),
            { status: 429 },
          );
        }
        return { text: 'Fallback succeeded cleanly.' };
      });

    // Call 1: p1 hits hard quota #1 (still not cooled down yet) -> f1 succeeds
    await executeWithModelFallback({
      feature: 'commentary',
      matchId: 'match-fb',
      route,
      pool: fake.pool,
      policy: makePolicy(),
      bypassMinInterval: true,
      resolveGenerator: resolveGen,
      request: { systemInstruction: 'sys', prompt: 'p' },
      sanitizeText: (s) => s,
      availabilityTracker: tracker,
      now: () => clock,
    });
    assert.equal(tracker.isAvailable('commentary', 'p1', clock), true);

    // Call 2: p1 hits hard quota #2 -> temporarily cooled down for commentary ONLY (qa unaffected)
    await executeWithModelFallback({
      feature: 'commentary',
      matchId: 'match-fb',
      route,
      pool: fake.pool,
      policy: makePolicy(),
      bypassMinInterval: true,
      resolveGenerator: resolveGen,
      request: { systemInstruction: 'sys', prompt: 'p' },
      sanitizeText: (s) => s,
      availabilityTracker: tracker,
      now: () => clock,
    });
    assert.equal(tracker.isAvailable('commentary', 'p1', clock), false);
    assert.equal(tracker.isAvailable('qa', 'p1', clock), true);

    const logsBeforeCooldownSkip = fake.logs.length;
    calls.length = 0;

    // Call 3: p1 skipped without wasting a Gemini call or budget reservation!
    const r3 = await executeWithModelFallback({
      feature: 'commentary',
      matchId: 'match-fb',
      route,
      pool: fake.pool,
      policy: makePolicy(),
      bypassMinInterval: true,
      resolveGenerator: resolveGen,
      request: { systemInstruction: 'sys', prompt: 'p' },
      sanitizeText: (s) => s,
      availabilityTracker: tracker,
      now: () => clock,
    });
    assert.equal(r3.ok, true);
    assert.deepEqual(calls, ['f1']);
    assert.equal(fake.logs.length - logsBeforeCooldownSkip, 1);

    const snap = tracker.getSnapshots(clock).find((s) => s.feature === 'commentary' && s.model === 'p1');
    assert.ok(snap);
    assert.equal(snap.available, false);
    assert.equal(snap.cooldownSource, 'app_backoff');
    assert.equal(snap.lastErrorCategory, 'QUOTA_EXHAUSTED_HARD');

    // After cooldown expires, p1 is eligible to be probed again.
    clock += 61_000;
    assert.equal(tracker.isAvailable('commentary', 'p1', clock), true);
  });

  it('never disables a model on a single transient 503 overload and recovers cleanly after sustained cooldown', () => {
    const tracker = new AiModelAvailabilityTracker({
      transientThreshold: 3,
      transientCooldownMs: 30_000,
    });
    const overload = classifyAiError(Object.assign(new Error('UNAVAILABLE'), { status: 503 }));
    const t0 = 5_000_000;

    tracker.recordFailure('qa', 'm-overload', overload, false, t0);
    assert.equal(tracker.isAvailable('qa', 'm-overload', t0), true);

    tracker.recordFailure('qa', 'm-overload', overload, false, t0 + 100);
    assert.equal(tracker.isAvailable('qa', 'm-overload', t0 + 100), true);

    tracker.recordFailure('qa', 'm-overload', overload, false, t0 + 200);
    assert.equal(tracker.isAvailable('qa', 'm-overload', t0 + 200), false);

    // After expiry + one success, failure counters reset completely.
    assert.equal(tracker.isAvailable('qa', 'm-overload', t0 + 31_000), true);
    tracker.recordSuccess('qa', 'm-overload', false, t0 + 31_000);
    const snap = tracker.getSnapshots(t0 + 31_000).find((s) => s.model === 'm-overload');
    assert.ok(snap);
    assert.equal(snap.consecutiveFailures, 0);
    assert.equal(snap.available, true);
  });

  it('returns ALL_MODELS_COOLDOWN with zero API calls or budget reservations when every candidate is cooling down', async () => {
    const tracker = new AiModelAvailabilityTracker({
      modelNotFoundThreshold: 2,
      modelNotFoundCooldownMs: 60_000,
    });
    const fake = createFakeRouterPool({ matches: [makeMatchRow('match-fb')] });
    const notFound = classifyAiError(Object.assign(new Error('NOT_FOUND'), { status: 404 }));
    const t0 = 9_000_000;

    tracker.recordFailure('qa', 'q0', notFound, false, t0);
    tracker.recordFailure('qa', 'q0', notFound, false, t0 + 10);
    tracker.recordFailure('qa', 'q1', notFound, true, t0);
    tracker.recordFailure('qa', 'q1', notFound, true, t0 + 10);

    let invoked = 0;
    const res = await executeWithModelFallback({
      feature: 'qa',
      matchId: 'match-fb',
      route: { primaryModel: 'q0', fallbackModels: ['q1'], maxFallbackAttempts: 1 },
      pool: fake.pool,
      policy: makePolicy(),
      resolveGenerator: (m) =>
        makeMockGenerator(m, async () => {
          invoked += 1;
          return { text: 'Should not run.' };
        }),
      request: { systemInstruction: 'sys', prompt: 'p' },
      sanitizeText: (s) => s,
      availabilityTracker: tracker,
      now: () => t0 + 20,
    });

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.reason, 'quota_error');
      assert.equal(res.lastErrorCode, 'ALL_MODELS_COOLDOWN');
      assert.equal(res.attempts.length, 0);
    }
    assert.equal(invoked, 0);
    assert.equal(fake.logs.length, 0);
  });

  it('handles missing migrations 004/005 gracefully in Match Q&A without HTTP 500 or bypassing budget checks', async () => {
    const admin = {
      id: 'admin-mig',
      email: 'admin-mig@example.com',
      name: 'Admin',
      role: 'admin' as const,
      created_at: '2026-12-26T00:00:00Z',
      updated_at: '2026-12-26T00:00:00Z',
    };
    const matchRow = makeMatchRow('match-mig');

    for (const pgCode of ['42P01', '42703'] as const) {
      const schemaError = Object.assign(
        new Error(
          pgCode === '42P01'
            ? 'relation "ai_request_log" does not exist'
            : 'column "is_fallback" does not exist',
        ),
        { code: pgCode },
      );

      const query = async (sql: string) => {
        if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
          return { rows: [admin], rowCount: 1 };
        }
        if (sql.includes('FROM matches') && sql.includes('WHERE id = $1')) {
          return { rows: [matchRow], rowCount: 1 };
        }
        if (sql.includes('FROM deliveries')) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('ai_request_log') || sql.includes('ai_fallback_daily')) {
          throw schemaError;
        }
        return { rows: [], rowCount: 0 };
      };
      const pool = {
        query,
        async connect() {
          return { query, release() {} };
        },
      } as unknown as pg.Pool;

      let geminiCalls = 0;
      const env = makeEnv();
      const app = createApp({
        env,
        pool,
        qaRateLimiter: new QaRateLimiter({ maxRequests: 3, windowMs: 30_000 }),
        resolveQaGenerator: (m) =>
          makeMockGenerator(m, async () => {
            geminiCalls += 1;
            return { text: 'Should never bypass budget storage.' };
          }),
      });
      const server = createServer(app);
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const token = signAccessToken({ userId: admin.id, role: 'admin' }, env);

      try {
        // 1. Unauthenticated request returns 401
        const unauthRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'What is the score?' }),
        });
        assert.equal(unauthRes.status, 401);

        // 2. Invalid input returns 400
        const badRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: '   ' }),
        });
        assert.equal(badRes.status, 400);

        // 3. Predefined factual question succeeds with deterministic answer and 0 Gemini calls
        const factRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: 'What is the score?' }),
        });
        assert.equal(factRes.status, 200);
        const factBody = (await factRes.json()) as {
          answer: string;
          source: string;
          groundedSeq: number;
        };
        assert.equal(factBody.source, 'fallback');
        assert.equal(factBody.groundedSeq, 12);
        assert.match(factBody.answer, /120\/3/);

        // 4. Custom open-ended question returns 200 graceful fallback (never 500 or raw DB error), 0 Gemini calls
        const customRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: 'What tactical shift would help the bowling side?' }),
        });
        assert.equal(customRes.status, 200);
        const customBody = (await customRes.json()) as {
          answer: string;
          source: string;
          groundedSeq: number;
        };
        assert.equal(customBody.source, 'fallback');
        assert.equal(customBody.groundedSeq, 12);
        assert.match(customBody.answer, /temporarily unavailable/i);
        assert.equal(customBody.answer.includes('ai_request_log'), false);
        assert.equal(customBody.answer.includes('42P01'), false);
        assert.equal(customBody.answer.includes('42703'), false);
        assert.equal(geminiCalls, 0);

        // 5. Rate limit (max 3 per 30s; 4th authenticated request hits 429)
        const thirdRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: 'Who is batting?' }),
        });
        assert.equal(thirdRes.status, 200);
        const limitedRes = await fetch(`${base}/api/matches/match-mig/qa`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: 'Overs remaining?' }),
        });
        assert.equal(limitedRes.status, 429);

        // 6. Admin AI usage endpoint returns safe 503 AI_USAGE_UNAVAILABLE instead of 500
        const usageRes = await fetch(`${base}/api/admin/ai/usage`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(usageRes.status, 503);
        const usageBody = (await usageRes.json()) as { error: { code: string; message: string } };
        assert.equal(usageBody.error.code, 'AI_USAGE_UNAVAILABLE');
        assert.equal(usageBody.error.message.includes('ai_request_log'), false);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve())),
        );
      }
    }
  });
});
