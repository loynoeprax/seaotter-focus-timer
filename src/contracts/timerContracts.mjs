/**
 * Shared contracts, constants, and immutable TSID utilities for Focus Timer.
 * Layer: Shared Schema / Contracts (zero DOM or network dependencies).
 */

export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const TSID_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0, 0);
export const MAX_TELEMETRY_BUFFER = 100;
export const DEFAULT_TENANT_ID = 'local-sandbox';
export const DEFAULT_SOURCE_ID = 'focus-timer-ui';

/**
 * Locked preset definitions matching Living Spec v1.3:
 * 25m Focus (1500s), 5m Short Break (300s), 15m Long Break (900s).
 */
export const TIMER_PRESETS = Object.freeze({
  focus_25m: Object.freeze({
    id: 'focus_25m',
    label: '25m Focus',
    shortLabel: 'Focus',
    minutes: 25,
    durationSec: 25 * 60,
    countsTowardSession: true,
  }),
  short_break_5m: Object.freeze({
    id: 'short_break_5m',
    label: '5m Short Break',
    shortLabel: 'Short Break',
    minutes: 5,
    durationSec: 5 * 60,
    countsTowardSession: false,
  }),
  long_break_15m: Object.freeze({
    id: 'long_break_15m',
    label: '15m Long Break',
    shortLabel: 'Long Break',
    minutes: 15,
    durationSec: 15 * 60,
    countsTowardSession: false,
  }),
});

export const PRESET_ORDER = Object.freeze([
  'focus_25m',
  'short_break_5m',
  'long_break_15m',
]);

export const DEFAULT_PRESET_ID = 'focus_25m';

export const COPY = Object.freeze({
  defaultReady: 'Ready for input',
  paused: 'Countdown paused — resume anytime',
  focusCompleted: 'Focus session completed — session count updated',
  breakCompleted: 'Break interval completed — ready for next focus session',
  presetReady: 'Preset active — ready to start',
  invalidPresetFallback: 'Invalid timer preset — reverted to 25m Focus (25:00)',
  resetDone: 'Timer reset to full preset duration',
  alreadyReset: 'Timer is already at full preset duration',
  versionConflict: 'Stale state version rejected — synced to latest state',
  duplicateIgnored: 'Duplicate command ignored by idempotency guard',
});

/**
 * Encode a non-negative 64-bit BigInt into a 13-char zero-padded Crockford Base32 payload.
 * @param {bigint} value
 * @returns {string}
 */
export function encodeCrockford13(value) {
  let n = value < 0n ? 0n : value;
  const chars = new Array(13);
  for (let i = 12; i >= 0; i -= 1) {
    chars[i] = CROCKFORD_ALPHABET[Number(n & 31n)];
    n >>= 5n;
  }
  return chars.join('');
}

/**
 * Create a monotonic, immutable 18-char TSID generator (`AAAA_CCCCCCCCCCCCC`).
 * Identifiers are strictly monotonic and never reused once issued.
 *
 * @param {{ nodeId?: number, now?: () => number }} [options]
 */
export function createIdGenerator(options = {}) {
  const nodeId = BigInt((options.nodeId ?? 1) & 0xff);
  const now = options.now ?? (() => Date.now());
  let lastDeltaMs = 0n;
  let seq = 0n;

  /**
   * @param {string} prefix 4 uppercase ASCII letters (e.g., 'SESS', 'EVNT', 'OUTB')
   * @returns {string}
   */
  return function nextId(prefix) {
    if (!/^[A-Z]{4}$/.test(prefix)) {
      throw new Error(`Invalid TSID prefix "${prefix}": expected 4 uppercase ASCII letters.`);
    }
    const rawDelta = BigInt(Math.max(1, Math.floor(now() - TSID_EPOCH_MS)));
    if (rawDelta > lastDeltaMs) {
      lastDeltaMs = rawDelta;
      seq = 0n;
    } else {
      seq += 1n;
      if (seq > 0x1fffn) {
        lastDeltaMs += 1n;
        seq = 0n;
      }
    }
    const packed = (lastDeltaMs << 21n) | (nodeId << 13n) | seq;
    return `${prefix}_${encodeCrockford13(packed)}`;
  };
}

/**
 * Build a deterministic composite dedup key `(tenant, source, event_id)`.
 * @param {string} tenant
 * @param {string} source
 * @param {string} eventId
 * @returns {string}
 */
export function makeDedupKey(tenant, source, eventId) {
  return `${tenant}::${source}::${eventId}`;
}
