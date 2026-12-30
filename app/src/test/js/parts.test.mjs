import test from "node:test";
import assert from "node:assert/strict";
import {
  UNIVERSAL_SOCKETS,
  PART_CATALOG,
  createPartInstance,
  canAttachToSocket,
} from "../../main/assets/game/src/parts.js";

test("all 8 universal socket types exist and align with Blueprint U-01..U-08 mapping", () => {
  const expected = [
    "U-01_Wheel",
    "U-02_Battery",
    "U-03_Engine",
    "U-04_Headlight",
    "U-05_FuelTank",
    "U-06_ArmorPanel",
    "U-07_RoofRack",
    "U-08_BullBar",
  ];
  for (const key of expected) {
    assert.ok(UNIVERSAL_SOCKETS[key], `Missing socket type ${key}`);
  }
  assert.equal(PART_CATALOG.starter_wheels.socketType, "U-01_Wheel");
  assert.equal(PART_CATALOG.starter_battery.socketType, "U-02_Battery");
  assert.equal(PART_CATALOG.starter_ignition.socketType, "U-03_Engine");
  assert.equal(PART_CATALOG.headlight_t1.socketType, "U-04_Headlight");
  assert.equal(PART_CATALOG.starter_fuel.socketType, "U-05_FuelTank");
  assert.equal(PART_CATALOG.fuel_t2.socketType, "U-05_FuelTank");
  assert.equal(PART_CATALOG.starter_wheels.color, 0x3b82f6);
  assert.equal(PART_CATALOG.starter_battery.color, 0xef4444);
  assert.equal(PART_CATALOG.starter_ignition.color, 0xf97316);
  assert.equal(PART_CATALOG.headlight_t1.color, 0xfacc15);
  assert.equal(PART_CATALOG.starter_fuel.color, 0x22c55e);
});

test("canAttachToSocket accepts matching socketType across all tiers and rejects mismatches", () => {
  for (const def of Object.values(PART_CATALOG)) {
    const part = createPartInstance(def.id, 88);
    assert.equal(part.partId, def.id);
    assert.equal(part.socketType, def.socketType);
    assert.equal(part.condition, 88);

    const matchingEmpty = { socketType: def.socketType, occupiedBy: null };
    const matchingOccupied = { socketType: def.socketType, occupiedBy: part };
    const wrongSocketType = def.socketType === "U-01_Wheel" ? "U-02_Battery" : "U-01_Wheel";
    const mismatched = { socketType: wrongSocketType, occupiedBy: null };

    assert.equal(canAttachToSocket(part, matchingEmpty), true);
    assert.equal(canAttachToSocket(part, matchingOccupied), false);
    assert.equal(canAttachToSocket(part, mismatched), false);
  }
});

test("createPartInstance clamps condition to 0..100", () => {
  assert.equal(createPartInstance("starter_wheels", 150).condition, 100);
  assert.equal(createPartInstance("starter_wheels", -20).condition, 0);
});
