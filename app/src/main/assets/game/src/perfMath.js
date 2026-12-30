// Pure, DOM-free helpers for performance profiling & adaptive quality.
// Everything here is unit-tested in app/src/test/js/perfMath.test.mjs.

/** Analytics bucket for a device's sustained FPS. */
export const FPS_BUCKETS = ["<20", "20-29", "30-44", "45-59", "60+"];

export function fpsBucket(fps) {
  const f = Number(fps);
  if (!Number.isFinite(f) || f < 20) return "<20";
  if (f < 30) return "20-29";
  if (f < 45) return "30-44";
  if (f < 59.5) return "45-59"; // 59.5+ rounds to a 60 Hz display's vsync rate
  return "60+";
}

/**
 * Nearest-rank percentile of an array of numbers (unsorted is fine; input is not mutated).
 * p in [0, 100]. Returns 0 for an empty input.
 */
export function percentile(values, p) {
  const n = values ? values.length : 0;
  if (!n) return 0;
  const sorted = Array.prototype.slice.call(values).sort((a, b) => a - b);
  const clampedP = Math.min(100, Math.max(0, Number(p) || 0));
  if (clampedP === 0) return sorted[0];
  const rank = Math.ceil((clampedP / 100) * n);
  return sorted[Math.min(n, Math.max(1, rank)) - 1];
}

/**
 * Fixed-memory frame-time histogram (1 ms bins up to maxMs, overflow bin above).
 * Used for whole-match percentiles where keeping every sample would grow unbounded.
 */
export class FrameHistogram {
  constructor(maxMs = 250) {
    this.maxMs = Math.max(1, Math.floor(maxMs));
    this.bins = new Uint32Array(this.maxMs + 2); // [0..maxMs] + overflow
    this.count = 0;
    this.sumMs = 0;
    this.maxSeenMs = 0;
  }

  add(ms) {
    const v = Number(ms);
    if (!Number.isFinite(v) || v < 0) return;
    const idx = v > this.maxMs ? this.maxMs + 1 : Math.round(v);
    this.bins[idx]++;
    this.count++;
    this.sumMs += v;
    if (v > this.maxSeenMs) this.maxSeenMs = v;
  }

  reset() {
    this.bins.fill(0);
    this.count = 0;
    this.sumMs = 0;
    this.maxSeenMs = 0;
  }

  /** Nearest-rank percentile in ms (1 ms resolution; overflow bin reports the max seen). */
  percentile(p) {
    if (!this.count) return 0;
    const clampedP = Math.min(100, Math.max(0, Number(p) || 0));
    const rank = Math.max(1, Math.ceil((clampedP / 100) * this.count));
    let seen = 0;
    for (let i = 0; i < this.bins.length; i++) {
      seen += this.bins[i];
      if (seen >= rank) return i > this.maxMs ? this.maxSeenMs : i;
    }
    return this.maxSeenMs;
  }

  mean() {
    return this.count ? this.sumMs / this.count : 0;
  }
}

/** Frame-time stats for a list of frame durations (ms). */
export function summarizeFrameTimes(frameMs, longFrameMs = 50) {
  const n = frameMs ? frameMs.length : 0;
  if (!n) {
    return { frames: 0, fpsAvg: 0, fpsP50: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, longFrames: 0 };
  }
  let sum = 0;
  let max = 0;
  let longFrames = 0;
  for (let i = 0; i < n; i++) {
    const v = frameMs[i];
    sum += v;
    if (v > max) max = v;
    if (v > longFrameMs) longFrames++;
  }
  const p50 = percentile(frameMs, 50);
  return {
    frames: n,
    fpsAvg: round1(sum > 0 ? (n * 1000) / sum : 0),
    fpsP50: round1(p50 > 0 ? 1000 / p50 : 0),
    p50Ms: round1(p50),
    p95Ms: round1(percentile(frameMs, 95)),
    p99Ms: round1(percentile(frameMs, 99)),
    maxMs: round1(max),
    longFrames,
  };
}

export function round1(v) {
  return Math.round(Number(v) * 10) / 10;
}

/**
 * Quality ladder for the adaptive fallback. Each step only ever LOWERS a setting relative
 * to the user's own choice (see clampSettingsToQualityLevel). The game has no shadow maps
 * (contact-shadow planes only), so the knobs are pixel ratio, particles and draw distance.
 */
export const QUALITY_LADDER = [
  { level: 0, label: "user" },
  { level: 1, label: "particles_low", particleQuality: "low" },
  { level: 2, label: "pixel_ratio_1.0", particleQuality: "low", pixelRatioCap: 1.0 },
  { level: 3, label: "draw_standard", particleQuality: "low", pixelRatioCap: 1.0, drawDistanceMode: "standard" },
  { level: 4, label: "particles_off", particleQuality: "off", pixelRatioCap: 0.9, drawDistanceMode: "standard" },
  { level: 5, label: "draw_near", particleQuality: "off", pixelRatioCap: 0.8, drawDistanceMode: "near" },
];

const PARTICLE_RANK = { off: 0, low: 1, high: 2 };
const DRAW_RANK = { near: 0, standard: 1, far: 2 };

/** Returns a copy of settings with every knob at min(user choice, ladder level). */
export function clampSettingsToQualityLevel(settings, level) {
  const out = { ...(settings || {}) };
  const step = QUALITY_LADDER[Math.min(QUALITY_LADDER.length - 1, Math.max(0, level | 0))];
  if (!step || step.level === 0) return out;
  if (step.particleQuality) {
    const cur = out.particleQuality || "high";
    if ((PARTICLE_RANK[step.particleQuality] ?? 2) < (PARTICLE_RANK[cur] ?? 2)) out.particleQuality = step.particleQuality;
  }
  if (step.drawDistanceMode) {
    const cur = out.drawDistanceMode || "far";
    if ((DRAW_RANK[step.drawDistanceMode] ?? 2) < (DRAW_RANK[cur] ?? 2)) out.drawDistanceMode = step.drawDistanceMode;
  }
  if (typeof step.pixelRatioCap === "number") {
    const cur = Number(out.pixelRatioCap) || 1.35;
    out.pixelRatioCap = Math.min(cur, step.pixelRatioCap);
  }
  return out;
}

/**
 * Detects sustained low FPS and steps the quality ladder down (never up within a session,
 * to avoid oscillation). Feed it a smoothed FPS sample ~once per second.
 */
export class AdaptiveQualityController {
  constructor({ thresholdFps = 28, sustainMs = 10000, cooldownMs = 10000, maxLevel = QUALITY_LADDER.length - 1 } = {}) {
    this.thresholdFps = thresholdFps;
    this.sustainMs = sustainMs;
    this.cooldownMs = cooldownMs;
    this.maxLevel = maxLevel;
    this.level = 0;
    this._lowSince = null;
    this._lastStepAt = -Infinity;
  }

  /** Discard the current low-FPS streak (e.g. after pause/resume or a context loss). */
  resetStreak() {
    this._lowSince = null;
  }

  /** @returns {null | {from:number,to:number,label:string}} a step-down to apply, if any. */
  sample(fps, nowMs) {
    if (this.level >= this.maxLevel) return null;
    if (!(Number(fps) < this.thresholdFps)) {
      this._lowSince = null;
      return null;
    }
    if (this._lowSince === null) this._lowSince = nowMs;
    if (nowMs - this._lowSince < this.sustainMs) return null;
    if (nowMs - this._lastStepAt < this.cooldownMs) return null;
    const from = this.level;
    this.level = Math.min(this.maxLevel, this.level + 1);
    this._lastStepAt = nowMs;
    this._lowSince = nowMs; // require another full sustained window before the next step
    return { from, to: this.level, label: QUALITY_LADDER[this.level].label };
  }
}
