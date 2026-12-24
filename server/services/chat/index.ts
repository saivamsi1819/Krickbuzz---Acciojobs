/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Fan chat module boundary.
 * Planned for Stage 4 (persisted messages, rate limits, safe plain-text broadcast).
 */
export interface ChatModuleStatus {
  readonly module: 'chat';
  readonly stage: 4;
  readonly implemented: false;
}

export const CHAT_MODULE_STATUS: ChatModuleStatus = {
  module: 'chat',
  stage: 4,
  implemented: false,
};
