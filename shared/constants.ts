/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** Authoritative match identifier for the continuous demo match. */
export const DEMO_MATCH_ID = 'demo' as const;

/** Target simulator cadence in milliseconds (implemented in Stage 2). */
export const DELIVERY_INTERVAL_MS = 3000;

/** WebSocket endpoint path shared with the HTTP origin. */
export const WS_PATH = '/ws' as const;

/** Current project implementation stage. */
export const PROJECT_STAGE = 0 as const;
