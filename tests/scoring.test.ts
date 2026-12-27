/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyDeliveryToMatch,
  calculateRunRate,
  calculateScoreFromDeliveries,
  createInitialMatchState,
  formatOvers,
  isLegalDelivery,
} from '../server/services/match/scoring.ts';
import type { DeliveryInput, MatchDomainState } from '../server/services/match/scoring.ts';

function dot(): DeliveryInput {
  return { batterRuns: 0, extraType: null, extraRuns: 0, isWicket: false, wicketType: null };
}

describe('Cricket scoring engine', () => {
  it('formats overs using legal balls with integer math (27 => 4.3)', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(27), '4.3');
    assert.equal(formatOvers(120), '20.0');
  });

  it('distinguishes legal and illegal deliveries accurately', () => {
    assert.equal(isLegalDelivery(null), true);
    assert.equal(isLegalDelivery('bye'), true);
    assert.equal(isLegalDelivery('leg_bye'), true);
    assert.equal(isLegalDelivery('wide'), false);
    assert.equal(isLegalDelivery('no_ball'), false);
  });

  it('handles normal deliveries, boundaries, extras, and run rate', () => {
    let state = createInitialMatchState('t1', 'Test Match', 'Team A', 'Team B', 2);
    const deliveries: Array<{
      innings: 1 | 2;
      batterRuns: number;
      extraRuns: number;
      extraType: DeliveryInput['extraType'];
      isWicket: boolean;
      seq: number;
    }> = [];

    const seqInputs: DeliveryInput[] = [
      { batterRuns: 4, extraType: null, extraRuns: 0, isWicket: false, wicketType: null },
      { batterRuns: 6, extraType: null, extraRuns: 0, isWicket: false, wicketType: null },
      { batterRuns: 0, extraType: 'wide', extraRuns: 1, isWicket: false, wicketType: null },
      { batterRuns: 4, extraType: 'no_ball', extraRuns: 1, isWicket: false, wicketType: null },
      { batterRuns: 0, extraType: 'bye', extraRuns: 2, isWicket: false, wicketType: null },
      { batterRuns: 0, extraType: 'leg_bye', extraRuns: 1, isWicket: false, wicketType: null },
    ];

    for (const input of seqInputs) {
      const result = applyDeliveryToMatch(state, input);
      state = result.nextState;
      deliveries.push({
        innings: result.delivery.innings,
        batterRuns: result.delivery.batterRuns,
        extraRuns: result.delivery.extraRuns,
        extraType: result.delivery.extraType,
        isWicket: result.delivery.isWicket,
        seq: result.delivery.seq,
      });
    }

    assert.equal(state.lastSeq, 6);
    assert.equal(state.runs, 19); // 4 + 6 + 1(w) + 5(nb+4) + 2(b) + 1(lb)
    assert.equal(state.legalBalls, 4); // wide & no-ball excluded; bye & leg-bye included
    assert.equal(formatOvers(state.legalBalls), '0.4');
    assert.equal(calculateRunRate(state.runs, state.legalBalls), 28.5);

    const recomputed = calculateScoreFromDeliveries(deliveries, 1);
    assert.equal(recomputed.runs, state.runs);
    assert.equal(recomputed.legalBalls, state.legalBalls);
    assert.equal(recomputed.oversDisplay, '0.4');
    assert.equal(recomputed.lastSeq, 6);
  });

  it('records wickets independently of legality (stumped off wide, run out off no-ball)', () => {
    let state = createInitialMatchState('t2', 'Wicket Test', 'Team A', 'Team B', 5);

    const wideWicket = applyDeliveryToMatch(state, {
      batterRuns: 0,
      extraType: 'wide',
      extraRuns: 1,
      isWicket: true,
      wicketType: 'stumped',
    });
    assert.equal(wideWicket.delivery.isLegal, false);
    assert.equal(wideWicket.delivery.isWicket, true);
    assert.equal(wideWicket.delivery.wicketType, 'stumped');
    assert.equal(wideWicket.nextState.wickets, 1);
    assert.equal(wideWicket.nextState.legalBalls, 0);
    assert.equal(wideWicket.nextState.runs, 1);
    state = wideWicket.nextState;

    const noBallRunOut = applyDeliveryToMatch(state, {
      batterRuns: 1,
      extraType: 'no_ball',
      extraRuns: 1,
      isWicket: true,
      wicketType: 'run_out',
    });
    assert.equal(noBallRunOut.delivery.isLegal, false);
    assert.equal(noBallRunOut.delivery.totalRuns, 2);
    assert.equal(noBallRunOut.nextState.wickets, 2);
    assert.equal(noBallRunOut.nextState.legalBalls, 0);
    assert.equal(noBallRunOut.nextState.runs, 3);
  });

  it('progresses overs, swaps strike at end of over, and rotates bowlers', () => {
    let state: MatchDomainState = createInitialMatchState('t3', 'Over Test', 'Team A', 'Team B', 2);
    const openingBowler = state.stateJson.bowlerIndex;
    const openingStriker = state.stateJson.strikerIndex;
    const openingNonStriker = state.stateJson.nonStrikerIndex;

    for (let i = 0; i < 6; i += 1) {
      state = applyDeliveryToMatch(state, dot()).nextState;
    }

    assert.equal(state.legalBalls, 6);
    assert.equal(formatOvers(state.legalBalls), '1.0');
    assert.equal(state.stateJson.strikerIndex, openingNonStriker);
    assert.equal(state.stateJson.nonStrikerIndex, openingStriker);
    assert.notEqual(state.stateJson.bowlerIndex, openingBowler);
  });

  it('transitions from innings 1 to innings 2 and completes match on chase win', () => {
    let state = createInitialMatchState('t4', 'Chase Test', 'Team A', 'Team B', 1);

    // 1 over innings 1: 6 + 4 + 0 + 0 + 0 + 0 = 10 runs
    const inn1: DeliveryInput[] = [
      { batterRuns: 6, extraType: null, extraRuns: 0, isWicket: false, wicketType: null },
      { batterRuns: 4, extraType: null, extraRuns: 0, isWicket: false, wicketType: null },
      dot(),
      dot(),
      dot(),
      dot(),
    ];
    for (const ball of inn1) {
      state = applyDeliveryToMatch(state, ball).nextState;
    }

    assert.equal(state.currentInnings, 2);
    assert.equal(state.targetRuns, 11);
    assert.equal(state.battingTeam, 'Team B');
    assert.equal(state.runs, 0);
    assert.equal(state.legalBalls, 0);
    assert.equal(state.lastSeq, 6);

    // Team B chases 11 in 2 balls (6 + 6 = 12)
    state = applyDeliveryToMatch(state, {
      batterRuns: 6,
      extraType: null,
      extraRuns: 0,
      isWicket: false,
      wicketType: null,
    }).nextState;
    state = applyDeliveryToMatch(state, {
      batterRuns: 6,
      extraType: null,
      extraRuns: 0,
      isWicket: false,
      wicketType: null,
    }).nextState;

    assert.equal(state.status, 'completed');
    assert.equal(state.lastSeq, 8);
    assert.match(state.resultSummary ?? '', /Team B won by 10 wickets/);
  });

  it('rejects deliveries after match completion', () => {
    let state = createInitialMatchState('t5', 'Done Test', 'Team A', 'Team B', 1);
    state = { ...state, status: 'completed', resultSummary: 'Team A won by 1 run' };
    assert.throws(() => applyDeliveryToMatch(state, dot()), /completed match/i);
  });
});
