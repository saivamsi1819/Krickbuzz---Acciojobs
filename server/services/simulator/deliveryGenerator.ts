/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WicketType } from '../../../shared/contracts.ts';
import type { DeliveryInput, MatchDomainState } from '../match/scoring.ts';

const WICKET_TYPES: readonly WicketType[] = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
];

/**
 * Deterministic delivery generator keyed strictly on match sequence number and innings.
 * Produces realistic cricket outcomes (dots, singles, doubles, triples, boundaries,
 * wides, no-balls, byes, leg-byes, and diverse wicket types) without Math.random().
 */
export function generateDeterministicDelivery(state: MatchDomainState): DeliveryInput {
  const nextSeq = state.lastSeq + 1;
  // Deterministic 32-bit mixing (Murmur-style finalizer) for varied yet reproducible sequences.
  let h = Math.imul(nextSeq ^ (state.currentInnings * 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  const bucket = (h >>> 0) % 100;

  if (bucket < 30) {
    return { batterRuns: 0, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 56) {
    return { batterRuns: 1, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 68) {
    return { batterRuns: 2, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 71) {
    return { batterRuns: 3, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 82) {
    return { batterRuns: 4, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 88) {
    return { batterRuns: 6, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
  }
  if (bucket < 91) {
    return { batterRuns: 0, extraType: 'wide', extraRuns: 1, isWicket: false, wicketType: null };
  }
  if (bucket < 93) {
    const batOffNoBall = nextSeq % 5 === 0 ? 4 : 0;
    return { batterRuns: batOffNoBall, extraType: 'no_ball', extraRuns: 1, isWicket: false, wicketType: null };
  }
  if (bucket < 95) {
    const byeRuns = nextSeq % 2 === 0 ? 1 : 2;
    return { batterRuns: 0, extraType: nextSeq % 3 === 0 ? 'bye' : 'leg_bye', extraRuns: byeRuns, isWicket: false, wicketType: null };
  }

  const wicketType = WICKET_TYPES[(h >>> 7) % WICKET_TYPES.length];
  return {
    batterRuns: 0,
    extraType: null,
    extraRuns: 0,
    isWicket: true,
    wicketType,
  };
}
