# Deadline Drive — Driving Model

Forza Horizon-style **sim-cade** handling for a touch phone. The model lives in
`app/src/main/assets/game/src/drivingModel.js`: a pure module with no THREE/DOM
dependencies, so it is unit-tested in Node (`app/src/test/js/drivingModel.test.mjs`).

```js
import { createDrivingState, createDrivingInputs, stepDriving } from "./drivingModel.js";
const state = createDrivingState(spec);   // once per vehicle (game.js stores it as v.dm)
const inputs = createDrivingInputs();     // once, reused every frame
stepDriving(state, inputs, spec, dt);     // mutates + returns state, no allocations
```

`game.js → _stepDriving` re-syncs `state.vFwd / vLat / yawRate / yaw` from the vehicle every frame
(collisions and respawns write `v.vx / v.vz` directly), fills the inputs, steps the model, and keeps
its own world-space integration, terrain following, collisions, particles and HUD.

## 1. The model

**Body frame.** `x` = forward (`vFwd`), `y` = lateral (`vLat`, along the game's `right` vector
`(cos yaw, −sin yaw)`). Positive `yawRate` and positive steer turn toward `+y` — the same convention the
old integrator used, so `rawSteer` keeps its sign.

**Dynamic bicycle model** (one front axle, one rear axle), integrated with semi-implicit Euler in fixed
substeps of ≤ 1/120 s (max 8 per frame):

```
du/dt = Fx/m + r·v        dv/dt = Fy/m − r·u        dr/dt = Mz/Iz
Iz = m · a · b · yawInertiaScale       (a, b = CG→front / CG→rear axle)
```

Below 4 m/s it blends to the **kinematic** bicycle (`r = u·tanδ/L`) and bleeds lateral velocity, which removes
the slip-angle singularity at standstill.

**Tyres.** Slip angle per axle, general form valid in reverse:
`αf = atan(v_wheel_lat / max(|v_wheel_long|, 2))`, `αr = atan((v − b·r) / max(|u|, 2))`.
Lateral force uses a simplified Pacejka magic formula with `E = 0`, normalised so the peak sits exactly at
`peakSlipDeg`:

```
F = −G_axle · sin(C · atan(B · α/αpeak)),   B = tan(π / 2C)
```

Past the peak it falls to `sin(C·π/2)` (≈ 0.76 for C = 1.45 on asphalt; gentler on loose surfaces), which is
what makes slides catchable and drifts sustainable.

**Axle grip & load.** `G_axle = Σ_tyres μ_i · Fz_i · surfaceGrip · gripMult`, with load sensitivity
`μ_i = μ · (1 − loadSensitivity · (Fz_i/Fz_static − 1))` (clamped 0.5–1.25). Uneven left/right load therefore
costs grip, so lateral transfer and roll-stiffness distribution set the balance.

* Longitudinal transfer: `ΔFz = m · ax · cgHeight / wheelbase` (filtered `ax`, lag = `suspensionLag`).
  Lifting or braking loads the nose → **lift-off oversteer** and **trail-braking rotation** emerge naturally.
* Lateral transfer: `m · ay · cgHeight / track`, split front/rear by `rollStiffnessFront`.
* Aero: downforce `½ρ·ClA·u²` split by `aeroBalanceFront`; drag `dragK·u²` (see below).

**Friction circle.** Each axle has a combined capacity `G`. Longitudinal demand (drive + brake + engine brake)
is solved against it:

| demand | result |
|---|---|
| fits inside the circle | full Fx, Fy trimmed to `√(G² − Fx²)` |
| exceeds what's left after cornering, **TCS/ABS on** | Fx clamped to what's left, Fy kept (assist light on) |
| exceeds what's left, assists off, `|Fx| ≤ G` | longitudinal priority: Fy gives way → power oversteer / brake understeer |
| exceeds `G` (wheelspin / lock-up) | sliding: Fx = 0.82 G, Fy = 0.4 × pure lateral |

**Handbrake** locks the rear: Fx = 0.6 G_rear opposing motion, rear lateral × 0.5, and the clutch is
disengaged on RWD/AWD. It also opens a **drift window** (0.9 s, kept open while you hold a throttle drift) in
which STM tolerates a larger body slip.

**Drivetrain.** `layout` RWD / AWD / FWD (`4WD` in the legacy `driveType` maps to AWD) with
`frontTorqueSplit` for AWD. Engine torque curve: rises from 55 % at idle to 100 % at `peakTorqueRpm`
(smoothstep), then falls by `torqueFalloff` (quadratic) to the redline, zero past it.
Wheel force = `T(rpm) · throttle · powerMult · gear · finalDrive · drivetrainEff / wheelRadius`.

**Gearbox (auto).** Real ratios per chassis. Upshift above `lerp(0.55·redline, upshiftRpm, throttle)` (no
upshift while the drive wheels are spinning); downshift below `downshiftRpm` (or ~42 % of the band on
kickdown, ~48 % under braking for engine braking) if the lower gear won't over-rev. No drive torque during
`shiftTime` (downshifts take 60 %). Clutch slips up to `launchRpm` in 1st/R. **Rev limiter** cuts torque at
redline (the rpm flutters). **Engine braking** = `engineBrake · peakTorque · (0.3 + 0.7·rpm/redline)`
through the gearing. Brake at standstill selects R; gas in R at standstill selects 1st.

**Top speed via drag.** If `dragK` is not given it is auto-calibrated so terminal velocity on asphalt in top
gear equals `baseMaxSpeed` (the world/AI balance stays intact). `finalDrive`, if not given, puts redline in top
gear at `baseMaxSpeed × topGearHeadroom` (1.18) so nitro/drafting can push past it. Both are game-scaled: top
speeds in this world are compressed (69–105 mph), so final drives are shorter and drag higher than the real cars.

**Outputs** (`state`): `vFwd, vLat, yawRate, yaw, steerAngle, gear (−1 = R), rpm, rpmNorm, limiter,
shiftEvent (±1 on the frame a shift starts), roll, pitch, bodySlip, slipFront, slipRear, load{FL,FR,RL,RR},
frontSlide, rearSlide, wheelspin, longForce (m/s²), absActive, tcsActive, stmActive, drifting`.
`roll` / `pitch` follow the old `bodyRoll` / `accelSquat` sign conventions; game.js also copies them to
`v.bodyRoll` / `v.bodyPitch` for mesh/camera hooks.

## 2. Assists

`settings.steeringMode` maps to the assist level: `assisted → Assisted`, `normal → Standard`,
`simulation → Sim`. ABS, TCS and STM remain independent toggles (`absEnabled`, `tcsEnabled`, `stmEnabled`),
and the existing `steeringAssist` slider (0–1) scales countersteer help.

| Tunable (`ASSIST_PRESETS`) | Meaning | Assisted | Standard | Sim |
|---|---|---|---|---|
| `steerRise` | touch steer ramp-in, full lock per second at standstill | 2.6 | 3.3 | 5.0 |
| `steerRiseSpeedRef` | ramp-in slows with speed: `rise / (1 + v/ref)` | 28 | 34 | 60 |
| `steerReturn` | return-to-centre rate (faster than ramp-in) | 6.0 | 6.5 | 7.5 |
| `speedSteerReduce` | speed-sensitive lock: `lock / (1 + k·(v/30)²)` | 0.55 | 0.45 | 0.30 |
| `slipLimit` | steer clamped so front slip ≤ this × peak slip (0 = off). A full button press = optimal grip | 1.0 | 1.25 | 0 |
| `countersteer` | share of body slip (past a 2° deadzone) fed back as countersteer, × (0.6 + 0.8·steeringAssist) | 0.95 | 0.55 | 0 |
| `stmSlipDeg` | STM intervenes past this body slip | 9 | 14 | 22 |
| `stmDriftSlipDeg` | …or past this inside the handbrake/throttle drift window | 30 | 40 | 55 |
| `stmGain` | STM corrective yaw moment gain | 9 | 6 | 4 |

* **ABS** — brake force per axle limited to what the friction circle has left, so steering works under
  braking. Off: wheels lock (Fx 0.82 G, lateral 0.4×) → straight-line understeer.
* **TCS** — drive force limited the same way. Off: RWD power oversteer / wheelspin smoke.
* **STM** — yaw-rate ceiling `1.15·μg/u` plus body-slip damping via a corrective yaw moment (disabled
  ceiling inside the drift window). Only when `stm` is on.
* **Steering rack** — `steerRackRate` (rad/s) is a physical rate limit on the road-wheel angle on top of the
  touch filter.

## 3. Surfaces (`SURFACES`)

world.js only distinguishes road / off-road today, so game.js passes `asphalt` or `dirt`; the other entries
are ready for when biomes exist. Off-road surfaces scale with the vehicle's `offroadRetention` (+ upgrades):
grip × `min(1, 0.55 + 0.5·retention)`, rolling resistance × `(1.6 − retention)`.

| surface | grip | rollRes | peakSlipMul | shape C | scales with offroadRetention |
|---|---|---|---|---|---|
| asphalt | 1.00 | 0.014 | 1.00 | 1.45 | no |
| wet | 0.78 | 0.016 | 1.05 | 1.50 | no |
| dirt | 0.80 | 0.060 | 1.45 | 1.25 | yes |
| gravel | 0.74 | 0.070 | 1.55 | 1.22 | yes |
| sand | 0.60 | 0.120 | 1.80 | 1.15 | yes |
| salt | 0.86 | 0.012 | 1.20 | 1.35 | no |

## 4. Game inputs (`createDrivingInputs`)

| input | set by game.js from |
|---|---|
| `steer` | `rawSteer` (buttons ±1, slider, tilt) |
| `gas`, `brake` | GAS / BRAKE buttons (brake = reverse when stopped) |
| `handbrake` | new **E-BRAKE** hold button (`#btn-handbrake`, `driveInput.handbrake`) |
| `assistLevel`, `abs`, `tcs`, `stm`, `assistBlend`, `steerSens` | settings |
| `surface`, `offroadRetention` | `isOnRoad()`; `spec.offroadRetention + mods.offroadGrip + tune.offroadBonus` |
| `gripMult` | weather road grip × (1 + 0.5·handlingBonus) |
| `powerMult` | tuning accel × (1 + accelBonus) × nitro 1.55 × missing-wheel 0.78 |
| `dragMult` | `1/ratio³` where ratio = (base + maxSpeedBonus + tuning)/base × wheel-damage speedMult; × 0.72 while drafting |
| `steerPull` | damaged-wheel pull |
| `engineOn` | fuel > 0 |
| `airborne` | `airTime > 0.05` (no tyre forces in the air) |

## 5. Per-chassis tunables (`VEHICLE_SPECS[id].drive`)

| key | meaning |
|---|---|
| `layout` | `RWD` / `AWD` / `FWD` |
| `frontTorqueSplit` | AWD share of drive torque to the front axle (0–1) |
| `weightFront` | static front weight fraction (sets CG position a/b) |
| `cgHeight` | CG height (m) — scales all load transfer, roll and pitch |
| `tireGrip` | peak tyre μ on asphalt |
| `peakSlipDeg` | slip angle at peak lateral grip (6–10°) |
| `rearGripBias` | rear μ multiplier (>1 = more stable / understeery) |
| `loadSensitivity` | grip loss per unit of extra tyre load |
| `rollStiffnessFront` | share of lateral load transfer taken by the front axle (higher = more understeer) |
| `downforceClA` | downforce coefficient × area (m²) |
| `aeroBalanceFront` | share of downforce on the front axle |
| `brakeG` | max brake force demand in g (tyres still limit it) |
| `brakeBiasFront` | front share of brake force |
| `maxSteerDeg` | road-wheel lock at standstill |
| `steerRackRate` | max road-wheel steer rate (rad/s) |
| `yawInertiaScale` | `Iz = m·a·b·scale` (lower = more nimble/twitchy) |
| `gears` | forward ratios, 1st → top |
| `reverseRatio` | reverse ratio |
| `finalDrive` | optional; auto (see §1) |
| `topGearHeadroom` | optional (default 1.18): redline in top gear at baseMaxSpeed × this |
| `redlineRpm`, `idleRpm` | engine range |
| `peakTorqueNm`, `peakTorqueRpm`, `torqueFalloff` | torque curve |
| `launchRpm` | clutch-slip rpm at full throttle in 1st/R |
| `upshiftRpm`, `downshiftRpm` | auto-box shift points (downshift default: 32 % of the band) |
| `shiftTime` | seconds without drive per upshift |
| `drivetrainEff` | default 0.85 |
| `engineBrake` | engine-braking torque as a fraction of peak torque |
| `rollGain`, `pitchGain` | visual body roll / pitch in rad per g |
| `suspensionLag` | time constant (s) of the filtered accelerations that drive transfer, roll and pitch |
| `dragK` | optional override of the auto-calibrated drag (N per (m/s)²) |

Chassis without a `drive` block (e.g. new GLB vehicles) still work: everything falls back to defaults derived
from `mass`, `driveType`, `baseMaxSpeed` and `baseAccel`.

## 6. Tuning table

| Chassis | mass kg | layout | frontTorqueSplit | weightFront | cgHeight | tireGrip | peakSlipDeg | rearGripBias | rollStiffnessFront | downforceClA | brakeG | maxSteerDeg |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| starter_truck | 1950 | AWD | 0.4 | 0.57 | 0.74 | 0.95 | 9.5 | 1.08 | 0.62 | 0 | 0.95 | 33 |
| ranger_raptor | 2420 | AWD | 0.42 | 0.57 | 0.78 | 1 | 9 | 1.07 | 0.6 | 0.02 | 1 | 33 |
| bronco_raptor | 2580 | AWD | 0.45 | 0.55 | 0.84 | 0.98 | 10 | 1.08 | 0.62 | 0 | 0.98 | 34 |
| wrx_rally | 1380 | AWD | 0.5 | 0.6 | 0.52 | 1.1 | 8 | 1.05 | 0.56 | 0.35 | 1.15 | 32 |
| challenger_widebody | 2020 | RWD | — | 0.56 | 0.5 | 1.12 | 7 | 1.05 | 0.62 | 0.25 | 1.15 | 31 |
| dakar_coupe | 1610 | AWD | 0.32 | 0.39 | 0.5 | 1.1 | 8.5 | 1.04 | 0.55 | 0.3 | 1.2 | 32 |
| cargo_van | 2740 | AWD | 0.35 | 0.55 | 0.98 | 0.92 | 9 | 1.1 | 0.64 | 0 | 0.9 | 33 |
| desert_buggy | 1090 | RWD | — | 0.4 | 0.55 | 1.05 | 9.5 | 1.02 | 0.5 | 0.4 | 1.1 | 34 |

| Chassis | gears | redlineRpm | peakTorqueNm | peakTorqueRpm | launchRpm | upshiftRpm | shiftTime | engineBrake | finalDrive* | dragK* |
|---|---|---|---|---|---|---|---|---|---|---|
| starter_truck | 3.83/2.22/1.4/1/0.81 | 5200 | 340 | 2800 | 2200 | 4900 | 0.4 | 0.3 | 7.17 | 3.60 |
| ranger_raptor | 4.7/2.99/2.15/1.8/1.52/1.28/1/0.85/0.69/0.64 | 6000 | 540 | 3500 | 2800 | 5700 | 0.2 | 0.26 | 9.15 | 3.18 |
| bronco_raptor | 4.7/2.99/2.15/1.8/1.52/1.28/1/0.85/0.69/0.64 | 6000 | 570 | 3500 | 2800 | 5700 | 0.22 | 0.27 | 10.79 | 4.26 |
| wrx_rally | 3.454/1.947/1.296/0.972/0.78/0.666 | 7000 | 300 | 4000 | 4500 | 6800 | 0.16 | 0.3 | 8.22 | 1.84 |
| challenger_widebody | 4.71/3.14/2.1/1.67/1.29/1/0.84/0.67 | 6400 | 880 | 4200 | 3400 | 6200 | 0.15 | 0.24 | 6.85 | 3.69 |
| dakar_coupe | 4.89/3.17/2.15/1.56/1.18/0.94/0.76/0.61 | 7500 | 520 | 3000 | 5000 | 7300 | 0.1 | 0.28 | 9.46 | 2.76 |
| cargo_van | 4.17/2.34/1.52/1.14/0.87/0.69 | 5500 | 480 | 2500 | 2200 | 5200 | 0.38 | 0.3 | 8.06 | 3.31 |
| desert_buggy | 2.92/2.05/1.56/1.2/0.96 | 7000 | 340 | 5000 | 4200 | 6800 | 0.14 | 0.3 | 6.05 | 1.67 |

| Chassis | 0–60 mph (s) | top speed (m/s / mph) | steady corner @25 m/s, Standard (g) |
|---|---|---|---|
| starter_truck | 11.5 | 31.0 / 69 | 0.84 |
| ranger_raptor | 6.7 | 40.0 / 90 | 0.90 |
| bronco_raptor | 7.4 | 37.0 / 83 | 0.90 |
| wrx_rally | 5.2 | 42.0 / 94 | 1.04 |
| challenger_widebody | 5.8 | 47.0 / 105 | 1.05 |
| dakar_coupe | 3.8 | 45.0 / 101 | 1.00 |
| cargo_van | 10.0 | 36.0 / 81 | 0.78 |
| desert_buggy | 4.3 | 46.0 / 103 | 1.01 |

\* auto-derived. 0–60, top speed and cornering are measured by the model itself (asphalt, Standard, all
assists on); the same measurements are asserted (as ranges) in `drivingModel.test.mjs`.

**Tuning recipes.** More rotation: lower `rearGripBias`, lower `rollStiffnessFront`, lower `yawInertiaScale`.
More stability: the opposite, or more `aeroBalanceFront`-rear downforce. Snappier launches: raise `launchRpm`
(traction-limited cars gain little). Faster 0–60 without touching top speed: `peakTorqueNm` (drag re-calibrates).
More top speed: `baseMaxSpeed` (also used by AI pace).

## 7. Camera

In `_stepDriving` (chase cam only): FOV widens up to +10° from 8 m/s to 46 m/s (plus the existing nitro and
draft kicks and the `cameraFovOffset` setting); the chase yaw lags the car with a speed-dependent rate and swings
45 % toward the direction of travel while sliding; the look-at point leans into the turn by `1.6 × yawRate` m
(smoothed, ±2.2 m); a subtle shake floor rises above 28 m/s and off-road. The chase-cam target vector is reused
instead of allocated per frame.

## 8. AI

AI scavengers (`storm.js → AiScavengerManager`) use their own lightweight kinematic controller driven by
`spec.baseMaxSpeed`, `spec.turnRate` and `spec.wheelRadius`, none of which changed, so AI pace and race
completion are unaffected and the 25-car cost stays where it was. The model itself costs ~1 µs per car per
frame on desktop Node (25 cars ≈ 0.03 ms) with no per-step allocations, so moving bots onto it later is viable.
