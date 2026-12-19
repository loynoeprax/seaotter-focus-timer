import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TIMER_PRESETS,
  createIdGenerator,
} from '../src/contracts/timerContracts.mjs';
import {
  applyTimerCommand,
  createInitialSession,
  formatCountdown,
} from '../src/domain/timer.mjs';
import { createTimerService } from '../src/orchestration/timerService.mjs';
import { createOutboxWorker } from '../src/orchestration/outboxWorker.mjs';

test('presets and MM:SS countdown formatter cover 25m Focus, 5m Short Break, and 15m Long Break', () => {
  assert.equal(TIMER_PRESETS.focus_25m.durationSec, 1500);
  assert.equal(TIMER_PRESETS.short_break_5m.durationSec, 300);
  assert.equal(TIMER_PRESETS.long_break_15m.durationSec, 900);

  assert.equal(formatCountdown(1500), '25:00');
  assert.equal(formatCountdown(300), '05:00');
  assert.equal(formatCountdown(900), '15:00');
  assert.equal(formatCountdown(65), '01:05');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(-12), '00:00');
  assert.equal(formatCountdown(Number.NaN), '00:00');
});

test('focus cycle transitions, heartbeats, idempotent session counter, and invalid preset fallback', () => {
  let clockMs = Date.UTC(2026, 11, 20, 0, 0, 0);
  const nextId = createIdGenerator({ now: () => (clockMs += 10) });
  const initial = createInitialSession({ id: nextId('SESS') });

  assert.match(initial.id, /^SESS_[0-9A-HJKMNP-TV-Z]{13}$/);
  assert.equal(initial.remaining_sec, 1500);
  assert.equal(initial.heartbeats, 0);
  assert.equal(initial.completed_sessions, 0);

  const started = applyTimerCommand(initial, { type: 'START' }, { nextId });
  assert.equal(started.changed, true);
  assert.equal(started.state.status, 'running');
  assert.equal(started.event.event_type, 'start');
  assert.equal(started.event.session_id, initial.id);

  // Duplicate START while running is an idempotent no-op
  const duplicateStart = applyTimerCommand(started.state, { type: 'START' }, { nextId });
  assert.equal(duplicateStart.changed, false);
  assert.equal(duplicateStart.event, null);

  // Pause preserves remaining seconds
  const ticked = applyTimerCommand(started.state, { type: 'TICK', elapsedSec: 10 }, { nextId });
  assert.equal(ticked.state.remaining_sec, 1490);
  assert.equal(ticked.state.heartbeats, 10);

  const paused = applyTimerCommand(ticked.state, { type: 'PAUSE' }, { nextId });
  assert.equal(paused.state.status, 'paused');
  assert.equal(paused.state.remaining_sec, 1490);

  // Resume and finish full 25m Focus cycle
  const resumed = applyTimerCommand(paused.state, { type: 'START' }, { nextId });
  const completed = applyTimerCommand(resumed.state, { type: 'TICK', elapsedSec: 1500 }, { nextId });
  assert.equal(completed.state.status, 'completed');
  assert.equal(completed.state.remaining_sec, 0);
  assert.equal(completed.state.heartbeats, 1500);
  assert.equal(completed.state.completed_sessions, 1);
  assert.equal(completed.event.event_type, 'complete');

  // Extra zero-tick after completion must not double-increment completed_sessions
  const extraTick = applyTimerCommand(completed.state, { type: 'TICK', elapsedSec: 5 }, { nextId });
  assert.equal(extraTick.changed, false);
  assert.equal(extraTick.state.completed_sessions, 1);

  // Break completion does not increment focus session counter
  const shortBreak = applyTimerCommand(
    completed.state,
    { type: 'SELECT_PRESET', preset: 'short_break_5m' },
    { nextId },
  );
  assert.equal(shortBreak.state.remaining_sec, 300);
  const startBreak = applyTimerCommand(shortBreak.state, { type: 'START' }, { nextId });
  const doneBreak = applyTimerCommand(startBreak.state, { type: 'TICK', elapsedSec: 300 }, { nextId });
  assert.equal(doneBreak.state.status, 'completed');
  assert.equal(doneBreak.state.completed_sessions, 1);
  assert.equal(doneBreak.state.id, initial.id);

  // Invalid preset deterministically falls back to 25m Focus
  const fallback = applyTimerCommand(
    doneBreak.state,
    { type: 'SELECT_PRESET', preset: 'unknown_99m' },
    { nextId },
  );
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.state.preset, 'focus_25m');
  assert.equal(fallback.state.remaining_sec, 1500);
});

test('orchestrator enforces version check, idempotency key, bounded telemetry buffer, and transactional outbox dedup', async () => {
  const delivered = [];
  let failOnce = true;

  const service = createTimerService({
    maxTelemetryBuffer: 3,
    sink: async (msg) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('transient sink failure');
      }
      delivered.push(msg);
    },
  });

  const initialVersion = service.getSnapshot().session.version;

  // Stale version rejected
  const stale = service.dispatch({ type: 'START', expectedVersion: initialVersion + 99 });
  assert.equal(stale.conflict, true);
  assert.equal(stale.changed, false);

  // Idempotent command executes once
  const first = service.dispatch({
    type: 'START',
    expectedVersion: initialVersion,
    idempotencyKey: 'cmd-start-1',
  });
  const second = service.dispatch({
    type: 'START',
    expectedVersion: initialVersion,
    idempotencyKey: 'cmd-start-1',
  });
  assert.equal(first.changed, true);
  assert.equal(second.deduplicated, true);

  // Retry outbox after transient failure
  await service.flushOutbox();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].event_id, first.event.event_id);

  // Ring buffer caps cleanly at maxTelemetryBuffer (3)
  service.dispatch({ type: 'PAUSE' });
  service.dispatch({ type: 'RESET' });
  service.dispatch({ type: 'SELECT_PRESET', preset: 'long_break_15m' });
  service.dispatch({ type: 'START' });
  await service.flushOutbox();

  const snap = service.getSnapshot();
  assert.equal(snap.telemetry.length, 3);
  assert.equal(snap.session.resets_count, 1);
  assert.ok(snap.session.last_reset_at);

  // Outbox worker deduplicates identical (tenant, source, event_id)
  const workerDelivered = [];
  const worker = createOutboxWorker({ sink: (m) => workerDelivered.push(m) });
  const msg = { tenant: 't1', source: 's1', event_id: 'EVNT_0000000000001' };
  worker.enqueue(msg);
  worker.enqueue(msg);
  await worker.flush();
  assert.equal(workerDelivered.length, 1);
});
