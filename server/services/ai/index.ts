/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AI commentary and grounded match Q&A module boundary.
 * Planned for Stage 5 (Gemini free tier behind abstraction with deterministic fallbacks).
 */
export interface AiModuleStatus {
  readonly module: 'ai';
  readonly stage: 5;
  readonly implemented: false;
}

export const AI_MODULE_STATUS: AiModuleStatus = {
  module: 'ai',
  stage: 5,
  implemented: false,
};
