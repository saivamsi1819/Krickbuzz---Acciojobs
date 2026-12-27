/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadServerEnv, normalizePemCertificate } from '../server/config/env.ts';

describe('Environment & PEM CA normalization', () => {
  it('re-wraps single-line space-flattened PEM certificates to valid 64-char lines', () => {
    const body = 'A'.repeat(130) + '==';
    const flattened = `-----BEGIN CERTIFICATE----- ${body.slice(0, 64)} ${body.slice(64)} -----END CERTIFICATE-----`;
    const normalized = normalizePemCertificate(flattened);

    const lines = normalized.trim().split('\n');
    assert.equal(lines[0], '-----BEGIN CERTIFICATE-----');
    assert.equal(lines[1].length, 64);
    assert.equal(lines[2].length, 64);
    assert.equal(lines[3], 'AA==');
    assert.equal(lines[4], '-----END CERTIFICATE-----');
  });

  it('normalizes literal \\n escapes and multi-cert bundles', () => {
    const escaped =
      '-----BEGIN CERTIFICATE-----\\nAAAA\\n-----END CERTIFICATE-----\\n-----BEGIN CERTIFICATE-----\\nBBBB\\n-----END CERTIFICATE-----';
    const normalized = normalizePemCertificate(escaped);
    assert.equal(
      normalized,
      '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n-----BEGIN CERTIFICATE-----\nBBBB\n-----END CERTIFICATE-----\n',
    );
  });

  it('rejects malformed CA input without echoing raw contents', () => {
    assert.throws(
      () => normalizePemCertificate('not-a-cert-secret-token'),
      (err: Error) => !err.message.includes('secret-token'),
    );
    assert.throws(
      () => loadServerEnv({ DATABASE_SSL: 'invalid-raw-val' }),
      (err: Error) => !err.message.includes('invalid-raw-val'),
    );
  });

  it('keeps rejectUnauthorized strictly true by default', () => {
    const env = loadServerEnv({});
    assert.equal(env.databaseSslRejectUnauthorized, true);
  });
});
