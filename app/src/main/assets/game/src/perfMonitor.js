// In-game performance monitor: rolling FPS, frame-time percentiles, long frames, JS heap,
// renderer.info, active vehicles, a hidden dev overlay, periodic bridge summaries and the
// adaptive-quality fallback hook. Pure math lives in perfMath.js.
import {
  AdaptiveQualityController,
  FrameHistogram,
  fpsBucket,
  round1,
  summarizeFrameTimes,
} from "./perfMath.js";
import { FUNNEL_EVENTS, logEvent } from "./telemetry.js";

const OVERLAY_STORAGE_KEY = "dd_perf_overlay";

export class PerfMonitor {
  /**
   * @param {object} opts
   * @param {() => any} opts.getRenderer       THREE.WebGLRenderer (renderer.info is read)
   * @param {() => number} opts.getVehicleCount active vehicles in the scene
   * @param {() => object} opts.getContext     extra context for summaries (mode, track, …)
   * @param {(level:number, step:object) => void} opts.onQualityStep apply a quality level
   * @param {() => boolean} opts.adaptiveEnabled
   */
  constructor({
    getRenderer,
    getVehicleCount = () => 0,
    getContext = () => ({}),
    onQualityStep = () => {},
    adaptiveEnabled = () => true,
    summaryIntervalMs = 30000,
    longFrameMs = 50,
    send = logEvent,
    now = () => performance.now(),
  } = {}) {
    this.getRenderer = getRenderer;
    this.getVehicleCount = getVehicleCount;
    this.getContext = getContext;
    this.onQualityStep = onQualityStep;
    this.adaptiveEnabled = adaptiveEnabled;
    this.summaryIntervalMs = summaryIntervalMs;
    this.longFrameMs = longFrameMs;
    this.send = send;
    this.now = now;

    this.window = new Float32Array(8192); // frame times for the current summary window
    this.windowLen = 0;
    this.matchHist = new FrameHistogram(250);
    this.matchLongFrames = 0;
    this.matchStartedAt = now();
    this.windowStartedAt = now();
    this.lastFrameAt = 0;
    this.gapPending = true; // next frame after start/pause has no valid delta

    // 1-second rolling FPS for the overlay & adaptive controller
    this._secFrames = 0;
    this._secStart = now();
    this.rollingFps = 0;
    this.adaptive = new AdaptiveQualityController({ thresholdFps: 28, sustainMs: 10000, cooldownMs: 10000 });

    this._resumeRequestedAt = 0;
    this._fpsBucketSent = false;
    this._summariesSent = 0;

    this.overlayEl = null;
    this.overlayVisible = false;
    this._overlayNextUpdate = 0;
    try {
      this.overlayVisible = typeof localStorage !== "undefined" && localStorage.getItem(OVERLAY_STORAGE_KEY) === "1";
    } catch {
      this.overlayVisible = false;
    }
  }

  // ---- lifecycle hooks -------------------------------------------------------------------

  beginMatch() {
    this.matchHist.reset();
    this.matchLongFrames = 0;
    this.matchStartedAt = this.now();
    this.windowLen = 0;
    this.windowStartedAt = this.now();
    this.gapPending = true;
    this.adaptive.resetStreak();
  }

  /** Call from setPaused(). Pausing discards the frame gap; resuming measures resume latency. */
  setPaused(paused) {
    this.gapPending = true;
    this.adaptive.resetStreak();
    if (paused) {
      this._resumeRequestedAt = 0;
    } else {
      this._resumeRequestedAt = this.now();
    }
  }

  /** Call after a WebGL context loss/restore or any known stall (shader compile, world rebuild). */
  markDiscontinuity() {
    this.gapPending = true;
    this.adaptive.resetStreak();
  }

  /** Call once per RENDERED frame, after renderer.render(). */
  frame(nowMs) {
    const t = nowMs;
    if (this._resumeRequestedAt) {
      const resumeMs = t - this._resumeRequestedAt;
      this._resumeRequestedAt = 0;
      this.send(FUNNEL_EVENTS.RESUME_LATENCY, { resume_ms: Math.round(resumeMs), ...this._ctx() });
    }
    if (this.gapPending || !this.lastFrameAt) {
      this.gapPending = false;
      this.lastFrameAt = t;
      this._secStart = t;
      this._secFrames = 0;
      return;
    }
    const dt = t - this.lastFrameAt;
    this.lastFrameAt = t;
    if (dt <= 0) return;
    if (dt > 2000) {
      // Treat multi-second gaps as a pause the lifecycle didn't tell us about.
      this.adaptive.resetStreak();
      this._secStart = t;
      this._secFrames = 0;
      return;
    }

    if (this.windowLen < this.window.length) this.window[this.windowLen++] = dt;
    this.matchHist.add(dt);
    if (dt > this.longFrameMs) this.matchLongFrames++;

    this._secFrames++;
    const secElapsed = t - this._secStart;
    if (secElapsed >= 1000) {
      this.rollingFps = (this._secFrames * 1000) / secElapsed;
      this._secFrames = 0;
      this._secStart = t;
      if (this.adaptiveEnabled()) {
        const step = this.adaptive.sample(this.rollingFps, t);
        if (step) {
          this.send(FUNNEL_EVENTS.QUALITY_STEP_DOWN, { from_level: step.from, to_level: step.to, step: step.label, fps: round1(this.rollingFps), ...this._ctx() });
          try {
            this.onQualityStep(step.to, step);
          } catch {
            // ignore
          }
          this.markDiscontinuity();
        }
      }
    }

    if (t - this.windowStartedAt >= this.summaryIntervalMs) {
      this.sendSummary("interval");
    }
    if (this.overlayVisible && t >= this._overlayNextUpdate) {
      this._overlayNextUpdate = t + 500;
      this._renderOverlay();
    }
  }

  // ---- reporting ---------------------------------------------------------------------------

  _ctx() {
    try {
      return this.getContext() || {};
    } catch {
      return {};
    }
  }

  readRendererInfo() {
    const r = this.getRenderer && this.getRenderer();
    const info = r && r.info;
    if (!info) return {};
    return {
      draw_calls: info.render ? info.render.calls : 0,
      triangles: info.render ? info.render.triangles : 0,
      geometries: info.memory ? info.memory.geometries : 0,
      textures: info.memory ? info.memory.textures : 0,
      programs: Array.isArray(info.programs) ? info.programs.length : undefined,
      pixel_ratio: typeof r.getPixelRatio === "function" ? round1(r.getPixelRatio()) : undefined,
    };
  }

  readHeap() {
    const m = typeof performance !== "undefined" ? performance.memory : undefined;
    if (!m || !m.usedJSHeapSize) return {};
    return {
      heap_used_mb: round1(m.usedJSHeapSize / 1048576),
      heap_limit_mb: round1(m.jsHeapSizeLimit / 1048576),
    };
  }

  /** Snapshot of the current summary window (does not reset it). */
  snapshot() {
    const s = summarizeFrameTimes(this.window.subarray(0, this.windowLen), this.longFrameMs);
    return {
      fps: round1(this.rollingFps),
      fps_avg: s.fpsAvg,
      fps_p50: s.fpsP50,
      frame_p50_ms: s.p50Ms,
      frame_p95_ms: s.p95Ms,
      frame_p99_ms: s.p99Ms,
      frame_max_ms: s.maxMs,
      long_frames: s.longFrames,
      frames: s.frames,
      vehicles: this._safeVehicleCount(),
      quality_level: this.adaptive.level,
      fps_bucket: fpsBucket(s.fpsP50),
      ...this.readHeap(),
      ...this.readRendererInfo(),
    };
  }

  _safeVehicleCount() {
    try {
      return this.getVehicleCount() | 0;
    } catch {
      return 0;
    }
  }

  /** reason: "interval" | "match_end". Resets the window. */
  sendSummary(reason = "interval") {
    const snap = this.snapshot();
    const windowS = round1((this.now() - this.windowStartedAt) / 1000);
    this.windowLen = 0;
    this.windowStartedAt = this.now();
    if (!snap.frames && reason === "interval") return null;
    const payload = { reason, window_s: windowS, ...snap, ...this._ctx() };
    if (reason === "match_end") {
      const p50 = this.matchHist.percentile(50);
      payload.match_frames = this.matchHist.count;
      payload.match_fps_p50 = round1(p50 > 0 ? 1000 / p50 : 0);
      payload.match_frame_p95_ms = this.matchHist.percentile(95);
      payload.match_frame_p99_ms = this.matchHist.percentile(99);
      payload.match_long_frames = this.matchLongFrames;
      payload.match_s = round1((this.now() - this.matchStartedAt) / 1000);
      this.send(FUNNEL_EVENTS.DEVICE_FPS_BUCKET, { bucket: fpsBucket(payload.match_fps_p50), fps_p50: payload.match_fps_p50, scope: "match", quality_level: this.adaptive.level });
    } else if (!this._fpsBucketSent && snap.frames > 120) {
      // First full window of the session: a quick per-device bucket even if the match never ends.
      this._fpsBucketSent = true;
      this.send(FUNNEL_EVENTS.DEVICE_FPS_BUCKET, { bucket: snap.fps_bucket, fps_p50: snap.fps_p50, scope: "first_window", quality_level: this.adaptive.level });
    }
    this._summariesSent++;
    this.send(FUNNEL_EVENTS.PERF_SUMMARY, payload);
    return payload;
  }

  // ---- dev overlay -------------------------------------------------------------------------

  setOverlayVisible(visible, persist = true) {
    this.overlayVisible = Boolean(visible);
    if (persist) {
      try {
        localStorage.setItem(OVERLAY_STORAGE_KEY, this.overlayVisible ? "1" : "0");
      } catch {
        // ignore
      }
    }
    if (typeof document === "undefined") return;
    if (this.overlayVisible) {
      this._ensureOverlay();
      this.overlayEl.style.display = "block";
      this._renderOverlay();
    } else if (this.overlayEl) {
      this.overlayEl.style.display = "none";
    }
  }

  toggleOverlay() {
    this.setOverlayVisible(!this.overlayVisible);
  }

  /** N taps within windowMs on `el` toggles the overlay. */
  bindTapToggle(el, taps = 5, windowMs = 2500) {
    if (!el) return;
    let stamps = [];
    el.addEventListener("pointerdown", () => {
      const t = this.now();
      stamps = stamps.filter((s) => t - s < windowMs);
      stamps.push(t);
      if (stamps.length >= taps) {
        stamps = [];
        this.toggleOverlay();
      }
    });
  }

  _ensureOverlay() {
    if (this.overlayEl || typeof document === "undefined") return;
    const el = document.createElement("pre");
    el.id = "perf-overlay";
    el.setAttribute("aria-hidden", "true");
    Object.assign(el.style, {
      position: "absolute",
      left: "max(8px, env(safe-area-inset-left))",
      bottom: "max(8px, env(safe-area-inset-bottom))",
      zIndex: "60",
      margin: "0",
      padding: "6px 8px",
      background: "rgba(0,0,0,0.72)",
      color: "#7CFFB2",
      font: "11px/1.25 monospace",
      borderRadius: "6px",
      pointerEvents: "none",
      whiteSpace: "pre",
    });
    (document.getElementById("game-root") || document.body).appendChild(el);
    this.overlayEl = el;
  }

  _renderOverlay() {
    if (!this.overlayEl) this._ensureOverlay();
    if (!this.overlayEl) return;
    const s = this.snapshot();
    const lines = [
      `FPS ${s.fps.toFixed(0)}  p50 ${s.fps_p50}  [${s.fps_bucket}]`,
      `frame p95 ${s.frame_p95_ms}ms  p99 ${s.frame_p99_ms}ms  max ${s.frame_max_ms}`,
      `long>${this.longFrameMs}ms ${s.long_frames} (match ${this.matchLongFrames})`,
      `draws ${s.draw_calls ?? "?"}  tris ${s.triangles ?? "?"}`,
      `geo ${s.geometries ?? "?"}  tex ${s.textures ?? "?"}  prog ${s.programs ?? "?"}`,
      `heap ${s.heap_used_mb ?? "n/a"}/${s.heap_limit_mb ?? "n/a"} MB  pr ${s.pixel_ratio ?? "?"}`,
      `vehicles ${s.vehicles}  quality L${s.quality_level}`,
    ];
    this.overlayEl.textContent = lines.join("\n");
  }
}
