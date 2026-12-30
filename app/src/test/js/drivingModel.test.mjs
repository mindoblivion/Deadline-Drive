import test from "node:test";
import assert from "node:assert/strict";
import { VEHICLE_SPECS } from "../../main/assets/game/src/vehicles.js";
import {
  ASSIST_PRESETS,
  SURFACES,
  assistLevelFromSteeringMode,
  createDrivingInputs,
  createDrivingState,
  engineTorque,
  resolveDrive,
  stepDriving,
  tireCurve,
} from "../../main/assets/game/src/drivingModel.js";

const DT = 1 / 60;
const MPH60 = 26.82;
const IDS = Object.keys(VEHICLE_SPECS);

// Plausible 0-60 mph windows (s) per chassis on asphalt with TCS on.
const ZERO_TO_SIXTY = {
  starter_truck: [9, 14],
  ranger_raptor: [5.5, 8.5],
  bronco_raptor: [6, 9],
  wrx_rally: [4.2, 6.5],
  challenger_widebody: [4.2, 7],
  dakar_coupe: [3, 5],
  cargo_van: [8, 12.5],
  desert_buggy: [3.5, 5.5],
};

function setup(id, opts = {}) {
  const spec = VEHICLE_SPECS[id];
  const state = createDrivingState(spec);
  const inputs = createDrivingInputs();
  Object.assign(inputs, opts);
  return { spec, state, inputs };
}

test("every chassis has drive data and a sane derived setup", () => {
  for (const id of IDS) {
    const spec = VEHICLE_SPECS[id];
    assert.ok(spec.drive, `${id} has drive block`);
    const d = resolveDrive(spec);
    assert.ok(["RWD", "AWD", "FWD"].includes(d.layout), id);
    assert.ok(d.finalDrive > 2 && d.finalDrive < 14, `${id} final drive ${d.finalDrive}`);
    assert.ok(d.dragK > 0, id);
    for (let i = 1; i < d.gears.length; i++) assert.ok(d.gears[i] < d.gears[i - 1], `${id} gears descend`);
  }
  for (const id of IDS) assert.ok(ZERO_TO_SIXTY[id], `0-60 window for ${id}`);
});

test("tyre curve peaks at 1 at the peak slip and falls off past it", () => {
  for (const C of [1.15, 1.25, 1.45]) {
    assert.ok(Math.abs(tireCurve(1, C) - 1) < 1e-9);
    assert.ok(tireCurve(0.5, C) < 1 && tireCurve(0.5, C) > 0.5);
    assert.ok(tireCurve(3, C) < 1 && tireCurve(3, C) > 0.6);
    assert.ok(tireCurve(-1, C) < 0);
  }
});

test("torque curve is positive below redline and zero at/after it", () => {
  for (const id of IDS) {
    const d = resolveDrive(VEHICLE_SPECS[id]);
    assert.ok(engineTorque(d, d.idle) > 0);
    assert.equal(engineTorque(d, d.redline), 0);
    assert.ok(Math.abs(engineTorque(d, d.peakTorqueRpm) - d.peakTorque) < 1e-6);
  }
});

test("0-60 mph times are plausible per chassis", () => {
  for (const id of IDS) {
    const { spec, state, inputs } = setup(id, { gas: 1 });
    let t = 0;
    while (state.vFwd < MPH60 && t < 30) {
      stepDriving(state, inputs, spec, DT);
      t += DT;
    }
    const [lo, hi] = ZERO_TO_SIXTY[id];
    assert.ok(t >= lo && t <= hi, `${id} 0-60 ${t.toFixed(2)}s not in [${lo}, ${hi}]`);
  }
});

test("top speed is bounded near the chassis' baseMaxSpeed and the box reaches a high gear", () => {
  for (const id of IDS) {
    const { spec, state, inputs } = setup(id, { gas: 1 });
    let vmax = 0;
    for (let i = 0; i < 90 * 60; i++) {
      stepDriving(state, inputs, spec, DT);
      vmax = Math.max(vmax, state.vFwd);
    }
    const base = spec.baseMaxSpeed;
    assert.ok(vmax <= base * 1.05, `${id} top ${vmax.toFixed(1)} > ${base}*1.05`);
    assert.ok(vmax >= base * 0.9, `${id} top ${vmax.toFixed(1)} < ${base}*0.9`);
    assert.ok(state.gear >= resolveDrive(spec).gears.length - 1, `${id} ended in gear ${state.gear}`);
    assert.ok(state.rpm <= resolveDrive(spec).redline + 1);
  }
});

test("nitro (powerMult) raises top speed but stays bounded", () => {
  const { spec, state, inputs } = setup("challenger_widebody", { gas: 1, powerMult: 1.48 });
  let vmax = 0;
  for (let i = 0; i < 90 * 60; i++) {
    stepDriving(state, inputs, spec, DT);
    vmax = Math.max(vmax, state.vFwd);
  }
  assert.ok(vmax > spec.baseMaxSpeed * 1.04);
  assert.ok(vmax < spec.baseMaxSpeed * 1.25);
});

test("steady-state cornering does not spin with assists on (every chassis, every assist level)", () => {
  for (const id of IDS) {
    for (const level of Object.keys(ASSIST_PRESETS)) {
      for (const v0 of [15, 25, 35]) {
        const { spec, state, inputs } = setup(id, { assistLevel: level, abs: true, tcs: true, stm: true });
        state.vFwd = v0;
        let maxBeta = 0;
        for (let i = 0; i < 10 * 60; i++) {
          inputs.steer = i < 30 ? 0 : 1;
          inputs.gas = state.vFwd < v0 ? 1 : 0;
          stepDriving(state, inputs, spec, DT);
          if (i > 60) maxBeta = Math.max(maxBeta, Math.abs(state.bodySlip));
        }
        assert.ok(maxBeta < (20 * Math.PI) / 180, `${id}/${level}@${v0}: body slip ${(maxBeta * 57.3).toFixed(1)}°`);
        assert.ok(state.vFwd > 5, `${id}/${level}@${v0}: stalled at ${state.vFwd.toFixed(1)}`);
        assert.ok(Math.abs(state.yawRate) > 0.1, `${id}/${level}@${v0}: still turning`);
      }
    }
  }
});

test("handbrake induces yaw and a slide, and the car recovers with assists on", () => {
  for (const id of IDS) {
    const run = (hb) => {
      const { spec, state, inputs } = setup(id, { assistLevel: "standard" });
      state.vFwd = 20;
      let maxBeta = 0;
      let maxYaw = 0;
      for (let i = 0; i < 4 * 60; i++) {
        const t = i * DT;
        inputs.steer = t < 0.3 ? 0 : 0.6;
        inputs.handbrake = hb && t >= 0.3 && t < 0.8;
        inputs.gas = state.vFwd < 20 ? 1 : 0;
        stepDriving(state, inputs, spec, DT);
        if (t < 1.5) {
          maxBeta = Math.max(maxBeta, Math.abs(state.bodySlip));
          maxYaw = Math.max(maxYaw, Math.abs(state.yawRate));
        }
      }
      return { maxBeta, maxYaw, end: state };
    };
    const plain = run(false);
    const hb = run(true);
    assert.ok(hb.maxBeta > (15 * Math.PI) / 180, `${id}: handbrake slip ${(hb.maxBeta * 57.3).toFixed(1)}°`);
    assert.ok(hb.maxBeta > plain.maxBeta * 2, `${id}: handbrake adds slip`);
    assert.ok(hb.maxYaw > plain.maxYaw * 1.2, `${id}: handbrake adds yaw`);
    assert.ok(Math.abs(hb.end.bodySlip) < (25 * Math.PI) / 180, `${id}: recovered from handbrake slide`);
  }
});

test("RWD without TCS gets wheelspin; TCS prevents it", () => {
  const off = setup("challenger_widebody", { gas: 1, tcs: false });
  const on = setup("challenger_widebody", { gas: 1, tcs: true });
  let spinOff = 0;
  let tcsSeen = false;
  for (let i = 0; i < 120; i++) {
    stepDriving(off.state, off.inputs, off.spec, DT);
    stepDriving(on.state, on.inputs, on.spec, DT);
    spinOff = Math.max(spinOff, off.state.wheelspin);
    tcsSeen = tcsSeen || on.state.tcsActive;
    assert.ok(on.state.wheelspin < 0.05);
  }
  assert.ok(spinOff > 0.3, `wheelspin without TCS ${spinOff}`);
  assert.ok(tcsSeen);
});

test("braking: ABS keeps steering authority, locked fronts understeer", () => {
  const run = (abs) => {
    const { spec, state, inputs } = setup("wrx_rally", { abs, brake: 1, steer: 1, assistLevel: "sim", stm: false });
    state.vFwd = 30;
    let heading = 0;
    for (let i = 0; i < 60; i++) {
      stepDriving(state, inputs, spec, DT);
      heading += state.yawRate * DT;
    }
    return heading;
  };
  assert.ok(Math.abs(run(true)) > Math.abs(run(false)) * 1.3);
});

test("brake to a stop then reverse; gas from reverse goes forward again", () => {
  const { spec, state, inputs } = setup("starter_truck", { brake: 1 });
  state.vFwd = 15;
  for (let i = 0; i < 8 * 60; i++) stepDriving(state, inputs, spec, DT);
  assert.equal(state.gear, -1);
  assert.ok(state.vFwd < -2 && state.vFwd > -15, `reverse speed ${state.vFwd}`);
  inputs.brake = 0;
  inputs.gas = 1;
  for (let i = 0; i < 6 * 60; i++) stepDriving(state, inputs, spec, DT);
  assert.ok(state.gear >= 1);
  assert.ok(state.vFwd > 5);
});

test("lift-off and engine braking slow the car and shift weight forward", () => {
  const { spec, state, inputs } = setup("challenger_widebody", { gas: 1 });
  for (let i = 0; i < 6 * 60; i++) stepDriving(state, inputs, spec, DT);
  const v1 = state.vFwd;
  inputs.gas = 0;
  for (let i = 0; i < 30; i++) stepDriving(state, inputs, spec, DT);
  assert.ok(state.vFwd < v1);
  assert.ok(state.axFilt < 0);
  assert.ok(state.loadFL + state.loadFR > (spec.drive.weightFront * spec.mass * 9.81) * 1.01);
  assert.ok(state.pitch > 0, "nose dives on lift (pitch sign matches old accelSquat)");
});

test("loose surfaces cut grip and top speed; offroad retention matters", () => {
  const top = (surface, offroadRetention) => {
    const { spec, state, inputs } = setup("wrx_rally", { gas: 1, surface, offroadRetention });
    for (let i = 0; i < 60 * 60; i++) stepDriving(state, inputs, spec, DT);
    return state.vFwd;
  };
  const asphalt = top("asphalt", -1);
  const sandLow = top("sand", 0.6);
  const sandHigh = top("sand", 1.0);
  assert.ok(sandLow < asphalt);
  assert.ok(sandHigh > sandLow);
  assert.ok(Object.keys(SURFACES).includes("salt"));
});

test("airborne: no tyre forces, so no steering yaw", () => {
  const { spec, state, inputs } = setup("desert_buggy", { airborne: true, steer: 1, gas: 1 });
  state.vFwd = 30;
  for (let i = 0; i < 30; i++) stepDriving(state, inputs, spec, DT);
  assert.ok(Math.abs(state.yawRate) < 0.01);
});

test("assist mapping from the game's steeringMode setting", () => {
  assert.equal(assistLevelFromSteeringMode("assisted"), "assisted");
  assert.equal(assistLevelFromSteeringMode("normal"), "standard");
  assert.equal(assistLevelFromSteeringMode("simulation"), "sim");
  assert.equal(assistLevelFromSteeringMode(undefined), "standard");
});

test("touch steering filter is rate limited and returns to centre faster", () => {
  const { spec, state, inputs } = setup("wrx_rally", { steer: 1 });
  state.vFwd = 20;
  stepDriving(state, inputs, spec, DT);
  assert.ok(state.steerInput > 0 && state.steerInput < 0.1);
  for (let i = 0; i < 60; i++) stepDriving(state, inputs, spec, DT);
  const held = state.steerInput;
  inputs.steer = 0;
  stepDriving(state, inputs, spec, DT);
  const dropped = held - state.steerInput;
  assert.ok(dropped > 0.08, `returns at ${dropped / DT}/s`);
});

test("no NaN / Infinity over 10k random steps for every chassis", () => {
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const surfaces = Object.keys(SURFACES);
  const levels = Object.keys(ASSIST_PRESETS);
  for (const id of IDS) {
    const { spec, state, inputs } = setup(id);
    for (let i = 0; i < 10000; i++) {
      if (i % 37 === 0) {
        inputs.steer = rnd() * 2 - 1;
        inputs.gas = rnd() < 0.6 ? rnd() : 0;
        inputs.brake = rnd() < 0.25 ? rnd() : 0;
        inputs.handbrake = rnd() < 0.1;
        inputs.surface = surfaces[(rnd() * surfaces.length) | 0];
        inputs.assistLevel = levels[(rnd() * levels.length) | 0];
        inputs.abs = rnd() < 0.5;
        inputs.tcs = rnd() < 0.5;
        inputs.stm = rnd() < 0.5;
        inputs.airborne = rnd() < 0.05;
        inputs.powerMult = 1 + rnd() * 0.6;
        inputs.dragMult = 0.6 + rnd();
        inputs.gripMult = 0.6 + rnd() * 0.5;
        inputs.engineOn = rnd() > 0.05;
      }
      if (i % 997 === 0) {
        // emulate wall bounces / teleports done by game.js
        state.vFwd = (rnd() * 2 - 1) * 50;
        state.vLat = (rnd() * 2 - 1) * 15;
        state.yawRate = (rnd() * 2 - 1) * 4;
      }
      const dt = 1 / 240 + rnd() * (1 / 15);
      stepDriving(state, inputs, spec, dt);
      for (const k of ["vFwd", "vLat", "yawRate", "yaw", "rpm", "steerAngle", "roll", "pitch", "axFilt", "ayFilt"]) {
        assert.ok(Number.isFinite(state[k]), `${id} step ${i}: ${k}=${state[k]}`);
      }
      assert.ok(Math.abs(state.vFwd) < 120, `${id} speed blew up: ${state.vFwd}`);
    }
  }
});

test("FWD layout drives the front axle and power-understeers instead of oversteering", () => {
  const base = VEHICLE_SPECS.wrx_rally;
  const spec = { ...base, id: "fwd_test", driveType: "FWD", drive: { ...base.drive, layout: "FWD" } };
  assert.equal(resolveDrive(spec).layout, "FWD");
  const state = createDrivingState(spec);
  const inputs = createDrivingInputs();
  Object.assign(inputs, { gas: 1, tcs: false, stm: false, assistLevel: "sim" });
  for (let i = 0; i < 4 * 60; i++) stepDriving(state, inputs, spec, DT);
  assert.ok(state.vFwd > 15);
  inputs.steer = 1;
  let maxBeta = 0;
  for (let i = 0; i < 3 * 60; i++) {
    stepDriving(state, inputs, spec, DT);
    maxBeta = Math.max(maxBeta, Math.abs(state.bodySlip));
  }
  assert.ok(maxBeta < (12 * Math.PI) / 180, `FWD slip ${(maxBeta * 57.3).toFixed(1)}`);
});

test("step reuses its state object (no per-step allocation of results)", () => {
  const { spec, state, inputs } = setup("wrx_rally", { gas: 1 });
  assert.equal(stepDriving(state, inputs, spec, DT), state);
});
