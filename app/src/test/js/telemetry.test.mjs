import test from "node:test";
import assert from "node:assert/strict";
import {
  FunnelTracker,
  computeFunnelStage,
  createErrorReporter,
  sanitizeEventName,
  sanitizeParams,
} from "../../main/assets/game/src/telemetry.js";

test("event names are coerced to Firebase Analytics rules", () => {
  assert.equal(sanitizeEventName("match_finished"), "match_finished");
  assert.equal(sanitizeEventName("checkpoint reached!"), "checkpoint_reached");
  assert.equal(sanitizeEventName("1st_drive"), "e_1st_drive");
  assert.equal(sanitizeEventName("firebase_thing"), "x_firebase_thing");
  assert.equal(sanitizeEventName(""), "e");
  assert.ok(sanitizeEventName("x".repeat(80)).length <= 40);
});

test("params are flattened, clamped and capped at 25", () => {
  const big = {};
  for (let i = 0; i < 40; i++) big[`k${i}`] = i;
  assert.equal(Object.keys(sanitizeParams(big)).length, 25);
  const p = sanitizeParams({ ok: true, no: false, n: 1.23456, inf: Infinity, nil: null, s: "y".repeat(300), o: { a: 1 }, "bad key": 2 });
  assert.deepEqual(p, { ok: 1, no: 0, n: 1.235, s: "y".repeat(100), o: '{"a":1}', bad_key: 2 });
  assert.deepEqual(sanitizeParams(null), {});
});

test("error reporter dedupes identical errors and reports repeat counts", () => {
  let t = 0;
  const sent = [];
  const r = createErrorReporter({ send: (...a) => sent.push(a), now: () => t, dedupeMs: 30000, windowMs: 60000, maxPerWindow: 10 });
  const stack = "TypeError: x\n    at tick (game.js:10:5)";
  assert.equal(r.report("TypeError: x", stack, "game.js:10:5"), true);
  for (let i = 0; i < 50; i++) assert.equal(r.report("TypeError: x", stack, "game.js:10:5"), false);
  assert.equal(sent.length, 1);
  t = 31000;
  assert.equal(r.report("TypeError: x", stack, "game.js:10:5"), true);
  assert.match(sent[1][2], /repeats=50/);
  // Different first stack frame is a different error.
  assert.equal(r.report("TypeError: x", "TypeError: x\n    at other (world.js:1:1)", "game.js:10:5"), true);
});

test("error reporter rate-limits distinct errors per window and reports drops", () => {
  let t = 0;
  const sent = [];
  const r = createErrorReporter({ send: (...a) => sent.push(a), now: () => t, windowMs: 60000, maxPerWindow: 3 });
  for (let i = 0; i < 10; i++) r.report(`err ${i}`, "", "s");
  assert.equal(sent.length, 3);
  t = 61000;
  r.report("err new", "", "s");
  assert.equal(sent.length, 4);
  assert.match(sent[3][2], /dropped=7/);
  assert.equal(r._state().dropped, 0);
});

test("error reporter never throws if the bridge throws", () => {
  const r = createErrorReporter({ send: () => { throw new Error("bridge gone"); } });
  assert.equal(r.report("boom"), true);
});

test("funnel stage reflects garage → drive → checkpoints → finish", () => {
  assert.equal(computeFunnelStage({}), "garage_empty");
  assert.equal(computeFunnelStage({ starterDone: 2 }), "assembling");
  assert.equal(computeFunnelStage({ starterDone: 4 }), "ready_not_driving");
  assert.equal(computeFunnelStage({ starterDone: 4, hasDriven: true }), "driving_pre_cp1");
  assert.equal(computeFunnelStage({ starterDone: 4, hasDriven: true, checkpoints: 3 }), "racing_cp3");
  assert.equal(computeFunnelStage({ matchEnded: true }), "finished");
});

test("funnel tracker fires each milestone once per match and stops abandon after finish", () => {
  const sent = [];
  const f = new FunnelTracker((name, params) => sent.push({ name, params }));
  f.beginMatch({ track: "highway_sprint", humanCount: 1 });
  f.starterPartInstalled({ partId: "bat", slot: "battery", done: 1, elapsedS: 5 });
  f.starterPartInstalled({ partId: "bat2", slot: "battery", done: 1, elapsedS: 6 }); // swap: no refire
  f.firstDriveStarted({ vehicleType: "starter_truck", elapsedS: 40 });
  f.firstDriveStarted({ vehicleType: "starter_truck", elapsedS: 50 });
  f.checkpointReached({ index: 0, label: "CP1", crossed: 1, total: 4, elapsedS: 60, rank: 9 });
  assert.equal(f.abandon("app_background", 70), true);
  assert.equal(f.abandon("app_background", 71), false);
  assert.equal(sent.at(-1).params.stage, "racing_cp1");
  f.matchFinished({ victory: true, placement: 1 });
  assert.equal(f.abandon("leave_button", 99), false);
  assert.deepEqual(sent.map((e) => e.name), [
    "starter_part_installed",
    "first_drive_started",
    "checkpoint_reached",
    "abandon_stage",
    "match_finished",
  ]);
  f.beginMatch({ track: "highway_sprint" });
  f.firstDriveStarted({ vehicleType: "wrx_rally", elapsedS: 3 });
  assert.equal(sent.at(-1).params.prior_finishes, 1);
});
