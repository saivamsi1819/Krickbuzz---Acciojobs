/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DEMO_MATCH_ID } from '../../shared/constants.ts';

export type NodeEnv = 'development' | 'test' | 'production';

export interface ServerEnv {
  readonly nodeEnv: NodeEnv;
  readonly port: number;
  readonly appUrl: string | undefined;
  readonly databaseUrl: string | undefined;
  readonly databaseSsl: boolean | 'auto';
  readonly geminiApiKey: string | undefined;
  readonly demoMatchId: string;
}

function parseNodeEnv(raw: string | undefined): NodeEnv {
  if (raw === 'production' || raw === 'test' || raw === 'development') {
    return raw;
  }
  return 'development';
}

function parsePort(raw: string | undefined): number {
  if (!raw) {
    return 3000;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: "${raw}". Must be an integer between 1 and 65535.`);
  }
  return parsed;
}

function parseDatabaseSsl(raw: string | undefined): boolean | 'auto' {
  if (!raw || raw.trim() === '' || raw === 'auto') {
    return 'auto';
  }
  if (raw === 'true' || raw === '1') {
    return true;
  }
  if (raw === 'false' || raw === '0') {
    return false;
  }
  throw new Error(`Invalid DATABASE_SSL value: "${raw}". Use "true", "false", or "auto".`);
}

function cleanOptional(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function loadServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  return {
    nodeEnv: parseNodeEnv(source.NODE_ENV),
    port: parsePort(source.PORT),
    appUrl: cleanOptional(source.APP_URL),
    databaseUrl: cleanOptional(source.DATABASE_URL),
    databaseSsl: parseDatabaseSsl(source.DATABASE_SSL),
    geminiApiKey: cleanOptional(source.GEMINI_API_KEY),
    demoMatchId: cleanOptional(source.DEMO_MATCH_ID) ?? DEMO_MATCH_ID,
  };
}
