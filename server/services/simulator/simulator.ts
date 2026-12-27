/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type pg from 'pg';
import { DELIVERY_INTERVAL_MS } from '../../../shared/constants.ts';
import type { DeliveryRecord, MatchSnapshot } from '../../../shared/contracts.ts';
import { sanitizeDbError } from '../../db/pool.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { ensureMatchExists, recordDeliveryTransaction } from '../match/repository.ts';
import type { DeliveryInput, MatchDomainState } from '../match/scoring.ts';
import { generateDeterministicDelivery } from './deliveryGenerator.ts';

export interface DemoMatchSimulatorOptions {
  readonly pool: pg.Pool;
  readonly matchId: string;
  readonly intervalMs?: number;
  readonly generator?: (state: MatchDomainState) => DeliveryInput;
  readonly onDeliveryCommitted?: (result: { match: MatchSnapshot; ball: DeliveryRecord }) => void;
  readonly onError?: (code: string, category: string) => void;
}

export interface SimulatorSnapshotStatus {
  readonly matchId: string;
  readonly running: boolean;
  readonly lastSeq: number;
  readonly status: MatchSnapshot['status'] | null;
}

/**
 * Single-process persistent demo match simulator.
 *
 * Restart semantics:
 * - restore() loads the persisted match snapshot and last_seq from PostgreSQL.
 * - Never resets scores or sequence numbers.
 * - Never generates overdue catch-up balls for downtime during sleep/restart.
 * - Uses at most one interval timer per process and skips overlapping ticks.
 * - Advances in-memory sequence ONLY after PostgreSQL COMMIT succeeds.
 */
export class DemoMatchSimulator {
  private readonly pool: pg.Pool;
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly generator: (state: MatchDomainState) => DeliveryInput;
  private readonly onDeliveryCommitted:
    | ((result: { match: MatchSnapshot; ball: DeliveryRecord }) => void)
    | undefined;
  private readonly onError: (code: string, category: string) => void;

  private timer: NodeJS.Timeout | null = null;
  private inFlightPromise: Promise<{ match: MatchSnapshot; ball: DeliveryRecord } | null> | null = null;
  private lastSeq = 0;
  private matchStatus: MatchSnapshot['status'] | null = null;
  private stopped = false;

  constructor(options: DemoMatchSimulatorOptions) {
    this.pool = options.pool;
    this.matchId = options.matchId;
    this.intervalMs = options.intervalMs ?? DELIVERY_INTERVAL_MS;
    this.generator = options.generator ?? generateDeterministicDelivery;
    this.onDeliveryCommitted = options.onDeliveryCommitted;
    this.onError =
      options.onError ??
      ((code, category) => {
        console.error(`[simulator] Delivery persistence failed (${code}: ${category})`);
      });
  }

  /**
   * Restores state from PostgreSQL without backfilling missed intervals or resetting history.
   */
  async restore(): Promise<MatchSnapshot> {
    const snapshot = await ensureMatchExists(this.pool, this.matchId);
    this.lastSeq = snapshot.seq;
    this.matchStatus = snapshot.status;
    return snapshot;
  }

  /**
   * Starts the single interval timer if not already running.
   * Calling start() multiple times will never create duplicate timers.
   */
  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.stopped = false;
    this.timer = setInterval(() => {
      if (this.stopped || this.matchStatus === 'completed') {
        return;
      }
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  /**
   * Returns true if an active interval timer exists for this simulator instance.
   */
  isRunning(): boolean {
    return this.timer !== null;
  }

  getStatus(): SimulatorSnapshotStatus {
    return {
      matchId: this.matchId,
      running: this.timer !== null,
      lastSeq: this.lastSeq,
      status: this.matchStatus,
    };
  }

  /**
   * Executes a single automatic simulator tick.
   * Prevents overlapping runs and never advances state if persistence fails.
   */
  async tick(): Promise<{ match: MatchSnapshot; ball: DeliveryRecord } | null> {
    if (this.inFlightPromise !== null) {
      return null;
    }
    if (this.matchStatus === 'completed') {
      return null;
    }

    const work = this.executeDelivery(this.matchId, false);
    this.inFlightPromise = work;
    try {
      return await work;
    } finally {
      this.inFlightPromise = null;
    }
  }

  /**
   * Generates and persists one delivery for an admin manual trigger using the
   * exact same scoring and transactional persistence path as the automatic simulator.
   */
  async simulateOne(targetMatchId: string): Promise<{ match: MatchSnapshot; ball: DeliveryRecord }> {
    if (targetMatchId === this.matchId && this.inFlightPromise !== null) {
      await this.inFlightPromise;
    }

    const result = await recordDeliveryTransaction(this.pool, targetMatchId, this.generator);
    if (targetMatchId === this.matchId) {
      this.lastSeq = result.match.seq;
      this.matchStatus = result.match.status;
    }
    this.notifyCommitted(result);
    return result;
  }

  private notifyCommitted(result: { match: MatchSnapshot; ball: DeliveryRecord }): void {
    if (!this.onDeliveryCommitted) {
      return;
    }
    try {
      this.onDeliveryCommitted(result);
    } catch {
      console.error('[simulator] Post-commit broadcast handler threw an error.');
    }
  }

  private async executeDelivery(
    targetMatchId: string,
    rethrow: boolean,
  ): Promise<{ match: MatchSnapshot; ball: DeliveryRecord } | null> {
    try {
      const result = await recordDeliveryTransaction(this.pool, targetMatchId, this.generator);
      if (targetMatchId === this.matchId) {
        this.lastSeq = result.match.seq;
        this.matchStatus = result.match.status;
      }
      this.notifyCommitted(result);
      return result;
    } catch (err) {
      if (err instanceof AppError && err.code === 'MATCH_COMPLETED') {
        if (targetMatchId === this.matchId) {
          this.matchStatus = 'completed';
        }
        if (rethrow) throw err;
        return null;
      }
      const safe = sanitizeDbError(err);
      this.onError(safe.code, safe.category);
      if (rethrow) {
        throw err;
      }
      return null;
    }
  }

  /**
   * Stops the timer and waits for any in-flight committed transaction to finish cleanly.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlightPromise !== null) {
      await this.inFlightPromise.catch(() => {});
    }
  }
}
