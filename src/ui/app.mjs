/**
 * Focus Timer Browser Presentation & Controller.
 * Layer: Presentation (src/ui/app.mjs) — delegates all state rules to timerService & pure domain.
 */

import { PRESET_ORDER, TIMER_PRESETS } from '../contracts/timerContracts.mjs';
import { formatCountdown, getPreset } from '../domain/timer.mjs';
import { createTimerService } from '../orchestration/timerService.mjs';

const STATUS_LABELS = {
  idle: 'Idle',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
};

const ICON_PLAY = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
const ICON_PAUSE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="9" y1="5" x2="9" y2="19"/><line x1="15" y1="5" x2="15" y2="19"/></svg>`;
const ICON_RESET = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;

function formatUtcClock(isoString) {
  if (!isoString) return '--:--:--';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toISOString().slice(11, 19);
}

/**
 * Mount the Focus Timer application into the root DOM container.
 *
 * @param {HTMLElement} root
 */
export function mountFocusTimer(root) {
  const service = createTimerService();
  let lastTickAtMs = null;
  let intervalId = null;

  const els = {
    statusBadge: root.querySelector('[data-el="status-badge"]'),
    statusLabel: root.querySelector('[data-el="status-label"]'),
    presetRail: root.querySelector('[data-el="preset-rail"]'),
    presetCaption: root.querySelector('[data-el="preset-caption"]'),
    countdown: root.querySelector('[data-el="countdown"]'),
    progressFill: root.querySelector('[data-el="progress-fill"]'),
    toggleBtn: root.querySelector('[data-el="toggle-btn"]'),
    resetBtn: root.querySelector('[data-el="reset-btn"]'),
    feedbackBar: root.querySelector('[data-el="feedback-bar"]'),
    feedbackText: root.querySelector('[data-el="feedback-text"]'),
    sessionIdTag: root.querySelector('[data-el="session-id"]'),
    sessionsCount: root.querySelector('[data-el="sessions-count"]'),
    heartbeatsCount: root.querySelector('[data-el="heartbeats-count"]'),
    resetsCount: root.querySelector('[data-el="resets-count"]'),
    outboxBadge: root.querySelector('[data-el="outbox-badge"]'),
    telemetryList: root.querySelector('[data-el="telemetry-list"]'),
  };

  function syncClockLoop(status) {
    if (status === 'running') {
      if (intervalId === null) {
        lastTickAtMs = Date.now();
        intervalId = window.setInterval(() => {
          const nowMs = Date.now();
          const elapsedSec = Math.floor((nowMs - lastTickAtMs) / 1000);
          if (elapsedSec >= 1) {
            lastTickAtMs += elapsedSec * 1000;
            const current = service.getSnapshot().session;
            service.dispatch({
              type: 'TICK',
              elapsedSec,
              expectedVersion: current.version,
            });
          }
        }, 250);
      }
    } else if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
      lastTickAtMs = null;
    }
  }

  function renderPresetButtons(activePresetId) {
    const buttons = els.presetRail.querySelectorAll('[data-preset]');
    for (const btn of buttons) {
      const isSelected = btn.getAttribute('data-preset') === activePresetId;
      btn.setAttribute('aria-pressed', String(isSelected));
    }
  }

  function renderTelemetry(events) {
    els.telemetryList.textContent = '';
    if (!events.length) {
      const li = document.createElement('li');
      li.className = 'telemetry-empty';
      li.textContent = 'No lifecycle events yet — press Start or switch a preset.';
      els.telemetryList.appendChild(li);
      return;
    }

    const recent = events.slice(-5).reverse();
    for (const ev of recent) {
      const li = document.createElement('li');
      li.className = 'telemetry-row';

      const left = document.createElement('div');
      left.className = 'telemetry-left';

      const chip = document.createElement('span');
      chip.className = 'event-type-chip';
      chip.setAttribute('data-type', ev.event_type);
      chip.textContent = ev.event_type;

      const idSpan = document.createElement('span');
      idSpan.className = 'event-id';
      idSpan.textContent = ev.event_id;

      left.appendChild(chip);
      left.appendChild(idSpan);

      const timeSpan = document.createElement('span');
      timeSpan.className = 'event-time';
      timeSpan.textContent = formatUtcClock(ev.occurred_at);

      li.appendChild(left);
      li.appendChild(timeSpan);
      els.telemetryList.appendChild(li);
    }
  }

  function render(snapshot) {
    const { session, telemetry, feedback, outbox } = snapshot;
    const preset = getPreset(session.preset) ?? TIMER_PRESETS.focus_25m;
    const formatted = formatCountdown(session.remaining_sec);

    syncClockLoop(session.status);

    // Document title reflects live countdown while running
    document.title =
      session.status === 'running'
        ? `${formatted} · ${preset.shortLabel} — Focus Timer`
        : 'Focus Timer · SeaOtter';

    els.statusBadge.setAttribute('data-status', session.status);
    els.statusLabel.textContent = STATUS_LABELS[session.status] ?? session.status;

    renderPresetButtons(session.preset);
    els.presetCaption.textContent = preset.label;
    els.countdown.textContent = formatted;

    const elapsedRatio =
      preset.durationSec > 0
        ? Math.min(100, Math.max(0, ((preset.durationSec - session.remaining_sec) / preset.durationSec) * 100))
        : 0;
    els.progressFill.style.width = `${elapsedRatio.toFixed(2)}%`;

    if (session.status === 'running') {
      els.toggleBtn.innerHTML = `${ICON_PAUSE}<span>Pause</span>`;
      els.toggleBtn.setAttribute('aria-label', 'Pause timer');
    } else if (session.status === 'paused') {
      els.toggleBtn.innerHTML = `${ICON_PLAY}<span>Resume</span>`;
      els.toggleBtn.setAttribute('aria-label', 'Resume timer');
    } else if (session.status === 'completed') {
      els.toggleBtn.innerHTML = `${ICON_PLAY}<span>Start Again</span>`;
      els.toggleBtn.setAttribute('aria-label', 'Start preset again');
    } else {
      els.toggleBtn.innerHTML = `${ICON_PLAY}<span>Start ${preset.shortLabel}</span>`;
      els.toggleBtn.setAttribute('aria-label', `Start ${preset.label}`);
    }

    const canReset = !(
      session.status === 'idle' && session.remaining_sec === preset.durationSec
    );
    els.resetBtn.disabled = !canReset;
    els.resetBtn.innerHTML = `${ICON_RESET}<span>Reset</span>`;

    els.feedbackBar.setAttribute('data-tone', feedback.tone || 'neutral');
    els.feedbackText.textContent = feedback.message;

    els.sessionIdTag.textContent = session.id;
    els.sessionsCount.textContent = String(session.completed_sessions);
    els.heartbeatsCount.textContent = String(session.heartbeats);
    els.resetsCount.textContent = String(session.resets_count);
    els.outboxBadge.textContent = `Outbox ${outbox.delivered} synced`;

    renderTelemetry(telemetry);
  }

  // Event listeners (immediate execution, zero blocking dialogs)
  els.presetRail.addEventListener('click', (event) => {
    const target = event.target.closest('[data-preset]');
    if (!target) return;
    const presetId = target.getAttribute('data-preset');
    const current = service.getSnapshot().session;
    service.dispatch({
      type: 'SELECT_PRESET',
      preset: presetId,
      expectedVersion: current.version,
    });
  });

  els.toggleBtn.addEventListener('click', () => {
    const current = service.getSnapshot().session;
    service.dispatch({
      type: current.status === 'running' ? 'PAUSE' : 'START',
      expectedVersion: current.version,
    });
  });

  els.resetBtn.addEventListener('click', () => {
    const current = service.getSnapshot().session;
    service.dispatch({
      type: 'RESET',
      expectedVersion: current.version,
    });
  });

  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const current = service.getSnapshot().session;
    if (event.code === 'Space' && tag !== 'BUTTON') {
      event.preventDefault();
      service.dispatch({
        type: current.status === 'running' ? 'PAUSE' : 'START',
        expectedVersion: current.version,
      });
    } else if (event.key === 'r' || event.key === 'R') {
      service.dispatch({ type: 'RESET', expectedVersion: current.version });
    } else if (event.key === '1' || event.key === '2' || event.key === '3') {
      const presetId = PRESET_ORDER[Number(event.key) - 1];
      if (presetId) {
        service.dispatch({
          type: 'SELECT_PRESET',
          preset: presetId,
          expectedVersion: current.version,
        });
      }
    }
  });

  const unsubscribe = service.subscribe(render);

  return {
    service,
    destroy() {
      syncClockLoop('idle');
      unsubscribe();
    },
  };
}

const appRoot = document.getElementById('focus-timer-app');
if (appRoot) {
  window.__FOCUS_TIMER__ = mountFocusTimer(appRoot);
}
