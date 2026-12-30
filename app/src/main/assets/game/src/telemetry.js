// Funnel analytics + JS error forwarding over the Android bridge.
//
// All analytics leave JS through ONE bridge method: AndroidBridge.logEvent(name, jsonParams).
// JS errors leave through AndroidBridge.reportJsError(message, stack, source).
// Names/params are pre-sanitized to Firebase Analytics limits so the Kotlin side can forward
// them to Firebase unchanged (see docs/TELEMETRY.md).
//
// The pure helpers (sanitize*, createErrorReporter, computeFunnelStage) are unit-tested in
// app/src/test/js/telemetry.test.mjs and must stay DOM-free.

export const FUNNEL_EVENTS = Object.freeze({
  STARTER_PART_INSTALLED: "starter_part_installed",
  FIRST_DRIVE_STARTED: "first_drive_started",
  CHECKPOINT_REACHED: "checkpoint_reached",
  MATCH_FINISHED: "match_finished",
  DEVICE_FPS_BUCKET: "device_fps_bucket",
  ABANDON_STAGE: "abandon_stage",
  PERF_SUMMARY: "perf_summary",
  QUALITY_STEP_DOWN: "quality_step_down",
  RESUME_LATENCY: "resume_latency",
});

// Firebase Analytics limits: event name <= 40 chars [A-Za-z0-9_] starting with a letter,
// <= 25 params, param name <= 40 chars, string value <= 100 chars.
const MAX_NAME = 40;
const MAX_PARAMS = 25;
const MAX_STRING = 100;
const RESERVED_PREFIXES = ["firebase_", "google_", "ga_"];

export function sanitizeEventName(name) {
  let s = String(name == null ? "" : name)
    .trim()
    .replace(/[^A-Za-z0-9_]/g, "_")
    .replace(/_+/g, "_");
  if (!/^[A-Za-z]/.test(s)) s = `e_${s}`;
  if (RESERVED_PREFIXES.some((p) => s.toLowerCase().startsWith(p))) s = `x_${s}`;
  s = s.slice(0, MAX_NAME).replace(/_+$/, "");
  return s || "unnamed_event";
}

/** Flattens to primitives, clamps counts/lengths; drops null/undefined/functions. */
export function sanitizeParams(params) {
  const out = {};
  if (!params || typeof params !== "object") return out;
  let n = 0;
  for (const [rawKey, rawVal] of Object.entries(params)) {
    if (n >= MAX_PARAMS) break;
    if (rawVal === null || rawVal === undefined || typeof rawVal === "function") continue;
    const key = sanitizeEventName(rawKey);
    let val = rawVal;
    if (typeof val === "boolean") val = val ? 1 : 0;
    else if (typeof val === "number") {
      if (!Number.isFinite(val)) continue;
      val = Math.round(val * 1000) / 1000;
    } else if (typeof val === "object") {
      try {
        val = JSON.stringify(val);
      } catch {
        continue;
      }
    }
    if (typeof val === "string") val = val.slice(0, MAX_STRING);
    out[key] = val;
    n++;
  }
  return out;
}

/**
 * Rate-limited, de-duplicating error reporter.
 * - Identical errors (same message + source + first stack frame) within dedupeMs are
 *   collapsed; the next one sent after the window carries `repeats`.
 * - At most maxPerWindow distinct reports per windowMs; overflow is counted as `dropped`
 *   and attached to the next report that gets through.
 */
export function createErrorReporter({ send, now = () => Date.now(), dedupeMs = 30000, windowMs = 60000, maxPerWindow = 10, maxLen = 2000 } = {}) {
  const lastSent = new Map(); // key -> { at, suppressed }
  let windowStart = -Infinity;
  let sentInWindow = 0;
  let dropped = 0;

  function keyOf(message, stack, source) {
    const firstFrame = String(stack || "")
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.startsWith("at ") || l.includes("@")) || "";
    return `${String(message).slice(0, 200)}|${source || ""}|${firstFrame}`;
  }

  function report(message, stack = "", source = "") {
    const t = now();
    const msg = String(message || "Unknown error").slice(0, maxLen);
    const key = keyOf(msg, stack, source);
    const prev = lastSent.get(key);
    if (prev && t - prev.at < dedupeMs) {
      prev.suppressed++;
      return false;
    }
    if (t - windowStart >= windowMs) {
      windowStart = t;
      sentInWindow = 0;
    }
    if (sentInWindow >= maxPerWindow) {
      dropped++;
      return false;
    }
    sentInWindow++;
    const repeats = prev ? prev.suppressed : 0;
    lastSent.set(key, { at: t, suppressed: 0 });
    if (lastSent.size > 200) lastSent.delete(lastSent.keys().next().value);
    const meta = [];
    if (repeats) meta.push(`repeats=${repeats}`);
    if (dropped) meta.push(`dropped=${dropped}`);
    dropped = 0;
    const src = meta.length ? `${source || ""} [${meta.join(",")}]` : String(source || "");
    try {
      send(msg, String(stack || "").slice(0, maxLen), src.slice(0, 300));
    } catch {
      // never let error reporting throw
    }
    return true;
  }

  return { report, _state: () => ({ sentInWindow, dropped, keys: lastSent.size }) };
}

/** Where in the first-session funnel the player currently is (used for abandon_stage). */
export function computeFunnelStage({ starterDone = 0, starterTotal = 4, hasDriven = false, checkpoints = 0, matchEnded = false } = {}) {
  if (matchEnded) return "finished";
  if (!hasDriven) {
    if (starterDone <= 0) return "garage_empty";
    if (starterDone < starterTotal) return "assembling";
    return "ready_not_driving";
  }
  if (checkpoints <= 0) return "driving_pre_cp1";
  return `racing_cp${checkpoints}`;
}

// ---------------------------------------------------------------------------------------
// Bridge transport (browser-only below this line)

function bridge() {
  return typeof window !== "undefined" ? window.AndroidBridge : undefined;
}

/** Ring of the last events for desktop debugging when no Android bridge exists. */
const localLog = [];

export function logEvent(name, params = {}) {
  const evName = sanitizeEventName(name);
  const clean = sanitizeParams(params);
  const b = bridge();
  try {
    if (b && typeof b.logEvent === "function") {
      b.logEvent(evName, JSON.stringify(clean));
      return;
    }
  } catch {
    // fall through to local log
  }
  localLog.push({ t: Date.now(), name: evName, params: clean });
  if (localLog.length > 200) localLog.shift();
  if (typeof window !== "undefined") window.__ddTelemetryLog = localLog;
}

let errorReporter = null;
let installed = false;

export function reportJsError(message, stack = "", source = "") {
  if (!errorReporter) {
    errorReporter = createErrorReporter({
      send: (m, s, src) => {
        const b = bridge();
        if (b && typeof b.reportJsError === "function") b.reportJsError(m, s, src);
        else if (typeof console !== "undefined") console.warn("[dd-js-error]", m, src);
      },
    });
  }
  return errorReporter.report(message, stack, source);
}

/** window.onerror + unhandledrejection → AndroidBridge.reportJsError (idempotent). */
export function installErrorForwarding() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (ev) => {
    if (!ev) return;
    // Resource load errors (img/script 404s) have no message; report the element instead.
    if (!ev.message && ev.target && ev.target !== window) {
      const t = ev.target;
      reportJsError(`Resource failed: <${(t.tagName || "?").toLowerCase()}>`, "", t.src || t.href || "");
      return;
    }
    const src = ev.filename ? `${ev.filename}:${ev.lineno || 0}:${ev.colno || 0}` : "window.onerror";
    reportJsError(ev.message || "Script error", ev.error && ev.error.stack ? ev.error.stack : "", src);
  }, true);
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev ? ev.reason : undefined;
    const msg = r && r.message ? r.message : String(r === undefined ? "Unhandled rejection" : r);
    reportJsError(`Unhandled rejection: ${msg}`, r && r.stack ? r.stack : "", "unhandledrejection");
  });
}

/**
 * Per-match funnel tracker. Fires each funnel milestone once per match and remembers
 * enough state to compute the abandon stage.
 */
export class FunnelTracker {
  constructor(send = logEvent) {
    this.send = send;
    this.sessionFinishes = 0; // matches finished earlier in this WebView session
    this.beginMatch({});
  }

  beginMatch({ track = "", humanCount = 1, seed = 0 } = {}) {
    this.track = track;
    this.humanCount = humanCount;
    this.seed = seed;
    this.fired = new Set();
    this.starterDone = 0;
    this.hasDriven = false;
    this.checkpoints = 0;
    this.matchEnded = false;
    this.abandonSent = new Set();
  }

  _base(extra) {
    return { track: this.track, humans: this.humanCount, prior_finishes: this.sessionFinishes, ...extra };
  }

  starterPartInstalled({ partId, slot, done, total = 4, elapsedS }) {
    this.starterDone = done;
    const key = `starter:${slot}`;
    if (this.fired.has(key)) return;
    this.fired.add(key);
    this.send(FUNNEL_EVENTS.STARTER_PART_INSTALLED, this._base({ part_id: partId, slot, starter_done: done, starter_total: total, complete: done >= total, elapsed_s: elapsedS }));
  }

  firstDriveStarted({ vehicleType, elapsedS }) {
    this.hasDriven = true;
    if (this.fired.has("first_drive")) return;
    this.fired.add("first_drive");
    this.send(FUNNEL_EVENTS.FIRST_DRIVE_STARTED, this._base({ vehicle: vehicleType, elapsed_s: elapsedS }));
  }

  checkpointReached({ index, label, crossed, total, elapsedS, rank }) {
    this.checkpoints = crossed;
    const key = `cp:${index}`;
    if (this.fired.has(key)) return;
    this.fired.add(key);
    this.send(FUNNEL_EVENTS.CHECKPOINT_REACHED, this._base({ cp_index: index, cp_label: label, crossed, total, elapsed_s: elapsedS, rank }));
  }

  matchFinished(params) {
    this.matchEnded = true;
    if (this.fired.has("finished")) return;
    this.fired.add("finished");
    this.send(FUNNEL_EVENTS.MATCH_FINISHED, this._base(params));
    this.sessionFinishes++;
  }

  stage() {
    return computeFunnelStage({ starterDone: this.starterDone, hasDriven: this.hasDriven, checkpoints: this.checkpoints, matchEnded: this.matchEnded });
  }

  /** trigger: leave_button | exit_dialog | app_background | return_lobby. No-op after finish. */
  abandon(trigger, elapsedS) {
    if (this.matchEnded) return false;
    if (this.abandonSent.has(trigger)) return false;
    this.abandonSent.add(trigger);
    this.send(FUNNEL_EVENTS.ABANDON_STAGE, this._base({ stage: this.stage(), trigger, elapsed_s: elapsedS, starter_done: this.starterDone, checkpoints: this.checkpoints }));
    return true;
  }
}
