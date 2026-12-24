/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Match state and score calculation module boundary.
 * Planned for Stage 2 (pure scoring rules, over rollover, innings transition, snapshots).
 */
export interface MatchModuleStatus {
  readonly module: 'match';
  readonly stage: 2;
  readonly implemented: false;
}

export const MATCH_MODULE_STATUS: MatchModuleStatus = {
  module: 'match',
  stage: 2,
  implemented: false,
};
