/**
 * Pure Focus Timer domain module.
 * Layer: Core Domain (zero DOM, timer API, or network imports).
 *
 * Preserves all locked invariants:
 * - SessionState locked fields: id: string (immutable), heartbeats: int >= 0
 * - TelemetryEvent locked fields: event_id: string (immutable), session_id: string
 * - Presets: 25m Focus (1500s), 5m Short Break (300s), 15m Long Break (900s)
 * - Atomic state + outbox event production with optimistic version guard
 */

import {
  COPY,
  DEFAULT_PRESET_ID,
  DEFAULT_SOURCE_ID,
  DEFAULT_TENANT_ID,
  MAX_TELEMETRY_BUFFER,
  TIMER_PRESETS,
} from '../contracts/timerContracts.mjs';

/**
 * Format integer seconds into zero-padded `MM:SS`.
 * Non-finite or negative inputs are clamped safely to `00:00`.
 *
 * @param {number} seconds
 * @returns {string}
 */
export function formatCountdown(seconds) {
  const safeSec = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mins = Math.floor(safeSec / 60);
  const secs = safeSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Look up a preset definition cleanly without prototype pollution.
 *
 * @param {string} presetId
 */
export function getPreset(presetId) {
  if (typeof presetId === 'string' && Object.prototype.hasOwnProperty.call(TIMER_PRESETS, presetId)) {
    return TIMER_PRESETS[presetId];
  }
  return null;
}

/**
 * Create an initial immutable SessionState object.
 *
 * @param {{ id: string, preset?: string }} params
 */
export function createInitialSession({ id, preset = DEFAULT_PRESET_ID }) {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('SessionState.id must be a non-empty immutable string.');
  }
  const resolved = getPreset(preset) ?? TIMER_PRESETS[DEFAULT_PRESET_ID];
  return Object.freeze({
    id,
    heartbeats: 0,
    resets_count: 0,
    last_reset_at: null,
    preset: resolved.id,
    status: 'idle',
    remaining_sec: resolved.durationSec,
    completed_sessions: 0,
    version: 1,
  });
}

/**
 * Build an immutable TelemetryEvent and matching transactional OutboxMessage.
 *
 * @param {{
 *   session: ReturnType<typeof createInitialSession>,
 *   eventType: 'start'|'pause'|'reset'|'preset_change'|'complete',
 *   prevValue: number,
 *   eventId: string,
 *   outboxId: string,
 *   occurredAt: string,
 *   idempotencyKey?: string,
 *   tenant?: string,
 *   source?: string,
 * }} params
 */
function buildAtomicArtifacts({
  session,
  eventType,
  prevValue,
  eventId,
  outboxId,
  occurredAt,
  idempotencyKey,
  tenant = DEFAULT_TENANT_ID,
  source = DEFAULT_SOURCE_ID,
}) {
  const resolvedKey = idempotencyKey || `${session.id}:${eventType}:v${session.version}`;
  const event = Object.freeze({
    event_id: eventId,
    session_id: session.id,
    event_type: eventType,
    prev_value: prevValue,
    occurred_at: occurredAt,
    idempotency_key: resolvedKey,
    state_version: session.version,
  });

  const outboxMessage = Object.freeze({
    outbox_id: outboxId,
    status: 'pending',
    attempts: 0,
    tenant,
    source,
    event_id: event.event_id,
    session_id: session.id,
    topic: `focus.timer.${eventType}`,
    payload: Object.freeze({
      event,
      snapshot: Object.freeze({
        preset: session.preset,
        status: session.status,
        remaining_sec: session.remaining_sec,
        heartbeats: session.heartbeats,
        completed_sessions: session.completed_sessions,
        version: session.version,
      }),
    }),
    created_at: occurredAt,
  });

  return { event, outboxMessage };
}

/**
 * Append a TelemetryEvent to an immutable bounded ring buffer.
 *
 * @param {readonly object[]} buffer
 * @param {object} event
 * @param {number} [maxSize]
 */
export function appendTelemetryEvent(buffer, event, maxSize = MAX_TELEMETRY_BUFFER) {
  if (!event) return buffer;
  const limit = Math.max(1, Math.floor(maxSize));
  const next = [...buffer, event];
  if (next.length > limit) {
    return Object.freeze(next.slice(next.length - limit));
  }
  return Object.freeze(next);
}

/**
 * Pure domain reducer for Focus Timer commands.
 * Produces atomic `{ state, event, outboxMessage, feedback }` without side effects.
 *
 * @param {ReturnType<typeof createInitialSession>} state
 * @param {{
 *   type: 'START'|'PAUSE'|'RESET'|'SELECT_PRESET'|'TICK',
 *   preset?: string,
 *   elapsedSec?: number,
 *   expectedVersion?: number,
 *   idempotencyKey?: string,
 * }} command
 * @param {{
 *   nextId: (prefix: string) => string,
 *   nowIso?: string,
 *   tenant?: string,
 *   source?: string,
 * }} ctx
 */
export function applyTimerCommand(state, command, ctx) {
  const nowIso = ctx.nowIso ?? new Date().toISOString();
  const tenant = ctx.tenant ?? DEFAULT_TENANT_ID;
  const source = ctx.source ?? DEFAULT_SOURCE_ID;

  if (
    typeof command.expectedVersion === 'number' &&
    command.expectedVersion !== state.version
  ) {
    return {
      state,
      changed: false,
      conflict: true,
      fallback: false,
      event: null,
      outboxMessage: null,
      feedback: { tone: 'warn', message: COPY.versionConflict },
    };
  }

  const currentPreset = getPreset(state.preset) ?? TIMER_PRESETS[DEFAULT_PRESET_ID];

  switch (command.type) {
    case 'START': {
      if (state.status === 'running') {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: 'running',
            message: `${currentPreset.label} running (${formatCountdown(state.remaining_sec)})`,
          },
        };
      }
      const nextRemaining =
        state.status === 'completed' || state.remaining_sec <= 0
          ? currentPreset.durationSec
          : state.remaining_sec;
      const nextState = Object.freeze({
        ...state,
        status: 'running',
        remaining_sec: nextRemaining,
        version: state.version + 1,
      });
      const { event, outboxMessage } = buildAtomicArtifacts({
        session: nextState,
        eventType: 'start',
        prevValue: state.remaining_sec,
        eventId: ctx.nextId('EVNT'),
        outboxId: ctx.nextId('OUTB'),
        occurredAt: nowIso,
        idempotencyKey: command.idempotencyKey,
        tenant,
        source,
      });
      return {
        state: nextState,
        changed: true,
        conflict: false,
        fallback: false,
        event,
        outboxMessage,
        feedback: {
          tone: 'running',
          message: `${currentPreset.label} running (${formatCountdown(nextState.remaining_sec)})`,
        },
      };
    }

    case 'PAUSE': {
      if (state.status !== 'running') {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: state.status === 'paused' ? 'paused' : 'neutral',
            message: state.status === 'paused' ? COPY.paused : COPY.defaultReady,
          },
        };
      }
      const nextState = Object.freeze({
        ...state,
        status: 'paused',
        version: state.version + 1,
      });
      const { event, outboxMessage } = buildAtomicArtifacts({
        session: nextState,
        eventType: 'pause',
        prevValue: state.remaining_sec,
        eventId: ctx.nextId('EVNT'),
        outboxId: ctx.nextId('OUTB'),
        occurredAt: nowIso,
        idempotencyKey: command.idempotencyKey,
        tenant,
        source,
      });
      return {
        state: nextState,
        changed: true,
        conflict: false,
        fallback: false,
        event,
        outboxMessage,
        feedback: { tone: 'paused', message: COPY.paused },
      };
    }

    case 'RESET': {
      if (state.status === 'idle' && state.remaining_sec === currentPreset.durationSec) {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: { tone: 'neutral', message: COPY.alreadyReset },
        };
      }
      const nextState = Object.freeze({
        ...state,
        status: 'idle',
        remaining_sec: currentPreset.durationSec,
        resets_count: state.resets_count + 1,
        last_reset_at: nowIso,
        version: state.version + 1,
      });
      const { event, outboxMessage } = buildAtomicArtifacts({
        session: nextState,
        eventType: 'reset',
        prevValue: state.remaining_sec,
        eventId: ctx.nextId('EVNT'),
        outboxId: ctx.nextId('OUTB'),
        occurredAt: nowIso,
        idempotencyKey: command.idempotencyKey,
        tenant,
        source,
      });
      return {
        state: nextState,
        changed: true,
        conflict: false,
        fallback: false,
        event,
        outboxMessage,
        feedback: {
          tone: 'neutral',
          message: `${COPY.resetDone} (${formatCountdown(nextState.remaining_sec)})`,
        },
      };
    }

    case 'SELECT_PRESET': {
      const requested = getPreset(command.preset ?? '');
      const fallback = !requested;
      const targetPreset = requested ?? TIMER_PRESETS[DEFAULT_PRESET_ID];

      if (
        !fallback &&
        state.preset === targetPreset.id &&
        state.status === 'idle' &&
        state.remaining_sec === targetPreset.durationSec
      ) {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: 'info',
            message: `${targetPreset.label} (${formatCountdown(targetPreset.durationSec)}) — ${COPY.presetReady}`,
          },
        };
      }

      const nextState = Object.freeze({
        ...state,
        preset: targetPreset.id,
        status: 'idle',
        remaining_sec: targetPreset.durationSec,
        version: state.version + 1,
      });
      const { event, outboxMessage } = buildAtomicArtifacts({
        session: nextState,
        eventType: 'preset_change',
        prevValue: state.remaining_sec,
        eventId: ctx.nextId('EVNT'),
        outboxId: ctx.nextId('OUTB'),
        occurredAt: nowIso,
        idempotencyKey: command.idempotencyKey,
        tenant,
        source,
      });
      return {
        state: nextState,
        changed: true,
        conflict: false,
        fallback,
        event,
        outboxMessage,
        feedback: fallback
          ? { tone: 'error', message: COPY.invalidPresetFallback }
          : {
              tone: 'info',
              message: `${targetPreset.label} (${formatCountdown(targetPreset.durationSec)}) — ${COPY.presetReady}`,
            },
      };
    }

    case 'TICK': {
      if (state.status !== 'running' || state.remaining_sec <= 0) {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: state.status === 'completed' ? 'completed' : 'neutral',
            message:
              state.status === 'completed'
                ? currentPreset.countsTowardSession
                  ? COPY.focusCompleted
                  : COPY.breakCompleted
                : COPY.defaultReady,
          },
        };
      }

      const requestedStep = Number.isFinite(command.elapsedSec)
        ? Math.max(0, Math.floor(command.elapsedSec))
        : 1;
      if (requestedStep <= 0) {
        return {
          state,
          changed: false,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: 'running',
            message: `${currentPreset.label} running (${formatCountdown(state.remaining_sec)})`,
          },
        };
      }

      const actualStep = Math.min(state.remaining_sec, requestedStep);
      const nextRemaining = state.remaining_sec - actualStep;
      const completed = nextRemaining === 0;
      const nextCompletedSessions =
        completed && currentPreset.countsTowardSession
          ? state.completed_sessions + 1
          : state.completed_sessions;

      const nextState = Object.freeze({
        ...state,
        status: completed ? 'completed' : 'running',
        remaining_sec: nextRemaining,
        heartbeats: state.heartbeats + actualStep,
        completed_sessions: nextCompletedSessions,
        version: state.version + 1,
      });

      if (!completed) {
        return {
          state: nextState,
          changed: true,
          conflict: false,
          fallback: false,
          event: null,
          outboxMessage: null,
          feedback: {
            tone: 'running',
            message: `${currentPreset.label} running (${formatCountdown(nextState.remaining_sec)})`,
          },
        };
      }

      const { event, outboxMessage } = buildAtomicArtifacts({
        session: nextState,
        eventType: 'complete',
        prevValue: state.completed_sessions,
        eventId: ctx.nextId('EVNT'),
        outboxId: ctx.nextId('OUTB'),
        occurredAt: nowIso,
        idempotencyKey: command.idempotencyKey,
        tenant,
        source,
      });
      return {
        state: nextState,
        changed: true,
        conflict: false,
        fallback: false,
        event,
        outboxMessage,
        feedback: {
          tone: 'completed',
          message: currentPreset.countsTowardSession
            ? COPY.focusCompleted
            : COPY.breakCompleted,
        },
      };
    }

    default:
      return {
        state,
        changed: false,
        conflict: false,
        fallback: false,
        event: null,
        outboxMessage: null,
        feedback: { tone: 'neutral', message: COPY.defaultReady },
      };
  }
}
