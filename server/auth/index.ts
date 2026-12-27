/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export { signAccessToken, verifyAccessToken } from './jwt.ts';
export { createRequireAuth, requireRole } from './middleware.ts';
export type { AuthenticatedRequest } from './middleware.ts';
export { hashPassword, verifyPassword } from './password.ts';
export {
  getUserById,
  loginUser,
  normalizeEmail,
  promoteUserToAdminByEmail,
  signupUser,
} from './service.ts';
