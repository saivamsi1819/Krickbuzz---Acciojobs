/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Authentication and authorization module boundary.
 * Planned for Stage 3 (registration, login, scrypt hashing, session checks).
 */
export interface AuthModuleStatus {
  readonly module: 'auth';
  readonly stage: 3;
  readonly implemented: false;
}

export const AUTH_MODULE_STATUS: AuthModuleStatus = {
  module: 'auth',
  stage: 3,
  implemented: false,
};
