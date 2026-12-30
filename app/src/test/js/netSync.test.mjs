import test from "node:test";
import assert from "node:assert/strict";
import {
  SEND_POLICY,
  RENDER_POLICY,
  wrapAngle,
  quantize,
  quantizeState,
  computeSendInterval,
  shouldSendState,
  createSendGate,
  stepSendGate,
  createRemoteTrack,
  pushSnapshot,
  pushSnapshotSmooth,
  sampleTrack,
  sampleAt,
  interpDelayFor,
  smoothVisual,
  isTrackStale,
} from "../../main/assets/game/src/netSync.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);

const base = {
  x: 0, y: 0, z: 0, yaw: 0, speed: 0,
  alive: true, health: 100, chassisType: "starter_truck", partsLevel: 0,
  placement: 3, checkpointsCrossed: 0, stormPhase: 0,
};

test("wrapAngle / quantize", () => {
  close(wrapAngle(Math.PI * 3), Math.PI, 1e-9);
  close(wrapAngle(-Math.PI * 2.5), -Math.PI / 2, 1e-9);
  assert.equal(wrapAngle(NaN), 0);
  assert.equal(quantize(1.234, 0.1), 1.2);
  assert.equal(quantize(0.1 + 0.2, 0.1), 0.3);
  assert.equal(quantize(Infinity, 0.1), 0);
  const q = quantizeState({ ...base, x: 12.3456, yaw: 7.0, speed: 33.333 });
  assert.equal(q.x, 12.3);
  assert.equal(q.speed, 33.3);
  assert.ok(q.yaw >= -Math.PI && q.yaw <= Math.PI);
  assert.equal(q.health, 100); // non-transform fields untouched
});

test("send interval: hot when fast and near a rival, cold when idle/far/garage/solo", () => {
  const hot = computeSendInterval({ speed: 40, nearestRivalDist: 20, mode: "driving" });
  assert.equal(hot, SEND_POLICY.minIntervalSec);
  assert.equal(computeSendInterval({ speed: 40, nearestRivalDist: Infinity, mode: "driving" }), 1.0);
  assert.equal(computeSendInterval({ speed: 40, nearestRivalDist: 900, mode: "driving" }), 1.0);
  assert.equal(computeSendInterval({ speed: 0, nearestRivalDist: 10, mode: "showroom" }), 1.0);
  assert.equal(computeSendInterval({ speed: 30, nearestRivalDist: 10, inGarage: true }), 1.0);
  assert.equal(computeSendInterval({ speed: 30, nearestRivalDist: 10, matchEnded: true }), 1.0);
  const parkedNear = computeSendInterval({ speed: 0, nearestRivalDist: 20, mode: "driving" });
  assert.ok(parkedNear > hot && parkedNear < 1.0, `parked near = ${parkedNear}`);
  const mid = computeSendInterval({ speed: 20, nearestRivalDist: 200, mode: "driving" });
  assert.ok(mid > hot && mid < 1.0);
  const race = computeSendInterval({ speed: 20, nearestRivalDist: 300, mode: "driving", closeRace: true });
  assert.ok(race < mid, "close race raises the rate");
  const foot = computeSendInterval({ speed: 5, nearestRivalDist: 20, mode: "on_foot" });
  assert.ok(foot > computeSendInterval({ speed: 5, nearestRivalDist: 20, mode: "driving" }));
  // monotonic in distance
  let prev = 0;
  for (const d of [0, 50, 100, 200, 300, 399, 500]) {
    const v = computeSendInterval({ speed: 30, nearestRivalDist: d, mode: "driving" });
    assert.ok(v >= prev);
    prev = v;
  }
});

test("shouldSendState: dead-reckoning threshold, discrete changes, keepalives", () => {
  assert.equal(shouldSendState(null, base, 0, 0.15).send, true);
  // Straight line at constant speed is perfectly predicted -> skipped until keepalive
  const cruising = { ...base, speed: 30, yaw: 0.5 };
  const after = (sec) => ({ ...cruising, x: Math.sin(0.5) * 30 * sec, z: Math.cos(0.5) * 30 * sec });
  assert.equal(shouldSendState(cruising, after(0.5), 0.5, 0.15).send, false);
  assert.deepEqual(shouldSendState(cruising, after(1.0), 1.0, 0.15), { send: true, reason: "keepalive" });
  // Turning breaks the prediction
  const turned = { ...after(0.3), yaw: 0.7 };
  assert.equal(shouldSendState(cruising, turned, 0.3, 0.15).send, true);
  // Position error beyond threshold
  const drifted = { ...after(0.3), x: after(0.3).x + 2 };
  assert.equal(shouldSendState(cruising, drifted, 0.3, 0.15).reason, "position");
  // But never faster than the current interval for transform-only changes
  assert.equal(shouldSendState(cruising, drifted, 0.3, 0.5).reason, "interval");
  // Discrete changes bypass the interval (still >= hot interval)
  assert.equal(shouldSendState(base, { ...base, health: 80 }, 0.2, 1.0).reason, "changed:health");
  assert.equal(shouldSendState(base, { ...base, health: 80 }, 0.05, 1.0).send, false);
  assert.equal(shouldSendState(base, { ...base, alive: false }, 0.2, 1.0).send, true);
  // Idle player: only the 3 s keepalive
  assert.equal(shouldSendState(base, base, 2.9, 1.0).send, false);
  assert.equal(shouldSendState(base, base, 3.0, 1.0).reason, "keepalive");
});

test("send gate: 60 fps idle solo player sends ~once per 3 s; hot chase is capped near 6.7/s", () => {
  const dt = 1 / 60;
  const idle = createSendGate();
  for (let i = 0; i < 60 * 30; i++) {
    stepSendGate(idle, dt, base, { speed: 0, nearestRivalDist: Infinity, mode: "driving" });
  }
  assert.ok(idle.sent >= 10 && idle.sent <= 12, `idle sent ${idle.sent} in 30 s`);

  // Weaving at speed right next to a rival: prediction keeps failing.
  const hot = createSendGate();
  let x = 0, z = 0, yaw = 0;
  for (let i = 0; i < 60 * 10; i++) {
    yaw = Math.sin(i / 20) * 1.2;
    x += Math.sin(yaw) * 35 * dt;
    z += Math.cos(yaw) * 35 * dt;
    stepSendGate(hot, dt, { ...base, x, z, yaw, speed: 35 }, { speed: 35, nearestRivalDist: 15, mode: "driving" });
  }
  const perSec = hot.sent / 10;
  assert.ok(perSec <= 1 / SEND_POLICY.minIntervalSec + 0.5, `hot rate ${perSec}/s`);
  assert.ok(perSec >= 4, `hot rate ${perSec}/s should stay responsive`);

  // Fast straight-line cruise far from everyone: ~1/s keepalive only.
  const cruise = createSendGate();
  z = 0;
  for (let i = 0; i < 60 * 20; i++) {
    z += 40 * dt;
    stepSendGate(cruise, dt, { ...base, z, speed: 40 }, { speed: 40, nearestRivalDist: 1000, mode: "driving" });
  }
  assert.ok(cruise.sent <= 22, `cruise sent ${cruise.sent} in 20 s`);
});

test("pushSnapshot: dedupes by server ts and by value, bounds the buffer", () => {
  const t = createRemoteTrack();
  assert.equal(pushSnapshot(t, { x: 1, y: 0, z: 1, yaw: 0, speed: 0, ts: 1000 }, 5000), true);
  assert.equal(pushSnapshot(t, { x: 1, y: 0, z: 1, yaw: 0, speed: 0, ts: 1000 }, 5050), false);
  assert.equal(pushSnapshot(t, { x: 2, y: 0, z: 1, yaw: 0, speed: 0, ts: 900 }, 5060), false);
  assert.equal(pushSnapshot(t, { x: 2, y: 0, z: 1, yaw: 0, speed: 0, ts: 1150 }, 5200), true);
  // spacing follows sender timestamps, not delivery jitter
  close(t.snaps[1].t - t.snaps[0].t, 150, 1);

  const v = createRemoteTrack();
  assert.equal(pushSnapshot(v, { x: 1, z: 1 }, 0), true);
  assert.equal(pushSnapshot(v, { x: 1, z: 1 }, 10), false);
  assert.equal(pushSnapshot(v, { x: NaN, z: 1 }, 20), false);
  for (let i = 0; i < 40; i++) pushSnapshot(v, { x: i + 5, z: 1 }, 100 + i * 100);
  assert.equal(v.snaps.length, RENDER_POLICY.bufferSize);
});

test("sampleTrack: interpolates, extrapolates along yaw, then holds", () => {
  const t = createRemoteTrack();
  pushSnapshot(t, { x: 0, y: 0, z: 0, yaw: 0, speed: 10 }, 1000);
  pushSnapshot(t, { x: 0, y: 0, z: 1.5, yaw: 0, speed: 10 }, 1150);
  const mid = sampleTrack(t, 1075);
  assert.equal(mid.mode, "interp");
  close(mid.z, 0.75);
  const ex = sampleTrack(t, 1650); // 500 ms past newest at 10 m/s along +z
  assert.equal(ex.mode, "extrap");
  close(ex.z, 1.5 + 5);
  const held = sampleTrack(t, 1150 + RENDER_POLICY.maxExtrapolateMs + 500);
  assert.equal(held.mode, "hold");
  close(held.z, 1.5 + 10 * RENDER_POLICY.maxExtrapolateMs / 1000);
  assert.equal(sampleTrack(t, 0).mode, "hold");
  assert.equal(sampleTrack(createRemoteTrack(), 0), null);

  // shortest-angle yaw interpolation across ±π
  const y = createRemoteTrack();
  pushSnapshot(y, { x: 0, z: 0, yaw: 3.1 }, 0);
  pushSnapshot(y, { x: 0, z: 1, yaw: -3.1 }, 100);
  const s = sampleTrack(y, 50);
  assert.ok(Math.abs(Math.abs(s.yaw) - Math.PI) < 0.01, `yaw ${s.yaw}`);
});

test("interpolation delay stays within 100-150 ms", () => {
  const t = createRemoteTrack();
  assert.equal(interpDelayFor(t), RENDER_POLICY.interpDelayMs);
  for (let i = 0; i < 6; i++) pushSnapshot(t, { x: i, z: 0 }, i * 50);
  assert.equal(interpDelayFor(t), RENDER_POLICY.minInterpDelayMs);
  const s = createRemoteTrack();
  for (let i = 0; i < 6; i++) pushSnapshot(s, { x: i, z: 0 }, i * 900);
  assert.equal(interpDelayFor(s), RENDER_POLICY.maxInterpDelayMs);
});

test("smoothVisual: continuous across corrections, decays offset, snaps on big error", () => {
  const t = createRemoteTrack();
  // remote cruises +z at 20 m/s, snapshots every 150 ms
  let now = 0;
  for (let i = 0; i < 4; i++) pushSnapshotSmooth(t, { x: 0, z: i * 3, yaw: 0, speed: 20 }, i * 150, i * 150);
  now = 600;
  let v = smoothVisual(t, sampleAt(t, now), 1 / 60);
  assert.equal(t.mode, "snap"); // first frame places the car
  const before = { ...v };
  // A correction arrives 1 m to the side: visual must not jump this frame...
  pushSnapshotSmooth(t, { x: 1, z: 12, yaw: 0, speed: 20 }, now, now);
  v = smoothVisual(t, sampleAt(t, now), 0);
  close(v.x, before.x, 1e-6);
  // ...but converges within ~1 s
  for (let i = 1; i <= 60; i++) v = smoothVisual(t, sampleAt(t, now + (i * 1000) / 60), 1 / 60);
  const target = sampleAt(t, now + 1000);
  assert.ok(Math.hypot(v.x - target.x, v.z - target.z) < 0.01);

  // Teleport (respawn) 200 m away → snap on the next frame
  pushSnapshotSmooth(t, { x: 200, z: 0, yaw: 0, speed: 0 }, now + 1100, now + 1100);
  v = smoothVisual(t, sampleAt(t, now + 1300), 1 / 60);
  assert.equal(t.mode, "snap");
  close(v.x, sampleAt(t, now + 1300).x, 1e-6);
});

test("isTrackStale", () => {
  const t = createRemoteTrack();
  pushSnapshot(t, { x: 0, z: 0 }, 1000);
  assert.equal(isTrackStale(t, 1000 + RENDER_POLICY.staleAfterMs - 1), false);
  assert.equal(isTrackStale(t, 1000 + RENDER_POLICY.staleAfterMs + 1), true);
});
