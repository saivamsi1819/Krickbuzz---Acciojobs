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
  inspectDemoMatchesAudit,
  isDemoMatchId,
  listMatches,
  listVisibleMatches,
  pruneCompletedDemoMatches,
  recordDeliveryTransaction,
  replaceDemoMatch,
  resolveActiveMatch,
  rotateCompletedDemoMatch,
} from './repository.ts';
export type {
  DemoCleanupAudit,
  DemoMatchDependentCounts,
  DemoRetentionResult,
  RotateDemoMatchResult,
} from './repository.ts';
export {
  applyDeliveryToMatch,
  calculateRunRate,
  calculateScoreFromDeliveries,
  computeDeliveryPosition,
  createInitialMatchState,
  DEMO_FIXTURES,
  formatOvers,
  getActivePlayers,
  isLegalDelivery,
  pickNextDemoFixture,
  toMatchSnapshot,
  validateDeliveryInput,
} from './scoring.ts';
export type {
  ApplyDeliveryResult,
  ComputedDelivery,
  DeliveryInput,
  DemoFixture,
  InningsSummary,
  MatchDomainState,
  MatchStateJson,
} from './scoring.ts';
