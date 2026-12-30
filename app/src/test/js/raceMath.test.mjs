import test from "node:test";
import assert from "node:assert/strict";
import {
  STORM_PHASES,
  computeTuningModifiers,
  computeCheckpointProgress,
  computeStormRadiusAt,
  computeScaledGridConfig,
} from "../../main/assets/game/src/raceMath.js";

test("storm phases progress strictly downward in radius", () => {
  assert.equal(STORM_PHASES.length, 5);
  for (let i = 1; i < STORM_PHASES.length; i++) {
    assert.ok(STORM_PHASES[i].targetRadius < STORM_PHASES[i - 1].targetRadius);
  }
  const start = computeStormRadiusAt(0);
  assert.equal(start.phaseIndex, 0);
  assert.equal(start.radius, 2150);

  const midStorm1 = computeStormRadiusAt(75 + 34);
  assert.equal(midStorm1.phaseIndex, 1);
  assert.ok(midStorm1.radius < 2150 && midStorm1.radius > 1450);

  const ended = computeStormRadiusAt(9999);
  assert.equal(ended.phaseIndex, 4);
  assert.equal(ended.radius, 80);
});

test("tuning presets adjust offroad vs highway trade-offs cleanly", () => {
  const balanced = computeTuningModifiers("balanced");
  const baja = computeTuningModifiers("baja_soft");
  const stiff = computeTuningModifiers("highway_stiff");

  assert.equal(balanced.maxSpeedDelta, 0);
  assert.ok(baja.offroadBonus > 0);
  assert.ok(stiff.maxSpeedDelta > 0);
  assert.ok(stiff.rollMult < baja.rollMult);
});

test("checkpoint progress detects crossed checkpoints", () => {
  const cps = [
    { x: 100, z: 0, radius: 20, crossed: true },
    { x: 500, z: 0, radius: 20, crossed: false },
    { x: 900, z: 0, radius: 20, crossed: false },
  ];
  const before = computeCheckpointProgress(200, 0, cps);
  assert.equal(before.crossedCount, 1);
  assert.equal(before.nextIndex, 1);

  const hitting = computeCheckpointProgress(505, 5, cps);
  assert.equal(hitting.crossedCount, 2);
});

test("computeScaledGridConfig scales 5-25 drivers cleanly for solo and squads", () => {
  const solo = computeScaledGridConfig(1, 25);
  assert.equal(solo.totalDrivers, 25);
  assert.equal(solo.botCount, 24);

  const squad = computeScaledGridConfig(5, 25);
  assert.equal(squad.totalDrivers, 25);
  assert.equal(squad.botCount, 20);

  const smallMatch = computeScaledGridConfig(1, 5);
  assert.equal(smallMatch.totalDrivers, 5);
  assert.equal(smallMatch.botCount, 4);

  const capped = computeScaledGridConfig(40, 25);
  assert.equal(capped.humanCount, 25);
  assert.equal(capped.botCount, 4);
});

