/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AI_MILESTONE_THRESHOLDS } from '../../../shared/constants.ts';
import type { DeliveryRecord, MatchSnapshot } from '../../../shared/contracts.ts';
import type { AiPolicyConfig } from '../../config/env.ts';

export type CommentaryEventType =
  | 'match_complete'
  | 'innings_end'
  | 'wicket'
  | 'milestone'
  | 'six'
  | 'four'
  | 'over_summary'
  | 'routine';

export interface CommentaryEligibility {
  readonly eligible: boolean;
  readonly eventType: CommentaryEventType;
  readonly priority: 'high' | 'standard' | 'none';
  readonly milestoneRuns?: number;
  readonly reason:
    | 'disabled'
    | 'match_complete'
    | 'innings_end'
    | 'wicket'
    | 'milestone'
    | 'six'
    | 'four'
    | 'over_summary'
    | 'routine_delivery';
}

export function detectMilestoneCrossed(
  batterRunsBefore: number,
  batterRunsAfter: number,
): number | null {
  for (const threshold of AI_MILESTONE_THRESHOLDS) {
    if (batterRunsBefore < threshold && batterRunsAfter >= threshold) {
      return threshold;
    }
  }
  return null;
}

/**
 * Pure, configurable hybrid commentary event selector.
 * High-priority match-defining events bypass the standard min-interval throttle
 * while still obeying hard per-match and global daily budgets.
 */
export function evaluateCommentaryEligibility(params: {
  match: MatchSnapshot;
  ball: DeliveryRecord;
  batterRunsBefore?: number;
  batterRunsAfter?: number;
  policy: Pick<AiPolicyConfig, 'commentaryEnabled' | 'overSummariesEnabled'>;
}): CommentaryEligibility {
  const { match, ball, batterRunsBefore = 0, batterRunsAfter = 0, policy } = params;

  if (!policy.commentaryEnabled) {
    return {
      eligible: false,
      eventType: 'routine',
      priority: 'none',
      reason: 'disabled',
    };
  }

  if (match.status === 'completed') {
    return {
      eligible: true,
      eventType: 'match_complete',
      priority: 'high',
      reason: 'match_complete',
    };
  }

  if (match.status === 'innings_break') {
    return {
      eligible: true,
      eventType: 'innings_end',
      priority: 'high',
      reason: 'innings_end',
    };
  }

  if (ball.isWicket) {
    return {
      eligible: true,
      eventType: 'wicket',
      priority: 'high',
      reason: 'wicket',
    };
  }

  const milestone = detectMilestoneCrossed(batterRunsBefore, batterRunsAfter);
  if (milestone !== null) {
    return {
      eligible: true,
      eventType: 'milestone',
      priority: 'high',
      milestoneRuns: milestone,
      reason: 'milestone',
    };
  }

  if (ball.batterRuns === 6) {
    return {
      eligible: true,
      eventType: 'six',
      priority: 'standard',
      reason: 'six',
    };
  }

  if (ball.batterRuns === 4) {
    return {
      eligible: true,
      eventType: 'four',
      priority: 'standard',
      reason: 'four',
    };
  }

  if (policy.overSummariesEnabled && ball.isLegal && ball.ballInOver === 6) {
    return {
      eligible: true,
      eventType: 'over_summary',
      priority: 'standard',
      reason: 'over_summary',
    };
  }

  return {
    eligible: false,
    eventType: 'routine',
    priority: 'none',
    reason: 'routine_delivery',
  };
}
