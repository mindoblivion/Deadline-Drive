// netSync.js — pure, unit-testable multiplayer networking helpers.
//
// Two halves:
//   1. SEND side   — adaptive send-rate policy, payload quantization and a
//                    dead-reckoning based "is this worth a write?" check.
//   2. RECEIVE side — per-remote-player snapshot buffer with interpolation
//                    (render ~120 ms in the past), dead-reckoning
//                    extrapolation when snapshots are late, and error
//                    smoothing / snap-on-large-error for the visual position.
//
// No THREE / DOM / bridge dependencies: everything here takes plain numbers and
// objects so it can be exercised with `node --test`.
//
// Conventions (match game.js): forward vector is (sin(yaw), cos(yaw)) on X/Z,
// `speed` is signed forward speed in m/s, times are milliseconds unless the
// name says otherwise (`*Sec`).

const TWO_PI = Math.PI * 2;

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

export const SEND_POLICY = Object.freeze({
  minIntervalSec: 0.15, // hottest rate: fast + close to a rival human
  maxIntervalSec: 1.0, // coldest "regular" rate: idle / garage / nobody near
  nearRivalDist: 60, // m — inside this, treat as close combat / close race
  farRivalDist: 400, // m — beyond this nobody can see you in detail
  fastSpeed: 25, // m/s (~90 km/h)
  idleSpeed: 1.0, // m/s — below this you are parked
  // Dead-reckoning thresholds: skip a send if receivers' extrapolation of the
  // last sent state is still within these errors.
  posErrorM: 0.75,
  yawErrorRad: 0.06,
  speedErrorMs: 1.5,
  // Keepalives: never go silent longer than this (receivers treat the player
  // as stale/frozen without it and host-migration uses the heartbeat).
  movingKeepaliveSec: 1.0,
  idleKeepaliveSec: 3.0,
});

export const RENDER_POLICY = Object.freeze({
  interpDelayMs: 120, // render remote players this far in the past
  minInterpDelayMs: 100,
  maxInterpDelayMs: 150,
  bufferSize: 10,
  maxExtrapolateMs: 1250, // beyond the newest snapshot; then hold position
  snapDistM: 12, // visual error above this → teleport (respawn, big desync)
  snapYawRad: 1.6,
  correctionRate: 8, // 1/s exponential decay of the correction offset
  staleAfterMs: 10_000, // no snapshot for this long → mark stale
});

// Quantization steps. Firestore stores doubles, so this is about delta
// detection stability and payload/serialization size, not wire bytes.
export const QUANT = Object.freeze({ pos: 0.1, yaw: 0.01, speed: 0.1 });

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

export function wrapAngle(a) {
  if (!Number.isFinite(a)) return 0;
  let r = a % TWO_PI;
  if (r > Math.PI) r -= TWO_PI;
  if (r < -Math.PI) r += TWO_PI;
  return r;
}

export function angleDelta(from, to) {
  return wrapAngle(to - from);
}

export function lerpAngle(a, b, t) {
  return wrapAngle(a + angleDelta(a, b) * t);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function quantize(value, step) {
  if (!Number.isFinite(value)) return 0;
  const q = Math.round(value / step) * step;
  // Strip float noise (0.30000000000000004) so JSON stays short and stable.
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(q.toFixed(decimals));
}

// ---------------------------------------------------------------------------
// SEND side
// ---------------------------------------------------------------------------

/**
 * Quantize an outgoing player-state payload in place-safe fashion (returns a
 * new object). Yaw is wrapped into [-π, π] so it never drifts toward the
 * ±100 rules bound over a long match.
 */
export function quantizeState(s) {
  return {
    ...s,
    x: quantize(s.x, QUANT.pos),
    y: quantize(s.y, QUANT.pos),
    z: quantize(s.z, QUANT.pos),
    yaw: quantize(wrapAngle(s.yaw), QUANT.yaw),
    speed: quantize(s.speed, QUANT.speed),
  };
}

/**
 * Pick how often (seconds) we are allowed to send right now.
 * ctx: { speed, nearestRivalDist (m, Infinity if no remote humans),
 *        mode ("driving" | "on_foot" | "showroom"), inGarage, matchEnded,
 *        closeRace (bool: a remote human is within a few places / metres) }
 */
export function computeSendInterval(ctx, policy = SEND_POLICY) {
  const { minIntervalSec: lo, maxIntervalSec: hi } = policy;
  if (!ctx) return hi;
  if (ctx.matchEnded || ctx.mode === "showroom" || ctx.inGarage) return hi;
  const dist = Number.isFinite(ctx.nearestRivalDist) ? ctx.nearestRivalDist : Infinity;
  // Nobody (human) to send to in any meaningful detail.
  if (dist >= policy.farRivalDist) return hi;

  const speed = Math.abs(Number(ctx.speed) || 0);
  // 0 (far) .. 1 (touching)
  const proximity = clamp(
    1 - (dist - policy.nearRivalDist) / (policy.farRivalDist - policy.nearRivalDist),
    0,
    1
  );
  // 0 (parked) .. 1 (fast)
  const motion = clamp((speed - policy.idleSpeed) / (policy.fastSpeed - policy.idleSpeed), 0, 1);
  let urgency = proximity * (0.35 + 0.65 * motion);
  if (ctx.closeRace) urgency = Math.max(urgency, 0.6 + 0.4 * motion);
  if (ctx.mode === "on_foot") urgency *= 0.5; // walkers move slowly
  return Number((hi - (hi - lo) * clamp(urgency, 0, 1)).toFixed(3));
}

const DISCRETE_KEYS = [
  "alive",
  "health",
  "chassisType",
  "partsLevel",
  "placement",
  "checkpointsCrossed",
  "stormPhase",
];

/** Where receivers will believe we are, `elapsedSec` after `last` was sent. */
export function predictFrom(last, elapsedSec) {
  const spd = Number(last.speed) || 0;
  return {
    x: last.x + Math.sin(last.yaw) * spd * elapsedSec,
    z: last.z + Math.cos(last.yaw) * spd * elapsedSec,
  };
}

/**
 * Decide whether `next` should be sent, given the last sent payload.
 * Returns { send: boolean, reason: string }.
 */
export function shouldSendState(lastSent, next, elapsedSec, intervalSec, policy = SEND_POLICY) {
  if (!lastSent) return { send: true, reason: "first" };
  for (const k of DISCRETE_KEYS) {
    // Discrete gameplay changes go out immediately (still capped by the hot
    // interval so a flapping value cannot spam writes).
    if (lastSent[k] !== next[k] && elapsedSec >= policy.minIntervalSec) {
      return { send: true, reason: `changed:${k}` };
    }
  }
  if (elapsedSec < intervalSec) return { send: false, reason: "interval" };

  const moving =
    Math.abs(next.speed || 0) > policy.idleSpeed || Math.abs(lastSent.speed || 0) > policy.idleSpeed;
  const keepalive = moving ? policy.movingKeepaliveSec : policy.idleKeepaliveSec;
  if (elapsedSec >= keepalive) return { send: true, reason: "keepalive" };

  const pred = predictFrom(lastSent, elapsedSec);
  const posErr = Math.hypot(next.x - pred.x, next.z - pred.z);
  if (posErr > policy.posErrorM) return { send: true, reason: "position" };
  if (Math.abs((next.y || 0) - (lastSent.y || 0)) > policy.posErrorM * 2) {
    return { send: true, reason: "height" };
  }
  if (Math.abs(angleDelta(lastSent.yaw, next.yaw)) > policy.yawErrorRad) {
    return { send: true, reason: "yaw" };
  }
  if (Math.abs((next.speed || 0) - (lastSent.speed || 0)) > policy.speedErrorMs) {
    return { send: true, reason: "speed" };
  }
  return { send: false, reason: "below-threshold" };
}

/** Small stateful wrapper used by game.js; all decisions delegate to the pure fns. */
export function createSendGate() {
  return { lastSent: null, sinceLastSec: 0, sent: 0, skipped: 0 };
}

/**
 * Advance the gate by dt and decide. Returns the quantized payload to send, or
 * null. Call every frame.
 */
export function stepSendGate(gate, dt, rawState, ctx, policy = SEND_POLICY) {
  gate.sinceLastSec += dt;
  // Cheap early-out before quantizing: below the hot interval nothing can send.
  if (gate.lastSent && gate.sinceLastSec < policy.minIntervalSec) return null;
  const next = quantizeState(rawState);
  const interval = computeSendInterval(ctx, policy);
  const { send } = shouldSendState(gate.lastSent, next, gate.sinceLastSec, interval, policy);
  if (!send) {
    gate.skipped++;
    return null;
  }
  gate.lastSent = next;
  gate.sinceLastSec = 0;
  gate.sent++;
  return next;
}

// ---------------------------------------------------------------------------
// RECEIVE side
// ---------------------------------------------------------------------------

/**
 * One track per remote player.
 * `offsetMs` maps the sender's server timestamp (`ts`, ms since epoch) onto
 * our local clock: localTime ≈ ts + offsetMs. It is estimated as the minimum
 * observed (receivedAt - ts), i.e. the least-delayed delivery, relaxed slowly
 * so clock drift cannot pin it forever.
 */
export function createRemoteTrack() {
  return {
    snaps: [], // [{ t, x, y, z, yaw, speed }] sorted by t (local ms)
    lastTs: -Infinity,
    lastKey: "",
    offsetMs: null,
    lastRecvMs: -Infinity,
    visual: null, // { x, y, z, yaw } — what is actually rendered
    offset: null, // decaying correction { x, y, z, yaw }
    mode: "none",
  };
}

function snapKey(s) {
  return `${s.x}|${s.y}|${s.z}|${s.yaw}|${s.speed}`;
}

/**
 * Add a received snapshot. `snap` = { x, y, z, yaw, speed, ts? } where ts is
 * the Firestore updatedAt in epoch ms (optional). Duplicate deliveries (the
 * whole player list is re-sent whenever ANY player changes) are dropped.
 * Returns true if the snapshot was accepted.
 */
export function pushSnapshot(track, snap, recvMs, policy = RENDER_POLICY) {
  const x = Number(snap.x);
  const z = Number(snap.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const entry = {
    x,
    y: Number(snap.y) || 0,
    z,
    yaw: wrapAngle(Number(snap.yaw) || 0),
    speed: Number(snap.speed) || 0,
    t: recvMs,
  };
  const ts = Number(snap.ts);
  if (Number.isFinite(ts) && ts > 0) {
    if (ts <= track.lastTs) return false; // duplicate or out-of-order
    track.lastTs = ts;
    const sample = recvMs - ts;
    if (track.offsetMs === null || sample < track.offsetMs) track.offsetMs = sample;
    else track.offsetMs += Math.min(0.5, sample - track.offsetMs); // slow relax (≤0.5 ms per snapshot) for clock drift
    // Never place a snapshot in the future of when we actually got it.
    entry.t = Math.min(recvMs, ts + track.offsetMs);
  } else {
    const key = snapKey(entry);
    if (key === track.lastKey) return false;
    track.lastKey = key;
  }
  const prev = track.snaps[track.snaps.length - 1];
  if (prev && entry.t <= prev.t) entry.t = prev.t + 1;
  track.snaps.push(entry);
  if (track.snaps.length > policy.bufferSize) track.snaps.splice(0, track.snaps.length - policy.bufferSize);
  track.lastRecvMs = recvMs;
  return true;
}

/**
 * Where the remote player should be at local time `renderMs` (already
 * delayed by the caller, or use sampleAt(track, nowMs) which applies the
 * delay). Returns { x, y, z, yaw, speed, mode } or null if no data.
 *   mode: "interp" | "extrap" | "hold"
 */
export function sampleTrack(track, renderMs, policy = RENDER_POLICY) {
  const s = track.snaps;
  if (s.length === 0) return null;
  if (renderMs <= s[0].t) {
    const a = s[0];
    return { x: a.x, y: a.y, z: a.z, yaw: a.yaw, speed: a.speed, mode: "hold" };
  }
  for (let i = s.length - 1; i > 0; i--) {
    const a = s[i - 1];
    const b = s[i];
    if (renderMs >= a.t && renderMs <= b.t) {
      const u = (renderMs - a.t) / Math.max(1, b.t - a.t);
      return {
        x: lerp(a.x, b.x, u),
        y: lerp(a.y, b.y, u),
        z: lerp(a.z, b.z, u),
        yaw: lerpAngle(a.yaw, b.yaw, u),
        speed: lerp(a.speed, b.speed, u),
        mode: "interp",
      };
    }
  }
  // Past the newest snapshot: dead-reckon along yaw with the last speed.
  const last = s[s.length - 1];
  const aheadMs = renderMs - last.t;
  const extrapMs = Math.min(aheadMs, policy.maxExtrapolateMs);
  const p = predictFrom(last, extrapMs / 1000);
  return {
    x: p.x,
    y: last.y,
    z: p.z,
    yaw: last.yaw,
    speed: aheadMs > policy.maxExtrapolateMs ? 0 : last.speed,
    mode: aheadMs > policy.maxExtrapolateMs ? "hold" : "extrap",
  };
}

/** Interpolation delay to use for this track (ms), within policy bounds. */
export function interpDelayFor(track, policy = RENDER_POLICY) {
  const s = track.snaps;
  if (s.length < 3) return policy.interpDelayMs;
  // Median gap of the recent snapshots; with sends at 150 ms the median is
  // ~150 → clamp to max. With sparse (dead-reckoned) sends extrapolation
  // covers the gap instead of a huge delay.
  const gaps = [];
  for (let i = Math.max(1, s.length - 5); i < s.length; i++) gaps.push(s[i].t - s[i - 1].t);
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return clamp(median, policy.minInterpDelayMs, policy.maxInterpDelayMs);
}

export function sampleAt(track, nowMs, policy = RENDER_POLICY) {
  return sampleTrack(track, nowMs - interpDelayFor(track, policy), policy);
}

/**
 * Accept a snapshot while keeping the rendered pose continuous: the sample at
 * `nowMs` is taken before and after the push and any jump is moved into
 * track.offset, which smoothVisual() then decays to zero. This removes
 * correction pops without the constant trailing lag that lerp-chasing adds.
 */
export function pushSnapshotSmooth(track, snap, recvMs, nowMs = recvMs, policy = RENDER_POLICY) {
  const before = track.snaps.length ? sampleAt(track, nowMs, policy) : null;
  const accepted = pushSnapshot(track, snap, recvMs, policy);
  if (!accepted || !before) return accepted;
  const after = sampleAt(track, nowMs, policy);
  const o = track.offset || { x: 0, y: 0, z: 0, yaw: 0 };
  o.x += before.x - after.x;
  o.y += before.y - after.y;
  o.z += before.z - after.z;
  o.yaw = wrapAngle(o.yaw + angleDelta(after.yaw, before.yaw));
  track.offset = o;
  return accepted;
}

/**
 * Rendered pose = sampled target + decaying correction offset. A correction
 * larger than snapDistM / snapYawRad (respawn, teleport, long desync) is
 * dropped at once, i.e. the car snaps. Mutates and returns track.visual.
 */
export function smoothVisual(track, target, dtSec, policy = RENDER_POLICY) {
  if (!target) return track.visual;
  const o = track.offset || (track.offset = { x: 0, y: 0, z: 0, yaw: 0 });
  let mode = target.mode;
  if (!track.visual || Math.hypot(o.x, o.z) > policy.snapDistM || Math.abs(o.yaw) > policy.snapYawRad) {
    o.x = o.y = o.z = o.yaw = 0;
    mode = "snap";
  } else {
    const k = Math.exp(-policy.correctionRate * Math.max(0, dtSec));
    o.x *= k;
    o.y *= k;
    o.z *= k;
    o.yaw *= k;
  }
  const v = track.visual || (track.visual = { x: 0, y: 0, z: 0, yaw: 0 });
  v.x = target.x + o.x;
  v.y = target.y + o.y;
  v.z = target.z + o.z;
  v.yaw = wrapAngle(target.yaw + o.yaw);
  track.mode = mode;
  return v;
}

export function isTrackStale(track, nowMs, policy = RENDER_POLICY) {
  return nowMs - track.lastRecvMs > policy.staleAfterMs;
}
