/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Predictions and leaderboard module boundary.
 * Planned for Stage 4 (window validation, idempotent settlement, leaderboard queries).
 */
export interface PredictionsModuleStatus {
  readonly module: 'predictions';
  readonly stage: 4;
  readonly implemented: false;
}

export const PREDICTIONS_MODULE_STATUS: PredictionsModuleStatus = {
  module: 'predictions',
  stage: 4,
  implemented: false,
};
