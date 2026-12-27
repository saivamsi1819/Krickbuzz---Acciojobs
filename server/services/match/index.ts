/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export {
  deleteDemoMatchesAndDeliveries,
  ensureMatchExists,
  generateDemoMatchId,
  getMatchById,
  getMatchDeliveries,
  isDemoMatchId,
  listMatches,
  listVisibleMatches,
  recordDeliveryTransaction,
  replaceDemoMatch,
  resolveActiveMatch,
} from './repository.ts';
export {
  applyDeliveryToMatch,
  calculateRunRate,
  calculateScoreFromDeliveries,
  computeDeliveryPosition,
  createInitialMatchState,
  formatOvers,
  getActivePlayers,
  isLegalDelivery,
  toMatchSnapshot,
  validateDeliveryInput,
} from './scoring.ts';
export type {
  ApplyDeliveryResult,
  ComputedDelivery,
  DeliveryInput,
  InningsSummary,
  MatchDomainState,
  MatchStateJson,
} from './scoring.ts';
