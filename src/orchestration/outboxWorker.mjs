/**
 * In-memory Transactional Outbox Worker (xa-3 -> xa-4 -> xa-5).
 * Layer: Orchestration / Async Delivery Adapter.
 *
 * Uses status-based lease claiming (`pending` -> `processing` -> `delivered`/`dead_letter`)
 * instead of cursor scanning, and deduplicates deliveries by `(tenant, source, event_id)`.
 */

import { MAX_TELEMETRY_BUFFER, makeDedupKey } from '../contracts/timerContracts.mjs';

/**
 * Create a bounded in-memory Outbox Worker.
 *
 * @param {{
 *   sink?: (message: object) => void | Promise<void>,
 *   maxRetries?: number,
 *   maxRetained?: number,
 * }} [options]
 */
export function createOutboxWorker(options = {}) {
  const sink = options.sink ?? (() => {});
  const maxRetries = Math.max(1, options.maxRetries ?? 3);
  const maxRetained = Math.max(10, options.maxRetained ?? MAX_TELEMETRY_BUFFER);

  /** @type {Array<any>} */
  const queue = [];
  /** @type {Set<string>} */
  const deliveredKeys = new Set();
  /** @type {Array<any>} */
  const deliveredLog = [];
  /** @type {Promise<any> | null} */
  let inFlightFlush = null;

  function pruneRetained() {
    if (queue.length > maxRetained) {
      const completedIndices = [];
      for (let i = 0; i < queue.length; i += 1) {
        if (queue[i].status === 'delivered' || queue[i].status === 'dead_letter') {
          completedIndices.push(i);
        }
      }
      const excess = queue.length - maxRetained;
      for (let i = Math.min(excess, completedIndices.length) - 1; i >= 0; i -= 1) {
        queue.splice(completedIndices[i], 1);
      }
    }
    if (deliveredLog.length > maxRetained) {
      deliveredLog.splice(0, deliveredLog.length - maxRetained);
    }
  }

  /**
   * Enqueue a newly emitted outbox message (called atomically alongside state commit).
   * @param {object} message
   */
  function enqueue(message) {
    if (!message) return;
    queue.push({ ...message, status: 'pending', attempts: 0 });
    pruneRetained();
  }

  /**
   * Drain all currently pending outbox records using lease-style status transitions.
   * Guarantees at-least-once delivery with consumer-side `(tenant, source, event_id)` dedup.
   */
  async function flush() {
    if (inFlightFlush) {
      await inFlightFlush;
      if (!queue.some((item) => item.status === 'pending')) {
        return getStats();
      }
    }

    const run = (async () => {
      while (true) {
        const nextRecord = queue.find((item) => item.status === 'pending');
        if (!nextRecord) break;

        // Claim pending lease
        nextRecord.status = 'processing';
        nextRecord.attempts += 1;

        const dedupKey = makeDedupKey(
          nextRecord.tenant,
          nextRecord.source,
          nextRecord.event_id,
        );

        if (deliveredKeys.has(dedupKey)) {
          nextRecord.status = 'delivered';
          continue;
        }

        try {
          await sink(nextRecord);
          deliveredKeys.add(dedupKey);
          nextRecord.status = 'delivered';
          nextRecord.delivered_at = new Date().toISOString();
          deliveredLog.push(nextRecord);
        } catch (err) {
          nextRecord.last_error = err instanceof Error ? err.message : String(err);
          if (nextRecord.attempts >= maxRetries) {
            nextRecord.status = 'dead_letter';
          } else {
            nextRecord.status = 'pending';
            // Yield loop on retryable failure so caller/scheduler decides next retry tick
            break;
          }
        }
      }
      pruneRetained();
      return getStats();
    })();

    inFlightFlush = run;
    try {
      return await run;
    } finally {
      if (inFlightFlush === run) {
        inFlightFlush = null;
      }
    }
  }

  function getStats() {
    let pending = 0;
    let delivered = 0;
    let deadLetter = 0;
    for (const item of queue) {
      if (item.status === 'pending' || item.status === 'processing') pending += 1;
      else if (item.status === 'delivered') delivered += 1;
      else if (item.status === 'dead_letter') deadLetter += 1;
    }
    return {
      pending,
      delivered,
      deadLetter,
      totalDeliveredUnique: deliveredKeys.size,
      recentDeliveries: deliveredLog.slice(-10),
    };
  }

  return {
    enqueue,
    flush,
    getStats,
  };
}
