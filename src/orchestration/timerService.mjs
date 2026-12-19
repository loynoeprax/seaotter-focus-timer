/**
 * Focus Timer Application Orchestrator (xa-1 -> xa-2 -> xa-3 -> xa-4).
 * Layer: Orchestration (isolates UI from pure domain and outbox I/O).
 */

import {
  COPY,
  DEFAULT_PRESET_ID,
  DEFAULT_SOURCE_ID,
  DEFAULT_TENANT_ID,
  MAX_TELEMETRY_BUFFER,
  createIdGenerator,
} from '../contracts/timerContracts.mjs';
import {
  appendTelemetryEvent,
  applyTimerCommand,
  createInitialSession,
} from '../domain/timer.mjs';
import { createOutboxWorker } from './outboxWorker.mjs';

/**
 * Create a self-contained Focus Timer service with atomic state + outbox emission,
 * command idempotency guard, and bounded TelemetryEvent ring buffer.
 *
 * @param {{
 *   initialPreset?: string,
 *   tenant?: string,
 *   source?: string,
 *   now?: () => number,
 *   sink?: (message: object) => void | Promise<void>,
 *   maxTelemetryBuffer?: number,
 * }} [options]
 */
export function createTimerService(options = {}) {
  const now = options.now ?? (() => Date.now());
  const nextId = createIdGenerator({ now });
  const tenant = options.tenant ?? DEFAULT_TENANT_ID;
  const source = options.source ?? DEFAULT_SOURCE_ID;
  const maxTelemetryBuffer = options.maxTelemetryBuffer ?? MAX_TELEMETRY_BUFFER;

  let session = createInitialSession({
    id: nextId('SESS'),
    preset: options.initialPreset ?? DEFAULT_PRESET_ID,
  });
  /** @type {readonly object[]} */
  let telemetry = Object.freeze([]);
  let feedback = { tone: 'neutral', message: COPY.defaultReady };

  /** @type {Map<string, object>} */
  const processedIdempotencyKeys = new Map();
  const outbox = createOutboxWorker({ sink: options.sink });
  /** @type {Set<(snapshot: ReturnType<typeof getSnapshot>) => void>} */
  const listeners = new Set();

  function getSnapshot() {
    return {
      session,
      telemetry,
      feedback,
      outbox: outbox.getStats(),
    };
  }

  function notify() {
    const snap = getSnapshot();
    for (const listener of listeners) {
      listener(snap);
    }
  }

  function recordIdempotencyKey(key, result) {
    processedIdempotencyKeys.set(key, result);
    if (processedIdempotencyKeys.size > maxTelemetryBuffer * 2) {
      const oldestKey = processedIdempotencyKeys.keys().next().value;
      if (oldestKey !== undefined) {
        processedIdempotencyKeys.delete(oldestKey);
      }
    }
  }

  /**
   * Dispatch a typed command through the idempotency & version gateway into pure domain logic.
   *
   * @param {{
   *   type: 'START'|'PAUSE'|'RESET'|'SELECT_PRESET'|'TICK',
   *   preset?: string,
   *   elapsedSec?: number,
   *   expectedVersion?: number,
   *   idempotencyKey?: string,
   * }} command
   */
  function dispatch(command) {
    if (command.idempotencyKey && processedIdempotencyKeys.has(command.idempotencyKey)) {
      const cached = processedIdempotencyKeys.get(command.idempotencyKey);
      return {
        ...cached,
        deduplicated: true,
        feedback: { tone: 'neutral', message: COPY.duplicateIgnored },
      };
    }

    const nowIso = new Date(now()).toISOString();
    const result = applyTimerCommand(session, command, {
      nextId,
      nowIso,
      tenant,
      source,
    });

    feedback = result.feedback;

    if (result.changed) {
      // Atomic commit: SessionState + TelemetryEvent ring buffer + Outbox record
      session = result.state;
      if (result.event) {
        telemetry = appendTelemetryEvent(telemetry, result.event, maxTelemetryBuffer);
      }
      if (result.outboxMessage) {
        outbox.enqueue(result.outboxMessage);
        void outbox.flush().then(() => notify());
      }
    }

    if (command.idempotencyKey && !result.conflict) {
      recordIdempotencyKey(command.idempotencyKey, result);
    }

    notify();
    return { ...result, deduplicated: false };
  }

  function subscribe(listener) {
    listeners.add(listener);
    listener(getSnapshot());
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    getSnapshot,
    dispatch,
    subscribe,
    flushOutbox: () => outbox.flush(),
  };
}
