import test from "node:test";
import assert from "node:assert/strict";
import {
  AdaptiveQualityController,
  FrameHistogram,
  QUALITY_LADDER,
  clampSettingsToQualityLevel,
  fpsBucket,
  percentile,
  summarizeFrameTimes,
} from "../../main/assets/game/src/perfMath.js";
import { PerfMonitor } from "../../main/assets/game/src/perfMonitor.js";

test("fpsBucket maps to the five analytics buckets at their edges", () => {
  assert.equal(fpsBucket(0), "<20");
  assert.equal(fpsBucket(19.9), "<20");
  assert.equal(fpsBucket(20), "20-29");
  assert.equal(fpsBucket(29.9), "20-29");
  assert.equal(fpsBucket(30), "30-44");
  assert.equal(fpsBucket(44.9), "30-44");
  assert.equal(fpsBucket(45), "45-59");
  assert.equal(fpsBucket(59), "45-59");
  assert.equal(fpsBucket(59.6), "60+");
  assert.equal(fpsBucket(120), "60+");
  assert.equal(fpsBucket(NaN), "<20");
  assert.equal(fpsBucket(undefined), "<20");
});

test("percentile uses nearest-rank and does not mutate input", () => {
  const vals = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
  const copy = vals.slice();
  assert.equal(percentile(vals, 50), 5);
  assert.equal(percentile(vals, 90), 9);
  assert.equal(percentile(vals, 95), 10);
  assert.equal(percentile(vals, 99), 10);
  assert.equal(percentile(vals, 0), 1);
  assert.equal(percentile(vals, 100), 10);
  assert.deepEqual(vals, copy);
  assert.equal(percentile([], 95), 0);
  assert.equal(percentile(new Float32Array([16, 17, 33]), 50), 17);
});

test("FrameHistogram percentiles match exact percentiles at 1 ms resolution", () => {
  const h = new FrameHistogram(250);
  const samples = [];
  for (let i = 0; i < 1000; i++) {
    const v = i < 950 ? 16 : i < 990 ? 40 : 120; // 5% > 33 ms, 1% very long
    samples.push(v);
    h.add(v);
  }
  assert.equal(h.count, 1000);
  assert.equal(h.percentile(50), percentile(samples, 50));
  assert.equal(h.percentile(95), percentile(samples, 95));
  assert.equal(h.percentile(99), percentile(samples, 99));
  assert.equal(h.percentile(99.5), 120);
  h.add(900); // overflow bin reports max seen
  assert.equal(h.percentile(100), 900);
  h.reset();
  assert.equal(h.count, 0);
  assert.equal(h.percentile(50), 0);
});

test("summarizeFrameTimes reports fps, tail latency and long frames", () => {
  const frames = Array(100).fill(16.667);
  frames[10] = 80;
  frames[20] = 60;
  const s = summarizeFrameTimes(frames, 50);
  assert.equal(s.frames, 100);
  assert.equal(s.longFrames, 2);
  assert.equal(s.maxMs, 80);
  assert.equal(s.fpsP50, 60);
  assert.ok(s.fpsAvg < 60 && s.fpsAvg > 55);
  assert.equal(summarizeFrameTimes([]).frames, 0);
});

test("quality ladder only ever lowers the user's settings", () => {
  const user = { pixelRatioCap: 1.5, particleQuality: "high", drawDistanceMode: "far" };
  assert.deepEqual(clampSettingsToQualityLevel(user, 0), user);
  const l1 = clampSettingsToQualityLevel(user, 1);
  assert.equal(l1.particleQuality, "low");
  assert.equal(l1.pixelRatioCap, 1.5);
  const l2 = clampSettingsToQualityLevel(user, 2);
  assert.equal(l2.pixelRatioCap, 1.0);
  const max = clampSettingsToQualityLevel(user, QUALITY_LADDER.length - 1);
  assert.equal(max.particleQuality, "off");
  assert.equal(max.drawDistanceMode, "near");
  assert.ok(max.pixelRatioCap < 1.0);
  // A user already on low settings is never raised.
  const frugal = { pixelRatioCap: 0.75, particleQuality: "off", drawDistanceMode: "near" };
  assert.deepEqual(clampSettingsToQualityLevel(frugal, 3), frugal);
  // Out-of-range levels clamp.
  assert.equal(clampSettingsToQualityLevel(user, 99).drawDistanceMode, "near");
});

test("adaptive controller steps down only after 10 s of sustained < 28 FPS", () => {
  const c = new AdaptiveQualityController({ thresholdFps: 28, sustainMs: 10000, cooldownMs: 10000 });
  let t = 0;
  for (; t < 10000; t += 1000) assert.equal(c.sample(20, t), null);
  const step = c.sample(20, 10000);
  assert.deepEqual(step, { from: 0, to: 1, label: QUALITY_LADDER[1].label });
  // A single good second resets the streak.
  assert.equal(c.sample(20, 15000), null);
  assert.equal(c.sample(40, 16000), null);
  for (t = 17000; t < 27000; t += 1000) assert.equal(c.sample(20, t), null);
  assert.equal(c.sample(20, 27000).to, 2);
  // resetStreak (pause/resume) restarts the timer.
  c.sample(20, 30000);
  c.resetStreak();
  assert.equal(c.sample(20, 38000), null);
  // Never exceeds the ladder.
  const c2 = new AdaptiveQualityController({ sustainMs: 0, cooldownMs: 0, maxLevel: 2 });
  c2.sample(1, 0);
  c2.sample(1, 1);
  assert.equal(c2.sample(1, 2), null);
  assert.equal(c2.level, 2);
});

test("PerfMonitor windows, summaries, fps bucket and quality step with a fake clock", () => {
  let now = 0;
  const sent = [];
  const steps = [];
  const pm = new PerfMonitor({
    getRenderer: () => ({ info: { render: { calls: 120, triangles: 50000 }, memory: { geometries: 40, textures: 12 }, programs: [1, 2] }, getPixelRatio: () => 1.35 }),
    getVehicleCount: () => 25,
    getContext: () => ({ mode: "driving" }),
    onQualityStep: (level) => steps.push(level),
    send: (name, params) => sent.push({ name, params }),
    now: () => now,
    summaryIntervalMs: 30000,
  });
  // 31 s at a sustained 20 FPS -> a step down roughly every 11 s, plus a 30 s summary.
  for (now = 0; now <= 31000; now += 50) pm.frame(now);
  assert.deepEqual(steps, [1, 2]);
  const names = sent.map((e) => e.name);
  assert.ok(names.includes("quality_step_down"));
  assert.ok(names.includes("perf_summary"));
  const bucket = sent.find((e) => e.name === "device_fps_bucket");
  assert.equal(bucket.params.bucket, "20-29");
  const summary = sent.find((e) => e.name === "perf_summary").params;
  assert.equal(summary.vehicles, 25);
  assert.equal(summary.draw_calls, 120);
  assert.equal(summary.frame_p95_ms, 50);
  assert.equal(summary.mode, "driving");

  // Pause gap is not counted as a long frame; resume latency is reported.
  pm.setPaused(true);
  now += 60000;
  pm.setPaused(false);
  now += 120;
  pm.frame(now);
  const resume = sent.find((e) => e.name === "resume_latency");
  assert.equal(resume.params.resume_ms, 120);
  const before = pm.matchLongFrames;
  now += 16;
  pm.frame(now);
  assert.equal(pm.matchLongFrames, before);

  const end = pm.sendSummary("match_end");
  assert.ok(end.match_frames > 500);
  assert.equal(end.match_fps_p50, 20);
  assert.equal(sent.filter((e) => e.name === "device_fps_bucket").at(-1).params.scope, "match");
});
