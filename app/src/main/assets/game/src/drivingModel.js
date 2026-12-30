/**
 * Deadline Drive — sim-cade driving model (Forza Horizon-style feel on a touch phone).
 *
 * Pure module: no THREE / DOM dependencies. One call per frame:
 *
 *   const state  = createDrivingState(spec);       // once per vehicle
 *   const inputs = createDrivingInputs();          // once, reused every frame
 *   stepDriving(state, inputs, spec, dt);          // mutates + returns state
 *
 * The state is mutated in place and returned (no per-frame allocations, so it is
 * safe for 25 cars). Units: metres, seconds, kg, newtons, radians.
 *
 * Body frame: x = forward (vFwd), y = lateral (vLat, along the game's
 * "right" basis vector (cos yaw, -sin yaw)). Positive yawRate rotates forward
 * toward +y, positive steer turns toward +y — the same conventions the old
 * game.js integrator used, so the caller can keep its world-space code.
 *
 * See docs/DRIVING-MODEL.md for the full description and every tunable.
 */

const G = 9.81;
const RHO = 1.225;
const RPM_PER_RADS = 60 / (2 * Math.PI);
const MAX_SUBSTEP = 1 / 120;
const MAX_SUBSTEPS = 8;
const HANDBRAKE_LONG = 0.6; // locked rear: sliding friction × axle grip
const HANDBRAKE_LAT = 0.5; // locked rear keeps this share of its lateral grip

/** Surface table. `grip` multiplies tyre mu; `rollRes` is the rolling-resistance coefficient;
 *  `peakSlipMul` widens the slip angle at peak grip (loose surfaces are more progressive);
 *  `shape` is the Pacejka C factor (lower = gentler falloff past the peak);
 *  `offroad` surfaces scale with the vehicle's offroadRetention. */
export const SURFACES = {
  asphalt: { grip: 1.0, rollRes: 0.014, peakSlipMul: 1.0, shape: 1.45, offroad: false },
  wet: { grip: 0.78, rollRes: 0.016, peakSlipMul: 1.05, shape: 1.5, offroad: false },
  dirt: { grip: 0.8, rollRes: 0.06, peakSlipMul: 1.45, shape: 1.25, offroad: true },
  gravel: { grip: 0.74, rollRes: 0.07, peakSlipMul: 1.55, shape: 1.22, offroad: true },
  sand: { grip: 0.6, rollRes: 0.12, peakSlipMul: 1.8, shape: 1.15, offroad: true },
  salt: { grip: 0.86, rollRes: 0.012, peakSlipMul: 1.2, shape: 1.35, offroad: false },
};

/** Assist levels. The game's steeringMode maps: "assisted"→assisted, "normal"→standard, "simulation"→sim.
 *  ABS/TCS/STM stay independent toggles (as in Forza). */
export const ASSIST_PRESETS = {
  assisted: {
    steerRise: 2.6, // touch steer ramp-in (full lock per second) at standstill
    steerReturn: 6.0, // return-to-centre rate
    steerRiseSpeedRef: 28, // ramp-in slows as speed rises: rise / (1 + v/ref)
    slipLimit: 1.0, // front steer limited to this × peak slip angle (0 = off)
    speedSteerReduce: 0.55, // geometric lock reduction at high speed (0..1)
    countersteer: 0.95, // fraction of body slip fed back as countersteer
    stmSlipDeg: 9, // STM intervenes past this body slip
    stmDriftSlipDeg: 30, // ...or past this while a handbrake/throttle drift is held
    stmGain: 9,
  },
  standard: {
    steerRise: 3.3,
    steerReturn: 6.5,
    steerRiseSpeedRef: 34,
    slipLimit: 1.25,
    speedSteerReduce: 0.45,
    countersteer: 0.55,
    stmSlipDeg: 14,
    stmDriftSlipDeg: 40,
    stmGain: 6,
  },
  sim: {
    steerRise: 5.0,
    steerReturn: 7.5,
    steerRiseSpeedRef: 60,
    slipLimit: 0,
    speedSteerReduce: 0.3,
    countersteer: 0,
    stmSlipDeg: 22,
    stmDriftSlipDeg: 55,
    stmGain: 4,
  },
};

export function assistLevelFromSteeringMode(mode) {
  if (mode === "assisted") return "assisted";
  if (mode === "simulation" || mode === "sim") return "sim";
  return "standard";
}

const DEFAULT_GEARS = [3.6, 2.19, 1.41, 1.0, 0.83, 0.69];

/** Per-spec derived parameters, computed once and cached (keyed by the spec object). */
const derivedCache = new WeakMap();

function num(v, d) {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}

export function resolveDrive(spec) {
  let d = derivedCache.get(spec);
  if (d) return d;
  const src = (spec && spec.drive) || {};
  const mass = num(src.mass, num(spec && spec.mass, 1600));
  const wheelbase = num(spec && spec.wheelbase, 2.7);
  const track = num(spec && spec.trackWidth, 1.7);
  const wheelRadius = num(spec && spec.wheelRadius, 0.36);
  const topSpeed = num(src.topSpeed, num(spec && spec.baseMaxSpeed, 40));
  const legacyDrive = String((spec && spec.driveType) || "RWD").toUpperCase();
  const layout = src.layout || (legacyDrive === "4WD" ? "AWD" : legacyDrive === "FWD" ? "FWD" : legacyDrive === "AWD" ? "AWD" : "RWD");
  const frontSplit = layout === "FWD" ? 1 : layout === "RWD" ? 0 : num(src.frontTorqueSplit, 0.45);
  const weightFront = num(src.weightFront, 0.55);
  const gears = Array.isArray(src.gears) && src.gears.length ? src.gears.slice() : DEFAULT_GEARS.slice();
  const redline = num(src.redlineRpm, 6500);
  const idle = num(src.idleRpm, 850);
  const topGear = gears[gears.length - 1];
  // Final drive: if not given, top gear reaches redline at topSpeed × topGearHeadroom.
  const headroom = num(src.topGearHeadroom, 1.18);
  const finalDrive = num(
    src.finalDrive,
    (redline * wheelRadius) / (RPM_PER_RADS * topGear * topSpeed * headroom)
  );
  const legacyAccel = num(spec && spec.baseAccel, 20);
  d = {
    mass,
    wheelbase,
    track,
    a: 0, // CG → front axle (set below)
    b: 0, // CG → rear axle
    weightFront,
    cgHeight: num(src.cgHeight, 0.55),
    iz: 0,
    wheelRadius,
    topSpeed,
    layout,
    frontSplit,
    mu: num(src.tireGrip, 1.0),
    peakSlip: (num(src.peakSlipDeg, 8) * Math.PI) / 180,
    rearGripBias: num(src.rearGripBias, 1.0),
    loadSens: num(src.loadSensitivity, 0.12),
    rollDistFront: num(src.rollStiffnessFront, 0.55),
    clA: num(src.downforceClA, 0.1),
    aeroBalanceFront: num(src.aeroBalanceFront, 0.45),
    brakeG: num(src.brakeG, 1.1),
    brakeBiasFront: num(src.brakeBiasFront, 0.64),
    maxSteer: (num(src.maxSteerDeg, 32) * Math.PI) / 180,
    steerRackRate: num(src.steerRackRate, 3.2),
    gears,
    reverseRatio: num(src.reverseRatio, 3.4),
    finalDrive,
    redline,
    idle,
    peakTorque: num(src.peakTorqueNm, mass * 0.11 * (legacyAccel / 20)),
    peakTorqueRpm: num(src.peakTorqueRpm, redline * 0.6),
    torqueFalloff: num(src.torqueFalloff, 0.25),
    launchRpm: num(src.launchRpm, Math.min(redline * 0.55, 4200)),
    upshiftRpm: num(src.upshiftRpm, redline * 0.95),
    downshiftRpm: num(src.downshiftRpm, idle + (redline - idle) * 0.32),
    shiftTime: num(src.shiftTime, 0.25),
    drivetrainEff: num(src.drivetrainEff, 0.85),
    engineBrake: num(src.engineBrake, 0.28),
    rollGain: num(src.rollGain, 0.07),
    pitchGain: num(src.pitchGain, 0.045),
    suspLag: num(src.suspensionLag, 0.12),
    offroadRetention: num(spec && spec.offroadRetention, 0.8),
    dragK: 0,
  };
  d.a = wheelbase * (1 - weightFront);
  d.b = wheelbase * weightFront;
  d.iz = mass * d.a * d.b * num(src.yawInertiaScale, 1.0);
  // Drag auto-calibrated so terminal velocity on asphalt equals topSpeed (or use dragK override).
  if (typeof src.dragK === "number") {
    d.dragK = src.dragK;
  } else {
    const rpmTop = (topSpeed / wheelRadius) * RPM_PER_RADS * topGear * finalDrive;
    const fDrive = (engineTorque(d, rpmTop) * topGear * finalDrive * d.drivetrainEff) / wheelRadius;
    const fRoll = SURFACES.asphalt.rollRes * mass * G;
    d.dragK = Math.max(0.2, (fDrive - fRoll) / (topSpeed * topSpeed));
  }
  derivedCache.set(spec, d);
  return d;
}

/** Normalised-shape torque curve × peak torque. Zero past redline. */
export function engineTorque(d, rpm) {
  if (rpm >= d.redline) return 0;
  let shape;
  if (rpm <= d.peakTorqueRpm) {
    let t = (rpm - d.idle) / Math.max(1, d.peakTorqueRpm - d.idle);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    shape = 0.55 + 0.45 * t * t * (3 - 2 * t);
  } else {
    const t = (rpm - d.peakTorqueRpm) / Math.max(1, d.redline - d.peakTorqueRpm);
    shape = 1 - d.torqueFalloff * t * t;
  }
  return d.peakTorque * shape;
}

/** Simplified Pacejka "magic formula" (E = 0), normalised so the peak (=1) sits at x = 1,
 *  where x = slip / peakSlip. Past the peak it falls to sin(C·π/2) (≈0.76 for C = 1.45). */
export function tireCurve(x, shapeC) {
  const B = Math.tan(Math.PI / (2 * shapeC));
  return Math.sin(shapeC * Math.atan(B * x));
}

export function createDrivingState(spec) {
  const d = spec ? resolveDrive(spec) : null;
  return {
    vFwd: 0,
    vLat: 0,
    yawRate: 0,
    yaw: 0,
    steerInput: 0, // filtered touch steer (-1..1)
    steerAngle: 0, // road-wheel angle (rad)
    gear: 1, // -1 = R, 1..n
    targetGear: 1,
    shiftTimer: 0,
    shiftEvent: 0, // +1 upshift / -1 downshift this frame, else 0
    rpm: d ? d.idle : 850,
    rpmNorm: 0,
    limiter: false,
    limiterPhase: 0,
    axFilt: 0, // filtered longitudinal accel (m/s²) — drives pitch & weight transfer
    ayFilt: 0, // filtered lateral accel (m/s²) — drives roll & lateral transfer
    roll: 0, // body roll for the visual mesh (rad, sign matches old game.js bodyRoll)
    pitch: 0, // body pitch for the visual mesh (rad, sign matches old accelSquat)
    bodySlip: 0, // rad
    slipFront: 0,
    slipRear: 0,
    loadFL: 0,
    loadFR: 0,
    loadRL: 0,
    loadRR: 0,
    frontSlide: 0, // 0..1 how far past the friction limit (for skid audio/marks)
    rearSlide: 0,
    wheelspin: 0, // 0..1 drive-axle wheelspin
    longForce: 0, // net longitudinal force / mass (m/s²)
    absActive: false,
    tcsActive: false,
    stmActive: false,
    handbrakeGrace: 0,
    drifting: false,
  };
}

export function createDrivingInputs() {
  return {
    steer: 0, // raw -1..1 (buttons are digital, slider/tilt analog)
    gas: 0, // 0..1
    brake: 0, // 0..1 (also reverse when stopped)
    handbrake: false,
    assistLevel: "standard",
    abs: true,
    tcs: true,
    stm: true,
    assistBlend: 0.45, // existing steeringAssist slider: scales countersteer help
    steerSens: 1,
    surface: "asphalt",
    gripMult: 1, // weather × upgrades
    offroadRetention: -1, // <0 → use spec value
    powerMult: 1, // nitro, drafting, upgrades
    dragMult: 1, // top-speed upgrades, drafting, damage
    steerPull: 0, // rad, damaged wheel pull
    engineOn: true,
    airborne: false,
  };
}

// --- module scratch (no allocations per step) ---
const axleOut = { fx: 0, fy: 0, slide: 0, limited: false };

function solveAxle(Gcap, fyPure, fxDem, limitOn) {
  axleOut.limited = false;
  if (Gcap <= 1) {
    axleOut.fx = 0;
    axleOut.fy = 0;
    axleOut.slide = 0;
    return;
  }
  const fyRatio = fyPure / Gcap;
  const avail = Gcap * Math.sqrt(Math.max(0.0625, 1 - fyRatio * fyRatio));
  const absFx = fxDem < 0 ? -fxDem : fxDem;
  const sgn = fxDem < 0 ? -1 : 1;
  if (absFx <= avail) {
    axleOut.fx = fxDem;
    const fyMax = Math.sqrt(Math.max(0, Gcap * Gcap - fxDem * fxDem));
    axleOut.fy = fyPure > fyMax ? fyMax : fyPure < -fyMax ? -fyMax : fyPure;
    axleOut.slide = 0;
  } else if (limitOn) {
    axleOut.fx = sgn * avail;
    axleOut.fy = fyPure;
    axleOut.slide = 0;
    axleOut.limited = absFx > avail * 1.05;
  } else if (absFx <= Gcap) {
    // Longitudinal priority: lateral grip is what gives way (power oversteer / brake understeer)
    axleOut.fx = fxDem;
    const fyMax = Math.sqrt(Math.max(0, Gcap * Gcap - fxDem * fxDem));
    axleOut.fy = fyPure > fyMax ? fyMax : fyPure < -fyMax ? -fyMax : fyPure;
    axleOut.slide = (absFx - avail) / Math.max(1, Gcap - avail);
  } else {
    // Wheels spinning / locked: sliding friction, little lateral hold
    axleOut.fx = sgn * 0.82 * Gcap;
    axleOut.fy = fyPure * 0.4;
    axleOut.slide = 1;
  }
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function gearRatio(d, gear) {
  return gear < 0 ? d.reverseRatio : d.gears[clamp(gear, 1, d.gears.length) - 1];
}

/**
 * Advance the vehicle by dt seconds. Mutates and returns `state`.
 */
export function stepDriving(state, inputs, spec, dt) {
  const d = resolveDrive(spec);
  if (!(dt > 0)) return state;
  if (dt > 0.1) dt = 0.1;
  const preset = ASSIST_PRESETS[inputs.assistLevel] || ASSIST_PRESETS.standard;
  const surf = SURFACES[inputs.surface] || SURFACES.asphalt;
  const retention = inputs.offroadRetention >= 0 ? inputs.offroadRetention : d.offroadRetention;
  const surfGrip = surf.offroad ? Math.min(1, surf.grip * (0.55 + 0.5 * retention)) : surf.grip;
  const rollRes = surf.offroad ? surf.rollRes * (1.6 - retention) : surf.rollRes;
  const gripMult = num(inputs.gripMult, 1) * surfGrip;
  const peakSlip = d.peakSlip * surf.peakSlipMul;
  const shapeC = surf.shape;

  let u = num(state.vFwd, 0);
  let v = num(state.vLat, 0);
  let r = num(state.yawRate, 0);
  const speed = Math.abs(u);

  // ---------------- Gearbox & pedals ----------------
  const gasIn = clamp(num(inputs.gas, 0), 0, 1);
  const brakeIn = clamp(num(inputs.brake, 0), 0, 1);
  state.shiftEvent = 0;
  if (state.gear >= 1 && brakeIn > 0.05 && gasIn < 0.05 && u < 0.6) {
    state.gear = -1;
    state.targetGear = -1;
    state.shiftTimer = 0;
  } else if (state.gear === -1 && gasIn > 0.05 && u > -0.6) {
    state.gear = 1;
    state.targetGear = 1;
    state.shiftTimer = 0;
  }
  const reversing = state.gear === -1;
  let throttle = reversing ? brakeIn : gasIn;
  let brake = reversing ? gasIn : brakeIn;
  if (!reversing && u < -0.6 && gasIn > 0) brake = Math.max(brake, gasIn); // rolling back: gas brakes first
  const handbrake = !!inputs.handbrake;
  // Drift window: opened by the handbrake, held open while the driver keeps a throttle drift going
  if (handbrake || (state.handbrakeGrace > 0 && state.drifting && throttle > 0.5)) state.handbrakeGrace = 0.9;
  else state.handbrakeGrace = Math.max(0, state.handbrakeGrace - dt);

  if (state.shiftTimer > 0) {
    state.shiftTimer -= dt;
    if (state.shiftTimer <= 0) {
      state.shiftTimer = 0;
      state.gear = state.targetGear;
    }
  }
  const nGears = d.gears.length;
  const wheelRpmPerMs = RPM_PER_RADS / d.wheelRadius;
  let ratio = gearRatio(d, state.gear) * d.finalDrive;
  let rpmWheel = speed * wheelRpmPerMs * ratio;
  if (!reversing && state.shiftTimer <= 0 && speed > 1) {
    const upRpm = d.redline * 0.55 + (d.upshiftRpm - d.redline * 0.55) * throttle;
    const braking = brake > 0.1;
    const downRpm = braking
      ? d.idle + (d.redline - d.idle) * 0.48
      : throttle > 0.9
      ? d.idle + (d.redline - d.idle) * 0.42
      : d.downshiftRpm;
    if (state.gear < nGears && rpmWheel > upRpm && state.wheelspin < 0.5) {
      state.targetGear = state.gear + 1;
      state.shiftTimer = d.shiftTime;
      state.shiftEvent = 1;
    } else if (state.gear > 1 && rpmWheel < downRpm) {
      const lowerRpm = rpmWheel * (d.gears[state.gear - 2] / d.gears[state.gear - 1]);
      if (lowerRpm < upRpm * 0.92 && lowerRpm < d.redline * 0.97) {
        state.targetGear = state.gear - 1;
        state.shiftTimer = d.shiftTime * 0.6;
        state.shiftEvent = -1;
      }
    }
  }
  const inShift = state.shiftTimer > 0;
  const engineOn = inputs.engineOn !== false;

  // Engine rpm (clutch slips up to launch rpm in 1st / reverse)
  let rpmTarget = rpmWheel;
  const lowGear = state.gear === 1 || reversing;
  if (lowGear && engineOn) {
    const clutchRpm = d.idle + (d.launchRpm - d.idle) * throttle;
    if (rpmTarget < clutchRpm) rpmTarget = clutchRpm;
  }
  if (inShift) {
    const nextRatio = gearRatio(d, state.targetGear) * d.finalDrive;
    rpmTarget = speed * wheelRpmPerMs * nextRatio;
  }
  if (rpmTarget < d.idle) rpmTarget = d.idle;
  if (!engineOn) rpmTarget = 0;
  state.limiter = rpmWheel >= d.redline * 0.995 && throttle > 0 && !inShift;
  if (rpmTarget > d.redline) rpmTarget = d.redline;
  if (state.limiter) {
    state.limiterPhase = (state.limiterPhase + 1) % 4;
    rpmTarget -= state.limiterPhase < 2 ? 0 : d.redline * 0.03;
  }
  state.rpm += (rpmTarget - state.rpm) * Math.min(1, dt * (inShift ? 22 : 14));
  state.rpmNorm = clamp((state.rpm - d.idle) / (d.redline - d.idle), 0, 1);

  // Drive force at the contact patch (whole car), before traction limits
  let driveForce = 0;
  if (engineOn && !inShift && !(handbrake && d.layout !== "FWD")) {
    const powerMult = num(inputs.powerMult, 1);
    if (throttle > 0.01) {
      const tq = state.limiter ? 0 : engineTorque(d, Math.max(rpmTarget, d.idle));
      driveForce = (tq * throttle * powerMult * ratio * d.drivetrainEff) / d.wheelRadius;
    } else if (speed > 1.5) {
      // Engine braking, grows with rpm
      const eb = d.engineBrake * d.peakTorque * (0.3 + 0.7 * Math.min(1, rpmWheel / d.redline));
      driveForce = -(eb * ratio) / d.wheelRadius;
    }
    if (reversing) driveForce = -driveForce;
  }

  // ---------------- Steering (once per frame) ----------------
  const steerRaw = clamp(num(inputs.steer, 0) * num(inputs.steerSens, 1), -1, 1);
  const cur = state.steerInput;
  const returning = Math.abs(steerRaw) < Math.abs(cur) || steerRaw * cur < 0;
  const rate = returning ? preset.steerReturn : preset.steerRise / (1 + speed / preset.steerRiseSpeedRef);
  const dS = steerRaw - cur;
  const maxDS = rate * dt;
  state.steerInput = cur + (dS > maxDS ? maxDS : dS < -maxDS ? -maxDS : dS);

  const speedFactor = 1 / (1 + preset.speedSteerReduce * (speed / 30) * (speed / 30));
  let lock = d.maxSteer * speedFactor;
  let delta = state.steerInput * lock;
  const blend = clamp(num(inputs.assistBlend, 0.45), 0, 1);
  const beta = Math.atan2(v, Math.max(speed, 0.5));
  if (preset.countersteer > 0 && speed > 4 && !reversing) {
    const dead = 0.035;
    const excess = beta > dead ? beta - dead : beta < -dead ? beta + dead : 0;
    delta += excess * preset.countersteer * (0.6 + 0.8 * blend);
  }
  if (preset.slipLimit > 0 && speed > 6 && !reversing) {
    const base = Math.atan2(v + d.a * r, speed);
    const lim = peakSlip * preset.slipLimit;
    const hi = Math.min(d.maxSteer, base + lim);
    const lo = Math.max(-d.maxSteer, base - lim);
    delta = delta > hi ? hi : delta < lo ? lo : delta;
  }
  delta += num(inputs.steerPull, 0) * Math.min(1, speed / 14);
  delta = clamp(delta, -d.maxSteer, d.maxSteer);
  const rack = d.steerRackRate * dt;
  const dd = delta - state.steerAngle;
  state.steerAngle += dd > rack ? rack : dd < -rack ? -rack : dd;
  const steer = state.steerAngle;
  const cosD = Math.cos(steer);
  const sinD = Math.sin(steer);

  // ---------------- Substepped rigid-body integration ----------------
  let n = Math.ceil(dt / MAX_SUBSTEP);
  if (n > MAX_SUBSTEPS) n = MAX_SUBSTEPS;
  const h = dt / n;
  const m = d.mass;
  const airborne = !!inputs.airborne;
  const dragK = d.dragK * num(inputs.dragMult, 1);
  const staticF = m * G * d.weightFront;
  const staticR = m * G - staticF;
  const nomF = staticF * 0.5;
  const nomR = staticR * 0.5;
  const tcsOn = !!inputs.tcs;
  const absOn = !!inputs.abs;
  const stmOn = !!inputs.stm;
  const suspK = Math.min(1, h / d.suspLag);

  let absAct = false;
  let tcsAct = false;
  let stmAct = false;
  let frontSlideAcc = 0;
  let rearSlideAcc = 0;
  let fxSum = 0;

  for (let i = 0; i < n; i++) {
    const spd = u < 0 ? -u : u;
    const dirU = u < -0.05 ? -1 : u > 0.05 ? 1 : 0;

    // Loads: static + aero + longitudinal + lateral transfer
    const down = airborne ? 0 : 0.5 * RHO * d.clA * u * u;
    const dLong = (m * state.axFilt * d.cgHeight) / d.wheelbase;
    let fzF = staticF + down * d.aeroBalanceFront - dLong;
    let fzR = staticR + down * (1 - d.aeroBalanceFront) + dLong;
    if (fzF < 0) fzF = 0;
    if (fzR < 0) fzR = 0;
    const dLat = (m * state.ayFilt * d.cgHeight) / d.track;
    const latF = dLat * d.rollDistFront;
    const latR = dLat - latF;
    const fl = Math.max(0, fzF * 0.5 - latF);
    const fr = Math.max(0, fzF * 0.5 + latF);
    const rl = Math.max(0, fzR * 0.5 - latR);
    const rr = Math.max(0, fzR * 0.5 + latR);
    let gF = 0;
    let gR = 0;
    if (!airborne) {
      const muF = d.mu * gripMult;
      const muR = muF * d.rearGripBias;
      gF =
        muF * (fl * clamp(1 - d.loadSens * (fl / nomF - 1), 0.5, 1.25) + fr * clamp(1 - d.loadSens * (fr / nomF - 1), 0.5, 1.25));
      gR =
        muR * (rl * clamp(1 - d.loadSens * (rl / nomR - 1), 0.5, 1.25) + rr * clamp(1 - d.loadSens * (rr / nomR - 1), 0.5, 1.25));
    }

    // Slip angles (general form, valid forwards and in reverse)
    const vfx = u * cosD + (v + d.a * r) * sinD;
    const vfy = -u * sinD + (v + d.a * r) * cosD;
    const alphaF = Math.atan(vfy / Math.max(Math.abs(vfx), 2));
    const alphaR = Math.atan((v - d.b * r) / Math.max(spd, 2));
    let fyF = -gF * tireCurve(alphaF / peakSlip, shapeC);
    let fyR = -gR * tireCurve(alphaR / peakSlip, shapeC);

    // Longitudinal demands per axle
    let dF = driveForce * d.frontSplit;
    let dR = driveForce - dF;
    const lowSpeedFade = spd < 0.5 ? spd / 0.5 : 1;
    const brakeTotal = brake * d.brakeG * m * G * lowSpeedFade;
    const bF = -dirU * brakeTotal * d.brakeBiasFront;
    const bR = -dirU * brakeTotal * (1 - d.brakeBiasFront);
    const isDriving = driveForce * (dirU || 1) > 0;

    // Front axle
    solveAxle(gF, fyF, dF + bF, (isDriving && tcsOn && bF === 0) || (brake > 0 && absOn));
    let fxF = axleOut.fx;
    fyF = axleOut.fy;
    if (axleOut.limited) {
      if (brake > 0) absAct = true;
      else tcsAct = true;
    }
    frontSlideAcc += axleOut.slide;

    // Rear axle (handbrake locks it)
    let fxR;
    if (handbrake && spd > 0.3 && gR > 1) {
      fxR = -dirU * HANDBRAKE_LONG * gR * lowSpeedFade;
      fyR *= HANDBRAKE_LAT;
      rearSlideAcc += 1;
    } else {
      solveAxle(gR, fyR, dR + bR, (isDriving && tcsOn && bR === 0) || (brake > 0 && absOn));
      fxR = axleOut.fx;
      fyR = axleOut.fy;
      if (axleOut.limited) {
        if (brake > 0) absAct = true;
        else tcsAct = true;
      }
      rearSlideAcc += axleOut.slide;
    }

    // Resistances
    const fRoll = airborne ? 0 : -dirU * rollRes * m * G * Math.min(1, spd / 0.5);
    const fDrag = -dragK * u * spd;

    const fx = fxF * cosD - fyF * sinD + fxR + fRoll + fDrag;
    const fy = fxF * sinD + fyF * cosD + fyR;
    let mz = d.a * (fxF * sinD + fyF * cosD) - d.b * fyR;

    // STM: yaw-rate ceiling from available grip + body-slip damping (relaxed briefly after handbrake)
    if (stmOn && spd > 5 && !airborne) {
      const inDrift = state.handbrakeGrace > 0;
      const muEff = (gF + gR) / Math.max(1, m * G);
      const rMax = inDrift ? 1e9 : ((muEff * G) / spd) * 1.15;
      const ar = r < 0 ? -r : r;
      const b = Math.atan2(v, spd);
      const thr = ((inDrift ? preset.stmDriftSlipDeg : preset.stmSlipDeg) * Math.PI) / 180;
      const ab = b < 0 ? -b : b;
      if (ar > rMax || ab > thr) {
        const excessR = ar > rMax ? ar - rMax : 0;
        const excessB = ab > thr ? (ab - thr) / thr : 0;
        mz -= (r > 0 ? 1 : -1) * d.iz * preset.stmGain * (excessR + excessB * ar);
        stmAct = true;
      }
    }

    // Integrate (semi-implicit)
    const ax = fx / m;
    const ay = fy / m;
    u += (ax + r * v) * h;
    v += (ay - r * u) * h;
    r += (mz / d.iz) * h;

    // Low-speed blend toward kinematic bicycle (avoids slip-angle singularities)
    const spd2 = u < 0 ? -u : u;
    if (spd2 < 4 && !airborne) {
      const k = spd2 <= 1 ? 0 : (spd2 - 1) / 3;
      const kk = k * k * (3 - 2 * k);
      const rKin = (u * Math.tan(steer)) / d.wheelbase;
      r = rKin + (r - rKin) * kk;
      v *= 1 - (1 - kk) * Math.min(1, h * 10);
    }
    if (airborne) {
      r *= 1 - Math.min(1, h * 0.5);
    }
    // Stop cleanly instead of jittering around zero
    if (spd2 < 0.08 && throttle < 0.01) {
      u = 0;
      if (brake > 0.01) v *= 0.5;
    }

    state.axFilt += (ax - state.axFilt) * suspK;
    state.ayFilt += (ay - state.ayFilt) * suspK;
    fxSum += ax;

    // Telemetry from last substep
    state.slipFront = alphaF;
    state.slipRear = alphaR;
    state.loadFL = fl;
    state.loadFR = fr;
    state.loadRL = rl;
    state.loadRR = rr;
  }

  // Guard against any numerical blow-up
  if (!Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(r)) {
    u = 0;
    v = 0;
    r = 0;
    state.axFilt = 0;
    state.ayFilt = 0;
  }
  if (r > 6) r = 6;
  else if (r < -6) r = -6;

  state.vFwd = u;
  state.vLat = v;
  state.yawRate = r;
  state.yaw = num(state.yaw, 0) + r * dt;
  state.longForce = fxSum / n;
  state.frontSlide = frontSlideAcc / n;
  state.rearSlide = rearSlideAcc / n;
  const driveSlide = d.layout === "FWD" ? state.frontSlide : d.layout === "RWD" ? state.rearSlide : 0.5 * (state.frontSlide + state.rearSlide);
  state.wheelspin = throttle > 0.05 && !handbrake ? driveSlide : 0;
  state.absActive = absAct;
  state.tcsActive = tcsAct;
  state.stmActive = stmAct;
  state.bodySlip = Math.atan2(v, Math.max(Math.abs(u), 0.5));
  state.drifting = Math.abs(u) > 6 && Math.abs(state.bodySlip) > 0.17;
  state.roll = clamp((state.ayFilt / G) * d.rollGain, -0.16, 0.16);
  state.pitch = clamp((-state.axFilt / G) * d.pitchGain, -0.1, 0.1);
  if (!Number.isFinite(state.rpm)) state.rpm = d.idle;
  return state;
}
