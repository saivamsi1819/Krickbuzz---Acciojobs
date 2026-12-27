/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jwt from 'jsonwebtoken';
import type { SignOptions } from 'jsonwebtoken';
import type { UserRole } from '../../shared/contracts.ts';
import type { ServerEnv } from '../config/env.ts';
import { requireJwtSecret } from '../config/env.ts';

const JWT_ALGORITHM = 'HS256' as const;

export interface JwtUserClaims {
  readonly sub: string;
  readonly role: UserRole;
  readonly iat?: number;
  readonly exp?: number;
}

export function signAccessToken(
  payload: { userId: string; role: UserRole },
  env: Pick<ServerEnv, 'jwtSecret' | 'jwtExpiresIn'>,
): string {
  const secret = requireJwtSecret(env);
  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
    subject: payload.userId,
  };
  return jwt.sign({ role: payload.role }, secret, options);
}

export function verifyAccessToken(
  token: string,
  env: Pick<ServerEnv, 'jwtSecret'>,
): JwtUserClaims {
  const secret = requireJwtSecret(env);
  const decoded = jwt.verify(token, secret, {
    algorithms: [JWT_ALGORITHM],
  });

  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload.');
  }

  const sub = typeof decoded.sub === 'string' ? decoded.sub : null;
  const role = decoded.role === 'fan' || decoded.role === 'admin' ? decoded.role : null;

  if (!sub || !role) {
    throw new Error('Invalid token claims.');
  }

  return {
    sub,
    role,
    iat: typeof decoded.iat === 'number' ? decoded.iat : undefined,
    exp: typeof decoded.exp === 'number' ? decoded.exp : undefined,
  };
}
