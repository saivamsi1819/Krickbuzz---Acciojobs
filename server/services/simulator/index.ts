/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Server-driven cricket simulator module boundary.
 * Planned for Stage 2 (1 delivery every 3 seconds, persist-before-broadcast, restart recovery).
 */
export interface SimulatorModuleStatus {
  readonly module: 'simulator';
  readonly stage: 2;
  readonly implemented: false;
}

export const SIMULATOR_MODULE_STATUS: SimulatorModuleStatus = {
  module: 'simulator',
  stage: 2,
  implemented: false,
};
