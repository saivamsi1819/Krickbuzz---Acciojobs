/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { WS_PATH } from '../../shared/constants.ts';
import type { HealthResponse } from '../../shared/contracts.ts';

/**
 * Resolves the same-origin WebSocket URL for the active browser host.
 */
export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${WS_PATH}`;
}

/**
 * Calls the same-origin health endpoint.
 */
export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Health check failed with status ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}
