import * as THREE from "../vendor/three.module.min.js";
import { canAttachToSocket, createPartInstance } from "./parts.js";
import { createVehicleAtlasTexture } from "./textures.js";
import { createPaintMaterial, createRimMaterial, getVehicleTemplate } from "./modelLoader.js";
import { registerVehicleVfx } from "./vfx.js";

/**
 * 8 Vehicles sharing ONE identical modular rig hierarchy:
 * VehicleRoot
 *  ├─ Body
 *  ├─ Hood_Pivot          (0° -> 70° on rear hinge edge)
 *  ├─ Trunk_Pivot         (trunk 0° -> 80°, tailgate 0° -> -90°, van barn doors 0° -> ±110°)
 *  ├─ DoorL_Pivot         (0° -> 65° on front A-pillar hinge edge)
 *  ├─ DoorR_Pivot         (0° -> 65° on front A-pillar hinge edge)
 *  ├─ Socket_Wheel_FL/FR/RL/RR  (U-01_Wheel)
 *  ├─ Socket_Battery            (U-02_Battery)
 *  ├─ Socket_Engine             (U-03_Engine)
 *  ├─ Socket_FuelTank           (U-05_FuelTank)
 *  ├─ Socket_Headlight_L/R      (U-04_Headlight)
 *  ├─ Socket_Armor_Door_L/R     (U-06_ArmorPanel universal overlay)
 *  ├─ Socket_RoofRack           (U-07_RoofRack universal overlay)
 *  ├─ Socket_BullBar            (U-08_BullBar universal overlay)
 *  └─ Headlight_L/R (emissive lens ON/OFF + fake glow cone; only player's car mounts 1 center SpotLight)
 */
export const VEHICLE_SPECS = {
  starter_truck: {
    id: "starter_truck",
    name: "1994 Rustbelt Hauler",
    realWorldBasis: "Hilux / Classic Ranger Utility",
    layoutBadge: "4WD LADDER",
    chassisType: "ladder_frame",
    rearDoorType: "tailgate",
    enginePosition: "front",
    driveType: "4WD",
    wheelbase: 3.05,
    trackWidth: 1.66,
    wheelRadius: 0.39,
    wheelWidth: 0.25,
    rideHeight: 0.36,
    bodyColor: 0xb45309,
    accentColor: 0x78350f,
    baseMaxSpeed: 31,
    baseAccel: 14.5,
    offroadRetention: 0.78,
    turnRate: 2.05,
    mass: 1950,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.4,
      weightFront: 0.57,
      cgHeight: 0.74,
      tireGrip: 0.95,
      peakSlipDeg: 9.5,
      rearGripBias: 1.08,
      loadSensitivity: 0.14,
      rollStiffnessFront: 0.62,
      downforceClA: 0.0,
      aeroBalanceFront: 0.5,
      brakeG: 0.95,
      brakeBiasFront: 0.66,
      maxSteerDeg: 33,
      steerRackRate: 2.8,
      yawInertiaScale: 1.08,
      gears: [3.83, 2.22, 1.4, 1.0, 0.81],
      reverseRatio: 3.68,
      redlineRpm: 5200,
      idleRpm: 750,
      peakTorqueNm: 340,
      peakTorqueRpm: 2800,
      torqueFalloff: 0.3,
      launchRpm: 2200,
      upshiftRpm: 4900,
      shiftTime: 0.4,
      engineBrake: 0.3,
      rollGain: 0.1,
      pitchGain: 0.06,
      suspensionLag: 0.16,
    },
    maxHp: 115,
    engineeringNote:
      "Boxed C-channel ladder frame with independent front wishbones, rigid rear axle, and 0° to -90° drop tailgate.",
  },
  ranger_raptor: {
    id: "ranger_raptor",
    name: "Apex Desert Pickup",
    realWorldBasis: "2024 Ford Ranger Raptor",
    layoutBadge: "4WD LIVE-VALVE",
    chassisType: "ladder_frame",
    rearDoorType: "tailgate",
    enginePosition: "front",
    driveType: "4WD",
    wheelbase: 3.27,
    trackWidth: 1.82,
    wheelRadius: 0.44,
    wheelWidth: 0.31,
    rideHeight: 0.45,
    bodyColor: 0xea580c,
    accentColor: 0x1e293b,
    baseMaxSpeed: 40,
    baseAccel: 20.5,
    offroadRetention: 0.91,
    turnRate: 2.2,
    mass: 2420,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.42,
      weightFront: 0.57,
      cgHeight: 0.78,
      tireGrip: 1.0,
      peakSlipDeg: 9.0,
      rearGripBias: 1.07,
      loadSensitivity: 0.13,
      rollStiffnessFront: 0.6,
      downforceClA: 0.02,
      aeroBalanceFront: 0.5,
      brakeG: 1.0,
      brakeBiasFront: 0.64,
      maxSteerDeg: 33,
      steerRackRate: 3.0,
      yawInertiaScale: 1.05,
      gears: [4.7, 2.99, 2.15, 1.8, 1.52, 1.28, 1.0, 0.85, 0.69, 0.64],
      reverseRatio: 4.87,
      redlineRpm: 6000,
      idleRpm: 750,
      peakTorqueNm: 540,
      peakTorqueRpm: 3500,
      torqueFalloff: 0.28,
      launchRpm: 2800,
      upshiftRpm: 5700,
      shiftTime: 0.2,
      engineBrake: 0.26,
      rollGain: 0.09,
      pitchGain: 0.055,
      suspensionLag: 0.15,
    },
    maxHp: 145,
    engineeringNote:
      "Reinforced front shock towers, forged aluminum double A-arms, Watts-link coil rear, and hinged desert tailgate.",
  },
  bronco_raptor: {
    id: "bronco_raptor",
    name: "Ultra4 Trophy SUV",
    realWorldBasis: "Ford Bronco Raptor",
    layoutBadge: "4WD ULTRA4",
    chassisType: "ladder_frame",
    rearDoorType: "trunk",
    enginePosition: "front",
    driveType: "4WD",
    wheelbase: 2.95,
    trackWidth: 1.94,
    wheelRadius: 0.48,
    wheelWidth: 0.35,
    rideHeight: 0.5,
    bodyColor: 0x15803d,
    accentColor: 0x18181b,
    baseMaxSpeed: 37,
    baseAccel: 19.2,
    offroadRetention: 0.97,
    turnRate: 2.1,
    mass: 2580,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.45,
      weightFront: 0.55,
      cgHeight: 0.84,
      tireGrip: 0.98,
      peakSlipDeg: 10.0,
      rearGripBias: 1.08,
      loadSensitivity: 0.14,
      rollStiffnessFront: 0.62,
      downforceClA: 0.0,
      aeroBalanceFront: 0.5,
      brakeG: 0.98,
      brakeBiasFront: 0.65,
      maxSteerDeg: 34,
      steerRackRate: 2.9,
      yawInertiaScale: 1.05,
      gears: [4.7, 2.99, 2.15, 1.8, 1.52, 1.28, 1.0, 0.85, 0.69, 0.64],
      reverseRatio: 4.87,
      redlineRpm: 6000,
      idleRpm: 750,
      peakTorqueNm: 570,
      peakTorqueRpm: 3500,
      torqueFalloff: 0.28,
      launchRpm: 2800,
      upshiftRpm: 5700,
      shiftTime: 0.22,
      engineBrake: 0.27,
      rollGain: 0.095,
      pitchGain: 0.058,
      suspensionLag: 0.16,
    },
    maxHp: 165,
    engineeringNote:
      "Seven-crossmember Ultra4 ladder frame, widened track, rear swing-lift hatch (0° to 80°), and 37-inch mud rubber.",
  },
  wrx_rally: {
    id: "wrx_rally",
    name: "Stage Rally Boxer",
    realWorldBasis: "Subaru WRX ARA Rally Spec",
    layoutBadge: "AWD BOXER",
    chassisType: "unibody_cage",
    rearDoorType: "trunk",
    enginePosition: "front_boxer",
    driveType: "AWD",
    wheelbase: 2.68,
    trackWidth: 1.72,
    wheelRadius: 0.37,
    wheelWidth: 0.27,
    rideHeight: 0.34,
    bodyColor: 0x1d4ed8,
    accentColor: 0xfacc15,
    baseMaxSpeed: 42,
    baseAccel: 22.8,
    offroadRetention: 0.89,
    turnRate: 2.65,
    mass: 1380,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.5,
      weightFront: 0.6,
      cgHeight: 0.52,
      tireGrip: 1.1,
      peakSlipDeg: 8.0,
      rearGripBias: 1.05,
      loadSensitivity: 0.11,
      rollStiffnessFront: 0.56,
      downforceClA: 0.35,
      aeroBalanceFront: 0.42,
      brakeG: 1.15,
      brakeBiasFront: 0.62,
      maxSteerDeg: 32,
      steerRackRate: 3.6,
      yawInertiaScale: 0.95,
      gears: [3.454, 1.947, 1.296, 0.972, 0.78, 0.666],
      reverseRatio: 3.33,
      redlineRpm: 7000,
      idleRpm: 850,
      peakTorqueNm: 300,
      peakTorqueRpm: 4000,
      torqueFalloff: 0.22,
      launchRpm: 4500,
      upshiftRpm: 6800,
      shiftTime: 0.16,
      engineBrake: 0.3,
      rollGain: 0.055,
      pitchGain: 0.04,
      suspensionLag: 0.11,
    },
    maxHp: 120,
    engineeringNote:
      "Seam-welded unibody tied into a multi-point FIA roll cage, symmetrical AWD, and lightweight rally trunk lid.",
  },
  challenger_widebody: {
    id: "challenger_widebody",
    name: "Widebody V8 Interceptor",
    realWorldBasis: "Dodge Challenger Widebody",
    layoutBadge: "RWD MUSCLE",
    chassisType: "unibody_cradle",
    rearDoorType: "trunk",
    enginePosition: "front_v8",
    driveType: "RWD",
    wheelbase: 2.95,
    trackWidth: 1.84,
    wheelRadius: 0.38,
    wheelWidth: 0.32,
    rideHeight: 0.27,
    bodyColor: 0x991b1b,
    accentColor: 0x111827,
    baseMaxSpeed: 47,
    baseAccel: 21.5,
    offroadRetention: 0.68,
    turnRate: 1.9,
    mass: 2020,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "RWD",
      weightFront: 0.56,
      cgHeight: 0.5,
      tireGrip: 1.12,
      peakSlipDeg: 7.0,
      rearGripBias: 1.05,
      loadSensitivity: 0.11,
      rollStiffnessFront: 0.62,
      downforceClA: 0.25,
      aeroBalanceFront: 0.4,
      brakeG: 1.15,
      brakeBiasFront: 0.64,
      maxSteerDeg: 31,
      steerRackRate: 3.4,
      yawInertiaScale: 1.0,
      gears: [4.71, 3.14, 2.1, 1.67, 1.29, 1.0, 0.84, 0.67],
      reverseRatio: 3.3,
      redlineRpm: 6400,
      idleRpm: 700,
      peakTorqueNm: 880,
      peakTorqueRpm: 4200,
      torqueFalloff: 0.22,
      launchRpm: 3400,
      upshiftRpm: 6200,
      shiftTime: 0.15,
      engineBrake: 0.24,
      rollGain: 0.05,
      pitchGain: 0.045,
      suspensionLag: 0.12,
    },
    maxHp: 140,
    engineeringNote:
      "Supercharged V8 over isolated SLA front cradle and 5-link rear. Built for raw FM-170 highway top speed.",
  },
  dakar_coupe: {
    id: "dakar_coupe",
    name: "Safari Hydraulic Coupe",
    realWorldBasis: "Porsche 911 Dakar",
    layoutBadge: "REAR-ENG AWD",
    chassisType: "unibody_skid",
    rearDoorType: "trunk",
    enginePosition: "rear_boxer",
    driveType: "AWD",
    wheelbase: 2.48,
    trackWidth: 1.74,
    wheelRadius: 0.39,
    wheelWidth: 0.28,
    rideHeight: 0.37,
    bodyColor: 0xe2e8f0,
    accentColor: 0x1d4ed8,
    baseMaxSpeed: 45,
    baseAccel: 24.5,
    offroadRetention: 0.87,
    turnRate: 2.5,
    mass: 1610,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.32,
      weightFront: 0.39,
      cgHeight: 0.5,
      tireGrip: 1.1,
      peakSlipDeg: 8.5,
      rearGripBias: 1.04,
      loadSensitivity: 0.11,
      rollStiffnessFront: 0.55,
      downforceClA: 0.3,
      aeroBalanceFront: 0.4,
      brakeG: 1.2,
      brakeBiasFront: 0.6,
      maxSteerDeg: 32,
      steerRackRate: 3.8,
      yawInertiaScale: 0.95,
      gears: [4.89, 3.17, 2.15, 1.56, 1.18, 0.94, 0.76, 0.61],
      reverseRatio: 4.62,
      redlineRpm: 7500,
      idleRpm: 800,
      peakTorqueNm: 520,
      peakTorqueRpm: 3000,
      torqueFalloff: 0.2,
      launchRpm: 5000,
      upshiftRpm: 7300,
      shiftTime: 0.1,
      engineBrake: 0.28,
      rollGain: 0.05,
      pitchGain: 0.04,
      suspensionLag: 0.11,
    },
    maxHp: 125,
    engineeringNote:
      "Rear twin-turbo flat-six putting massive traction over the rear axle, paired with stainless skid plates.",
  },
  cargo_van: {
    id: "cargo_van",
    name: "Outback Cargo Van",
    realWorldBasis: "Ford Transit / Econoline Overland",
    layoutBadge: "AWD VAN RIG",
    chassisType: "ladder_frame",
    rearDoorType: "van_doors",
    enginePosition: "front",
    driveType: "AWD",
    wheelbase: 3.42,
    trackWidth: 1.88,
    wheelRadius: 0.41,
    wheelWidth: 0.28,
    rideHeight: 0.39,
    bodyColor: 0x475569,
    accentColor: 0xf59e0b,
    baseMaxSpeed: 36,
    baseAccel: 17.4,
    offroadRetention: 0.85,
    turnRate: 1.82,
    mass: 2740,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "AWD",
      frontTorqueSplit: 0.35,
      weightFront: 0.55,
      cgHeight: 0.98,
      tireGrip: 0.92,
      peakSlipDeg: 9.0,
      rearGripBias: 1.1,
      loadSensitivity: 0.15,
      rollStiffnessFront: 0.64,
      downforceClA: 0.0,
      aeroBalanceFront: 0.5,
      brakeG: 0.9,
      brakeBiasFront: 0.66,
      maxSteerDeg: 33,
      steerRackRate: 2.6,
      yawInertiaScale: 1.15,
      gears: [4.17, 2.34, 1.52, 1.14, 0.87, 0.69],
      reverseRatio: 3.4,
      redlineRpm: 5500,
      idleRpm: 700,
      peakTorqueNm: 480,
      peakTorqueRpm: 2500,
      torqueFalloff: 0.3,
      launchRpm: 2200,
      upshiftRpm: 5200,
      shiftTime: 0.38,
      engineBrake: 0.3,
      rollGain: 0.11,
      pitchGain: 0.065,
      suspensionLag: 0.17,
    },
    maxHp: 185,
    engineeringNote:
      "High-roof overland cargo rig with dual hinged rear barn doors (0° to 110°) and brutal ramming mass.",
  },
  desert_buggy: {
    id: "desert_buggy",
    name: "Dune Sand Buggy",
    realWorldBasis: "Baja Class-1 Sand Rail",
    layoutBadge: "RWD SAND RAIL",
    chassisType: "tube_cage",
    rearDoorType: "trunk",
    enginePosition: "rear_boxer",
    driveType: "RWD",
    wheelbase: 2.55,
    trackWidth: 1.92,
    wheelRadius: 0.43,
    wheelWidth: 0.3,
    rideHeight: 0.46,
    bodyColor: 0xca8a04,
    accentColor: 0x0f172a,
    baseMaxSpeed: 46,
    baseAccel: 26.2,
    offroadRetention: 0.99,
    turnRate: 2.75,
    mass: 1090,
    // Driving model (drivingModel.js) — see docs/DRIVING-MODEL.md
    drive: {
      layout: "RWD",
      weightFront: 0.4,
      cgHeight: 0.55,
      tireGrip: 1.05,
      peakSlipDeg: 9.5,
      rearGripBias: 1.02,
      loadSensitivity: 0.12,
      rollStiffnessFront: 0.5,
      downforceClA: 0.4,
      aeroBalanceFront: 0.45,
      brakeG: 1.1,
      brakeBiasFront: 0.58,
      maxSteerDeg: 34,
      steerRackRate: 3.8,
      yawInertiaScale: 0.9,
      gears: [2.92, 2.05, 1.56, 1.2, 0.96],
      reverseRatio: 3.1,
      redlineRpm: 7000,
      idleRpm: 900,
      peakTorqueNm: 340,
      peakTorqueRpm: 5000,
      torqueFalloff: 0.25,
      launchRpm: 4200,
      upshiftRpm: 6800,
      shiftTime: 0.14,
      engineBrake: 0.3,
      rollGain: 0.065,
      pitchGain: 0.045,
      suspensionLag: 0.1,
    },
    maxHp: 105,
    engineeringNote:
      "Featherweight chromoly spaceframe with rear-engine hatch, long-travel arms, and effortless dune flotation.",
  },
};

// Shared low-cost materials tagged userData.shared = true so GPU disposal skips them
const MAT_STEEL = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.72 });
const MAT_DARK_IRON = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.74, metalness: 0.52 });
const MAT_RUBBER = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.92, metalness: 0.08 });
const MAT_GLASS = new THREE.MeshPhysicalMaterial({
  color: 0x0b1220,
  roughness: 0.1,
  metalness: 0.12,
  clearcoat: 0.9,
  clearcoatRoughness: 0.08,
  transparent: true,
  opacity: 0.82,
});
const MAT_AMBER = new THREE.MeshStandardMaterial({
  color: 0xf59e0b,
  roughness: 0.35,
  metalness: 0.5,
  emissive: 0x78350f,
  emissiveIntensity: 0.35,
});
const MAT_HEADLIGHT = new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfef08a, emissiveIntensity: 1.0 });
const MAT_TAILLIGHT = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8 });
const MAT_TAP_COLLIDER = new THREE.MeshBasicMaterial({
  color: 0x00ff88,
  transparent: true,
  opacity: 0,
  depthWrite: false,
});
const MAT_GLOW_CONE = new THREE.MeshBasicMaterial({
  color: 0xfff5c0,
  transparent: true,
  opacity: 0.18,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});

[
  MAT_STEEL,
  MAT_DARK_IRON,
  MAT_RUBBER,
  MAT_GLASS,
  MAT_AMBER,
  MAT_HEADLIGHT,
  MAT_TAILLIGHT,
  MAT_TAP_COLLIDER,
  MAT_GLOW_CONE,
].forEach((m) => {
  m.userData.shared = true;
});

function addTapCollider(parent, w, h, d, x, y, z, tapTarget) {
  // Invisible tap collider 20% larger than the visual part so thumbs don't miss
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w * 1.2, h * 1.2, d * 1.2), MAT_TAP_COLLIDER);
  mesh.position.set(x, y, z);
  mesh.userData.tapTarget = tapTarget;
  parent.add(mesh);
  return mesh;
}

function createWheelMesh(radius, width, tier) {
  const grp = new THREE.Group();
  const scaleR = radius * (1 + Math.max(0, tier - 1) * 0.065);
  const scaleW = width * (1 + Math.max(0, tier - 1) * 0.08);

  const tireGeo = new THREE.CylinderGeometry(scaleR, scaleR, scaleW, 12);
  tireGeo.rotateZ(Math.PI / 2);
  grp.add(new THREE.Mesh(tireGeo, MAT_RUBBER));

  const rimColor = tier <= 1 ? 0x94a3b8 : tier === 2 ? 0xa855f7 : 0xf59e0b;
  const rimMat = new THREE.MeshStandardMaterial({ color: rimColor, roughness: 0.4, metalness: 0.72 });
  const rimGeo = new THREE.CylinderGeometry(scaleR * 0.56, scaleR * 0.56, scaleW + 0.015, 8);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.userData.isRim = true;
  rimMesh.userData.defaultRimColor = rimColor;
  grp.add(rimMesh);

  if (tier >= 2) {
    const ringGeo = new THREE.TorusGeometry(scaleR * 0.57, 0.024, 6, 12);
    ringGeo.rotateY(Math.PI / 2);
    const ringL = new THREE.Mesh(ringGeo, MAT_AMBER);
    ringL.position.x = scaleW * 0.5;
    const ringR = ringL.clone();
    ringR.position.x = -scaleW * 0.5;
    grp.add(ringL, ringR);
  }
  if (tier >= 3) {
    const lugGeo = new THREE.BoxGeometry(scaleW * 0.88, 0.045, 0.09);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const lug = new THREE.Mesh(lugGeo, MAT_RUBBER);
      lug.position.set(0, Math.sin(a) * scaleR, Math.cos(a) * scaleR);
      lug.rotation.x = -a;
      grp.add(lug);
    }
  }
  grp.userData.effectiveRadius = scaleR;
  return grp;
}

function createBatteryMesh(tier = 1) {
  const g = new THREE.Group();
  const col = tier === 3 ? 0xf59e0b : tier === 2 ? 0xa855f7 : 0xb91c1c;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.22), new THREE.MeshStandardMaterial({ color: col, roughness: 0.45 }));
  const capL = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6), MAT_TAILLIGHT);
  capL.position.set(-0.07, 0.13, 0);
  const capR = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6), MAT_STEEL);
  capR.position.set(0.07, 0.13, 0);
  g.add(box, capL, capR);
  return g;
}

function createEngineMesh(spec, tier = 1) {
  const g = new THREE.Group();
  const isBoxer = spec.enginePosition === "front_boxer" || spec.enginePosition === "rear_boxer";
  const blockGeo = isBoxer ? new THREE.BoxGeometry(0.76, 0.28, 0.56) : new THREE.BoxGeometry(0.48, 0.4, 0.66);
  g.add(new THREE.Mesh(blockGeo, MAT_STEEL));
  if (tier >= 2) {
    const col = tier === 3 ? 0xf59e0b : 0xa855f7;
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, tier === 3 ? 0.24 : 0.14, 0.46),
      new THREE.MeshStandardMaterial({ color: col, metalness: 0.8, roughness: 0.28 })
    );
    top.position.y = 0.26;
    g.add(top);
  }
  // Low-poly spinning radiator cooling fan visible when hood is opened
  const fanPivot = new THREE.Group();
  fanPivot.position.set(0, 0.06, isBoxer ? 0.34 : 0.39);
  const bladeGeo = new THREE.BoxGeometry(0.06, 0.26, 0.02);
  const blade1 = new THREE.Mesh(bladeGeo, MAT_AMBER);
  const blade2 = new THREE.Mesh(bladeGeo, MAT_AMBER);
  blade2.rotation.z = Math.PI * 0.5;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 6).rotateX(Math.PI / 2), MAT_DARK_IRON);
  fanPivot.add(blade1, blade2, hub);
  g.add(fanPivot);
  g.userData.fanPivot = fanPivot;
  return g;
}

function createFuelTankMesh(tier = 1) {
  const g = new THREE.Group();
  const col = tier === 3 ? 0xf59e0b : tier === 2 ? 0x10b981 : 0x16a34a;
  const tank = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.22, 0.42),
    new THREE.MeshStandardMaterial({ color: col, roughness: 0.48, metalness: 0.35 })
  );
  g.add(tank);
  return g;
}

function createHeadlightPodMesh(tier = 1, sharedMat) {
  const g = new THREE.Group();
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.15, 0.12), MAT_DARK_IRON);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.11, 0.04), sharedMat);
  lens.position.z = 0.055;
  g.add(housing, lens);
  if (tier >= 3) {
    const ring = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.17, 0.04), MAT_AMBER);
    ring.position.z = 0.02;
    g.add(ring);
  }
  return g;
}

function createDoorArmorMesh(tier = 2) {
  const col = tier >= 3 ? 0xf59e0b : 0x475569;
  return new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.36, 0.86),
    new THREE.MeshStandardMaterial({ color: col, roughness: 0.42, metalness: 0.78 })
  );
}

function createRoofRackMesh(width, tier = 2) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: tier >= 3 ? 0xf59e0b : 0x334155, roughness: 0.45, metalness: 0.75 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(Math.min(1.3, width - 0.28), 0.07, 1.2), mat);
  const barL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 1.2), mat);
  barL.position.set(-(Math.min(1.3, width - 0.28) * 0.45), 0.07, 0);
  const barR = barL.clone();
  barR.position.x = -barL.position.x;
  g.add(frame, barL, barR);
  return g;
}

function createBullBarMesh(trackWidth, tier = 1) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: tier >= 3 ? 0xf59e0b : tier === 2 ? 0xa855f7 : 0x475569,
    roughness: 0.42,
    metalness: 0.78,
  });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(trackWidth - 0.12, 0.18, 0.16), mat);
  g.add(bar);
  if (tier >= 2) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 6, 10, Math.PI), mat);
    hoop.position.set(0, 0.08, 0.04);
    hoop.rotation.x = 0.4;
    g.add(hoop);
  }
  return g;
}

// Distance (m) at which GLB vehicles swap to LOD1 (hysteresis on the way back).
const LOD_ENTER_DIST = 42;
const LOD_EXIT_DIST = 36;

export function createVehicleMesh(type, options = {}) {
  const spec = VEHICLE_SPECS[type] || VEHICLE_SPECS.starter_truck;
  const stripped = Boolean(options.stripped);
  const bodyColor = options.bodyColor || spec.bodyColor;

  const root = new THREE.Group();
  root.name = `VehicleRoot_${spec.id}`;
  const chassisGroup = new THREE.Group();
  chassisGroup.name = "Body";
  root.add(chassisGroup);

  const halfWB = spec.wheelbase * 0.5;
  const halfTrack = spec.trackWidth * 0.5;
  const bodyW = spec.trackWidth - 0.16;
  const totalLen = spec.wheelbase + 1.25;

  // GLB art (models/<type>.glb via modelLoader.js) when preloaded; procedural rig otherwise.
  // options.procedural forces the old rig (debug / budget fallback).
  const tpl = options.procedural ? null : getVehicleTemplate(spec.id);
  const RH = spec.rideHeight;
  const tplPivotPos = (name) => {
    const p = tpl && tpl.pivots[name];
    return p ? [p.pos.x, p.pos.y - RH, p.pos.z] : null;
  };
  const tplSocketPos = (name) => {
    const so = tpl && tpl.sockets[name];
    return so ? [so.pos.x, so.pos.y - RH, so.pos.z] : null;
  };

  // Shared 512x512 atlas + strictly 3 core materials (bodyMat, glassMat, lightMat)
  // GLB path: one shared 1024 atlas, paint tinted in-shader (bodyMat.color is still the livery tint).
  const bodyMat = tpl
    ? createPaintMaterial(bodyColor, spec.accentColor)
    : new THREE.MeshStandardMaterial({
        map: createVehicleAtlasTexture(bodyColor, spec.accentColor),
        roughness: 0.38,
        metalness: 0.34,
      });
  const glassMat = MAT_GLASS;
  const hlLeftMat = MAT_HEADLIGHT.clone();
  const hlRightMat = MAT_HEADLIGHT.clone();
  const vehTaillightMat = MAT_TAILLIGHT.clone();

  // Lightweight contact shadow
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.trackWidth + 0.7, spec.wheelbase + 1.55).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x050507, transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadowPlane.position.y = 0.03;
  root.add(shadowPlane);

  // Structural chassis rails
  const frameGroup = new THREE.Group();
  chassisGroup.add(frameGroup);
  const railGeo = new THREE.BoxGeometry(0.14, 0.12, spec.wheelbase + 0.9);
  const railL = new THREE.Mesh(railGeo, MAT_DARK_IRON);
  railL.position.set(-0.42, 0.02, 0);
  const railR = railL.clone();
  railR.position.x = 0.42;
  frameGroup.add(railL, railR);

  // Bodywork shell per platform (stays vehicle-specific; parts below are universal!)
  const bodyGroup = new THREE.Group();
  chassisGroup.add(bodyGroup);
  let hoodY = 0.68;
  let hoodHingeZ = 0.72;
  let hoodLen = 1.18;
  let doorY = 0.56;
  let doorHingeZ = 0.68;
  let doorLen = 0.94;
  let doorH = 0.54;
  let roofY = 1.24;
  let rearHingeZ = -halfWB - 0.58;
  let rearHingeY = 0.46;

  const createChamferedCab = (w, h, len, mat, slantFront = 0.24, slantRear = 0.12) => {
    const hw = w * 0.5;
    const hl = len * 0.5;
    const s = new THREE.Shape();
    s.moveTo(-hl, 0);
    s.lineTo(hl, 0);
    s.lineTo(hl - slantFront, h);
    s.lineTo(-hl + slantRear, h);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: Math.max(0.2, w - 0.08),
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.035,
      bevelSegments: 1,
    });
    // Orient profile along Z (length) and extrude along X (width), centered
    g.rotateY(-Math.PI / 2);
    g.translate(hw - 0.04, -h * 0.5, 0);
    return new THREE.Mesh(g, mat);
  };

  if (type === "starter_truck" || type === "ranger_raptor") {
    const cab = createChamferedCab(bodyW - 0.12, 0.56, 1.32, bodyMat, 0.28, 0.08);
    cab.position.set(0, 0.92, 0.06);
    const glass = createChamferedCab(bodyW - 0.08, 0.36, 1.16, glassMat, 0.24, 0.07);
    glass.position.set(0, 0.95, 0.08);
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.16, 1.6), MAT_DARK_IRON);
    bedFloor.position.set(0, 0.36, -halfWB + 0.12);
    const bedL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 1.6), bodyMat);
    bedL.position.set(-bodyW * 0.5 + 0.07, 0.55, -halfWB + 0.12);
    const bedR = bedL.clone();
    bedR.position.x = bodyW * 0.5 - 0.07;
    bodyGroup.add(cab, glass, bedFloor, bedL, bedR);
    hoodY = 0.66;
    hoodHingeZ = 0.74;
    hoodLen = 1.24;
    doorY = 0.56;
    doorHingeZ = 0.68;
    roofY = 1.22;
    rearHingeZ = -halfWB - 0.66;
    rearHingeY = 0.39;
    if (type === "ranger_raptor") {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.09, 0.12), MAT_AMBER);
      bar.position.set(0, 1.25, 0.52);
      bodyGroup.add(bar);
    }
  } else if (type === "bronco_raptor") {
    const cabin = createChamferedCab(bodyW - 0.14, 0.62, 2.25, bodyMat, 0.24, 0.1);
    cabin.position.set(0, 0.96, -0.5);
    const glass = createChamferedCab(bodyW - 0.1, 0.4, 2.0, glassMat, 0.22, 0.08);
    glass.position.set(0, 0.98, -0.5);
    bodyGroup.add(cabin, glass);
    hoodY = 0.68;
    hoodHingeZ = 0.66;
    hoodLen = 1.26;
    roofY = 1.3;
    rearHingeZ = -halfWB - 0.56;
    rearHingeY = 1.22;
  } else if (type === "cargo_van") {
    const vanBox = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 1.18, totalLen - 0.72), bodyMat);
    vanBox.position.set(0, 0.88, -0.34);
    const windshield = createChamferedCab(bodyW - 0.1, 0.46, 0.96, glassMat, 0.32, 0.06);
    windshield.position.set(0, 1.12, 0.92);
    bodyGroup.add(vanBox, windshield);
    hoodY = 0.86;
    hoodHingeZ = 1.38;
    hoodLen = 0.84;
    doorY = 0.72;
    doorHingeZ = 1.26;
    doorH = 0.78;
    roofY = 1.5;
    rearHingeZ = -totalLen * 0.5 + 0.04;
    rearHingeY = 0.88;
  } else if (type === "desert_buggy") {
    const floor = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.25, 0.14, totalLen - 0.25), bodyMat);
    floor.position.set(0, 0.28, 0);
    const cageL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 1.5), MAT_DARK_IRON);
    cageL.position.set(-bodyW * 0.36, 0.74, -0.08);
    const cageR = cageL.clone();
    cageR.position.x = -cageL.position.x;
    const roofPlate = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.32, 0.06, 1.2), bodyMat);
    roofPlate.position.set(0, 1.08, -0.1);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.42, 0.22, 0.95), bodyMat);
    nose.position.set(0, 0.42, halfWB - 0.15);
    bodyGroup.add(floor, cageL, cageR, roofPlate, nose);
    hoodY = 0.54;
    hoodHingeZ = 0.62;
    hoodLen = 0.9;
    doorY = 0.48;
    doorHingeZ = 0.55;
    doorH = 0.38;
    roofY = 1.12;
    rearHingeZ = -halfWB + 0.06;
    rearHingeY = 0.66;
  } else {
    // Sedans / Coupes (wrx_rally, challenger_widebody, dakar_coupe)
    const lower = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.4, totalLen), bodyMat);
    lower.position.set(0, 0.4, 0);
    const slantR = type === "dakar_coupe" ? 0.56 : 0.32;
    const greenHouse = createChamferedCab(bodyW - 0.2, 0.44, 1.72, glassMat, 0.34, slantR);
    greenHouse.position.set(0, 0.82, -0.14);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.24, 0.08, type === "dakar_coupe" ? 0.96 : 1.14), bodyMat);
    roof.position.set(0, 1.05, type === "dakar_coupe" ? -0.1 : -0.16);
    bodyGroup.add(lower, greenHouse, roof);
    if (type === "wrx_rally") {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.06, 0.32), MAT_DARK_IRON);
      wing.position.set(0, 0.94, -halfWB - 0.36);
      bodyGroup.add(wing);
    }
    hoodY = 0.6;
    hoodHingeZ = 0.52;
    hoodLen = 1.18;
    doorY = 0.48;
    doorHingeZ = 0.52;
    doorH = 0.46;
    roofY = 1.1;
    rearHingeZ = -halfWB - 0.05;
    rearHingeY = 0.62;
  }

  // Lower fender sill apron so body reads chunky at mobile scale
  const sillL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, totalLen - 0.35), MAT_DARK_IRON);
  sillL.position.set(-bodyW * 0.48, 0.24, 0);
  const sillR = sillL.clone();
  sillR.position.x = bodyW * 0.48;
  bodyGroup.add(sillL, sillR);

  // Sculpted low-poly wheel-well arch flares (gives chunky signature silhouette)
  if (type !== "desert_buggy") {
    const flareLen = Math.min(0.92, spec.wheelRadius * 2.15);
    const flareGeo = new THREE.BoxGeometry(0.18, 0.14, flareLen);
    [
      [-bodyW * 0.52, halfWB],
      [bodyW * 0.52, halfWB],
      [-bodyW * 0.52, -halfWB],
      [bodyW * 0.52, -halfWB],
    ].forEach(([fx, fz]) => {
      const flare = new THREE.Mesh(flareGeo, MAT_DARK_IRON);
      flare.position.set(fx, 0.36 + (type === "cargo_van" ? 0.06 : 0), fz);
      bodyGroup.add(flare);
    });
  }

  // Suspension strut group (disposes old geometries/materials on tier swap)
  const suspensionGroup = new THREE.Group();
  chassisGroup.add(suspensionGroup);
  const buildSuspensionCorners = (suspTier = 0) => {
    while (suspensionGroup.children.length > 0) {
      const old = suspensionGroup.children[0];
      suspensionGroup.remove(old);
      if (old.geometry) old.geometry.dispose();
      if (old.material && !(old.material.userData && old.material.userData.shared)) {
        old.material.dispose();
      }
    }
    const col = suspTier === 0 ? 0x64748b : suspTier === 1 ? 0x38bdf8 : suspTier === 2 ? 0xa855f7 : 0xf59e0b;
    const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.38, metalness: 0.7 });
    const shockGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.4, 6);
    [
      [-halfTrack + 0.16, halfWB],
      [halfTrack - 0.16, halfWB],
      [-halfTrack + 0.16, -halfWB],
      [halfTrack - 0.16, -halfWB],
    ].forEach(([cx, cz]) => {
      const shock = new THREE.Mesh(shockGeo, mat);
      shock.position.set(cx, 0.14, cz);
      suspensionGroup.add(shock);
    });
  };
  buildSuspensionCorners(0);

  // ------------------------------------------------------------------
  // PIVOTS placed on the HINGE EDGE (smooth 0.4s animation!)
  // Hood: 0 to 70° | Doors: 0 to 65° | Trunk: 0 to 80° | Tailgate: 0 to -90° | Van doors: 0 to 110°
  // ------------------------------------------------------------------
  const pivots = {};
  const makePivot = (name, x, y, z, axis, openAngle) => {
    const g = new THREE.Group();
    g.name = name;
    const tp = tplPivotPos(name);
    if (tp) [x, y, z] = tp;
    g.position.set(x, y, z);
    chassisGroup.add(g);
    const entry = { node: g, axis, openAngle, open: false, progress: 0 };
    pivots[name] = entry;
    return entry;
  };

  // Instantiate template parts (shared geometry) as meshes under `parent`.
  const tplMat = (part) => {
    if (part.material) return part.material;
    if (part.key === "glass") return glassMat;
    if (part.key === "tail") return vehTaillightMat;
    return bodyMat;
  };
  const mountParts = (parent, parts, name) => {
    const meshes = [];
    parts.forEach((part, i) => {
      const m = new THREE.Mesh(part.geometry, tplMat(part));
      m.name = parts.length > 1 ? `${name}_${i}` : name;
      parent.add(m);
      meshes.push(m);
    });
    return meshes;
  };
  const tplPivotBox = (name) => (tpl && tpl.pivots[name] && tpl.pivots[name].box) || null;
  const glbHiMeshes = [];

  // Hood_Pivot (rear edge of hood)
  const hoodPivot = makePivot("Hood_Pivot", 0, hoodY, hoodHingeZ, "x", -THREE.MathUtils.degToRad(70));
  const hoodBox = tplPivotBox("Hood_Pivot");
  let hoodTopY = 0.086;
  let hoodCenterZ = hoodLen * 0.5;
  if (hoodBox) {
    glbHiMeshes.push(...mountParts(hoodPivot.node, tpl.pivots.Hood_Pivot.parts, "Hood"));
    hoodLen = hoodBox.max.z - hoodBox.min.z;
    hoodTopY = hoodBox.max.y + 0.006;
    hoodCenterZ = (hoodBox.max.z + hoodBox.min.z) * 0.5;
    const hc = new THREE.Vector3();
    hoodBox.getCenter(hc);
    const hs = new THREE.Vector3();
    hoodBox.getSize(hs);
    addTapCollider(hoodPivot.node, hs.x, Math.max(0.24, hs.y), hs.z, hc.x, hc.y, hc.z, { kind: "pivot", key: "Hood_Pivot" });
  } else {
    const hoodMesh = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.12, 0.12, hoodLen), bodyMat);
    hoodMesh.position.set(0, 0.02, hoodLen * 0.5);
    hoodPivot.node.add(hoodMesh);
    addTapCollider(hoodPivot.node, bodyW - 0.1, 0.24, hoodLen, 0, 0.05, hoodLen * 0.5, { kind: "pivot", key: "Hood_Pivot" });
  }

  // Toggleable racing decal overlays (hidden when "none")
  const decalStripeMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const decalHazardMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const decalNumberMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const hoodStripeL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, hoodLen * 0.94), decalStripeMat);
  hoodStripeL.position.set(-0.14, hoodTopY, hoodCenterZ);
  const hoodStripeR = hoodStripeL.clone();
  hoodStripeR.position.x = 0.14;
  hoodPivot.node.add(hoodStripeL, hoodStripeR);

  const hazardBand = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.16, 0.016, 0.22), decalHazardMat);
  hazardBand.position.set(0, hoodTopY + 0.001, hoodBox ? hoodBox.min.z + hoodLen * 0.72 : hoodLen * 0.72);
  hoodPivot.node.add(hazardBand);

  // DoorL_Pivot / DoorR_Pivot (front A-pillar hinge edge)
  const doorLPivot = makePivot("DoorL_Pivot", -bodyW * 0.5, doorY, doorHingeZ, "y", -THREE.MathUtils.degToRad(65));
  const doorBoxL = tplPivotBox("DoorL_Pivot");
  if (doorBoxL) {
    glbHiMeshes.push(...mountParts(doorLPivot.node, tpl.pivots.DoorL_Pivot.parts, "DoorL"));
    doorLen = doorBoxL.max.z - doorBoxL.min.z;
    doorH = doorBoxL.max.y - doorBoxL.min.y;
  } else {
    const doorLMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, doorH, doorLen), bodyMat);
    doorLMesh.position.set(0.02, 0.04, -doorLen * 0.5);
    doorLPivot.node.add(doorLMesh);
  }
  const doorDecalL = new THREE.Mesh(new THREE.BoxGeometry(0.016, doorH * 0.58, doorLen * 0.44), decalNumberMat);
  doorDecalL.position.set(doorBoxL ? doorBoxL.min.x - 0.006 : -0.042, 0.04, -doorLen * 0.5);
  doorLPivot.node.add(doorDecalL);
  addTapCollider(doorLPivot.node, 0.24, doorH, doorLen, 0, 0.04, -doorLen * 0.5, { kind: "pivot", key: "DoorL_Pivot" });

  const doorRPivot = makePivot("DoorR_Pivot", bodyW * 0.5, doorY, doorHingeZ, "y", THREE.MathUtils.degToRad(65));
  const doorBoxR = tplPivotBox("DoorR_Pivot");
  if (doorBoxR) {
    glbHiMeshes.push(...mountParts(doorRPivot.node, tpl.pivots.DoorR_Pivot.parts, "DoorR"));
  } else {
    const doorRMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, doorH, doorLen), bodyMat);
    doorRMesh.position.set(-0.02, 0.04, -doorLen * 0.5);
    doorRPivot.node.add(doorRMesh);
  }
  const doorDecalR = new THREE.Mesh(new THREE.BoxGeometry(0.016, doorH * 0.58, doorLen * 0.44), decalNumberMat);
  doorDecalR.position.set(doorBoxR ? doorBoxR.max.x + 0.006 : 0.042, 0.04, -doorLen * 0.5);
  doorRPivot.node.add(doorDecalR);
  addTapCollider(doorRPivot.node, 0.24, doorH, doorLen, 0, 0.04, -doorLen * 0.5, { kind: "pivot", key: "DoorR_Pivot" });

  const setDecal = (decalId = "none") => {
    const showStripe = decalId === "rally_stripe";
    const showHazard = decalId === "hazard_band";
    const showDoor = decalId === "door_badge";
    hoodStripeL.visible = showStripe;
    hoodStripeR.visible = showStripe;
    hazardBand.visible = showHazard;
    doorDecalL.visible = showDoor;
    doorDecalR.visible = showDoor;
  };
  setDecal("none");

  // Trunk_Pivot (tailgate 0 to -90°, trunk 0 to 80°, van dual rear doors 0 to 110°)
  const trunkOpenAngle =
    spec.rearDoorType === "tailgate"
      ? -THREE.MathUtils.degToRad(90)
      : spec.rearDoorType === "van_doors"
        ? THREE.MathUtils.degToRad(110)
        : THREE.MathUtils.degToRad(80);
  const trunkPivot = makePivot("Trunk_Pivot", 0, rearHingeY, rearHingeZ, "x", trunkOpenAngle);
  let vanDoorLPivot = null;
  let vanDoorRPivot = null;
  const trunkBox = tplPivotBox("Trunk_Pivot");
  if (tpl && spec.rearDoorType === "van_doors" && tpl.pivots.VanDoorL_Pivot && tpl.pivots.VanDoorR_Pivot) {
    vanDoorLPivot = makePivot("VanDoorL_Pivot", 0, 0, 0, "y", -THREE.MathUtils.degToRad(110));
    vanDoorRPivot = makePivot("VanDoorR_Pivot", 0, 0, 0, "y", THREE.MathUtils.degToRad(110));
    [vanDoorLPivot, vanDoorRPivot].forEach((vp) => {
      const tp = tpl.pivots[vp.node.name];
      glbHiMeshes.push(...mountParts(vp.node, tp.parts, vp.node.name.replace("_Pivot", "")));
      const c = new THREE.Vector3();
      const sz = new THREE.Vector3();
      tp.box.getCenter(c);
      tp.box.getSize(sz);
      addTapCollider(vp.node, sz.x, sz.y, Math.max(0.26, sz.z), c.x, c.y, c.z, { kind: "pivot", key: "Trunk_Pivot" });
    });
  } else if (trunkBox) {
    glbHiMeshes.push(...mountParts(trunkPivot.node, tpl.pivots.Trunk_Pivot.parts, "Trunk"));
    const c = new THREE.Vector3();
    const sz = new THREE.Vector3();
    trunkBox.getCenter(c);
    trunkBox.getSize(sz);
    addTapCollider(trunkPivot.node, sz.x, Math.max(0.26, sz.y), Math.max(0.26, sz.z), c.x, c.y, c.z, { kind: "pivot", key: "Trunk_Pivot" });
  } else if (spec.rearDoorType === "tailgate") {
    const tg = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.36, 0.12), bodyMat);
    tg.position.set(0, 0.18, 0);
    trunkPivot.node.add(tg);
    addTapCollider(trunkPivot.node, bodyW, 0.42, 0.26, 0, 0.18, 0, { kind: "pivot", key: "Trunk_Pivot" });
  } else if (spec.rearDoorType === "van_doors") {
    const halfW = bodyW * 0.5;
    vanDoorLPivot = makePivot("VanDoorL_Pivot", -halfW, rearHingeY, rearHingeZ, "y", -THREE.MathUtils.degToRad(110));
    const leftDoor = new THREE.Mesh(new THREE.BoxGeometry(halfW - 0.02, 1.08, 0.12), bodyMat);
    leftDoor.position.set(halfW * 0.5, 0, -0.02);
    vanDoorLPivot.node.add(leftDoor);
    addTapCollider(vanDoorLPivot.node, halfW, 1.12, 0.26, halfW * 0.5, 0, -0.02, { kind: "pivot", key: "Trunk_Pivot" });

    vanDoorRPivot = makePivot("VanDoorR_Pivot", halfW, rearHingeY, rearHingeZ, "y", THREE.MathUtils.degToRad(110));
    const rightDoor = new THREE.Mesh(new THREE.BoxGeometry(halfW - 0.02, 1.08, 0.12), bodyMat);
    rightDoor.position.set(-halfW * 0.5, 0, -0.02);
    vanDoorRPivot.node.add(rightDoor);
    addTapCollider(vanDoorRPivot.node, halfW, 1.12, 0.26, -halfW * 0.5, 0, -0.02, { kind: "pivot", key: "Trunk_Pivot" });
  } else {
    const lid = new THREE.Mesh(new THREE.BoxGeometry(bodyW - 0.14, 0.12, 0.62), bodyMat);
    lid.position.set(0, 0.02, -0.3);
    trunkPivot.node.add(lid);
    addTapCollider(trunkPivot.node, bodyW - 0.12, 0.26, 0.68, 0, 0.04, -0.3, { kind: "pivot", key: "Trunk_Pivot" });
  }

  // ------------------------------------------------------------------
  // UNIVERSAL SOCKETS (matching strictly by part.socketType === socket.socketType!)
  // ------------------------------------------------------------------
  const sockets = {};
  const registerSocket = (id, socketType, parent, x, y, z, tapSize, requiresOpen = null) => {
    const node = new THREE.Group();
    node.name = id;
    if (tpl && parent === chassisGroup) {
      const tp = tplSocketPos(id);
      if (tp) [x, y, z] = tp;
    } else if (tpl && parent && parent.name && tpl.pivots[parent.name] && tpl.pivots[parent.name].sockets[id]) {
      const lp = tpl.pivots[parent.name].sockets[id].pos;
      [x, y, z] = [lp.x, lp.y, lp.z];
    }
    node.position.set(x, y, z);
    parent.add(node);
    const tapCollider = addTapCollider(node, tapSize[0], tapSize[1], tapSize[2], 0, 0, 0, {
      kind: "socket",
      key: id,
    });
    const entry = {
      id,
      socketType,
      node,
      requiresOpen,
      occupiedBy: null,
      mesh: null,
      tapCollider,
    };
    sockets[id] = entry;
    return entry;
  };

  // Wheels (mounted on root so wheels spin/steer cleanly independently of chassis tilt)
  const wheelPivots = [];
  const wheelMeshes = [];
  const jackStands = new THREE.Group();
  root.add(jackStands);

  const wheelDefs = [
    { id: "Socket_Wheel_FL", x: -halfTrack, z: halfWB, front: true },
    { id: "Socket_Wheel_FR", x: halfTrack, z: halfWB, front: true },
    { id: "Socket_Wheel_RL", x: -halfTrack, z: -halfWB, front: false },
    { id: "Socket_Wheel_RR", x: halfTrack, z: -halfWB, front: false },
  ];

  wheelDefs.forEach((wd, idx) => {
    const pivot = new THREE.Group();
    pivot.position.set(wd.x, spec.wheelRadius, wd.z);
    root.add(pivot);
    wheelPivots.push(pivot);

    const sock = registerSocket(wd.id, "U-01_Wheel", pivot, 0, 0, 0, [spec.wheelWidth + 0.2, spec.wheelRadius * 2, spec.wheelRadius * 2], null);
    sock.isWheel = true;
    sock.wheelIdx = idx;
    wheelMeshes.push(null);

    if (stripped && (idx === 1 || idx === 2)) {
      const stand = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.46, 4), MAT_AMBER);
      stand.position.set(wd.x * 0.72, 0.23, wd.z);
      jackStands.add(stand);
    }
  });
  jackStands.visible = stripped;

  // Engine Bay, Battery, Fuel Tank & Headlights
  const engineZ = spec.enginePosition === "rear_boxer" ? -halfWB + 0.25 : halfWB - 0.18;
  const batteryZ = spec.enginePosition === "rear_boxer" ? halfWB - 0.18 : halfWB - 0.12;
  registerSocket("Socket_Battery", "U-02_Battery", chassisGroup, -0.44, 0.42, batteryZ, [0.42, 0.34, 0.36], "Hood_Pivot");
  registerSocket("Socket_Engine", "U-03_Engine", chassisGroup, 0, 0.34, engineZ, [0.85, 0.56, 0.75], spec.enginePosition === "rear_boxer" ? "Trunk_Pivot" : "Hood_Pivot");
  registerSocket("Socket_FuelTank", "U-05_FuelTank", chassisGroup, 0, 0.28, -halfWB + 0.25, [0.74, 0.36, 0.52], "Trunk_Pivot");

  registerSocket("Socket_Headlight_L", "U-04_Headlight", chassisGroup, -bodyW * 0.34, 0.46, totalLen * 0.5 - 0.04, [0.42, 0.26, 0.24], null);
  registerSocket("Socket_Headlight_R", "U-04_Headlight", chassisGroup, bodyW * 0.34, 0.46, totalLen * 0.5 - 0.04, [0.42, 0.26, 0.24], null);

  // Universal Overlays (Armor Door Panels, Roof Rack, Bull Bar)
  registerSocket("Socket_Armor_Door_L", "U-06_ArmorPanel", doorLPivot.node, -0.05, 0.02, -doorLen * 0.5, [0.22, 0.44, 0.92], null);
  registerSocket("Socket_Armor_Door_R", "U-06_ArmorPanel", doorRPivot.node, 0.05, 0.02, -doorLen * 0.5, [0.22, 0.44, 0.92], null);
  registerSocket("Socket_RoofRack", "U-07_RoofRack", chassisGroup, 0, roofY + 0.06, -0.1, [1.3, 0.26, 1.3], null);
  registerSocket("Socket_BullBar", "U-08_BullBar", chassisGroup, 0, 0.32, totalLen * 0.5 + 0.14, [spec.trackWidth, 0.34, 0.3], null);

  // Taillights & Fake Glow Cones (ZERO real SpotLights on traffic/parked cars!)
  const tlGeo = new THREE.BoxGeometry(0.28, 0.12, 0.06);
  const tlL = new THREE.Mesh(tlGeo, vehTaillightMat);
  tlL.position.set(-bodyW * 0.34, 0.48, -totalLen * 0.5);
  const tlR = tlL.clone();
  tlR.position.x = bodyW * 0.34;
  if (!tpl) bodyGroup.add(tlL, tlR);

  const makeGlowCone = (xPos) => {
    const geo = new THREE.ConeGeometry(1.15, 7.2, 10, 1, true);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, 3.6);
    const cone = new THREE.Mesh(geo, MAT_GLOW_CONE);
    cone.position.set(xPos, 0.42, totalLen * 0.5 + 0.06);
    cone.visible = false;
    chassisGroup.add(cone);
    return cone;
  };
  const glowConeL = makeGlowCone(-bodyW * 0.34);
  const glowConeR = makeGlowCone(bodyW * 0.34);

  let currentRimStyle = "stock_steel";
  const applyRimToWheel = (wheelGrp, rimId) => {
    if (!wheelGrp) return;
    const presetColors = {
      bronze_beadlock: 0xb45309,
      gold_rally: 0xeab308,
      stealth_black: 0x1e293b,
    };
    const presetMeta = {
      bronze_beadlock: { roughness: 0.36, metalness: 0.8 },
      gold_rally: { roughness: 0.3, metalness: 0.86 },
      stealth_black: { roughness: 0.52, metalness: 0.45 },
    };
    wheelGrp.traverse((child) => {
      if (child.userData && child.userData.isRim && child.material) {
        const override = presetColors[rimId];
        if (override !== undefined) {
          child.material.color.setHex(override);
          child.material.roughness = presetMeta[rimId].roughness;
          child.material.metalness = presetMeta[rimId].metalness;
        } else {
          child.material.color.setHex(child.userData.defaultRimColor ?? 0x94a3b8);
          child.material.roughness = 0.4;
          child.material.metalness = 0.72;
        }
      }
    });
  };
  const setRimStyle = (rimId = "stock_steel") => {
    currentRimStyle = rimId || "stock_steel";
    for (let i = 0; i < wheelMeshes.length; i++) {
      if (wheelMeshes[i]) applyRimToWheel(wheelMeshes[i], currentRimStyle);
    }
  };

  // GLB wheel: hub-centred template parts (tyre on the paint/atlas material, rim on its own tintable
  // material flagged isRim), scaled per tier like createWheelMesh, with an LOD1 child for distance.
  const WHEEL_IDS = ["FL", "FR", "RL", "RR"];
  const createGlbWheel = (idx, tier) => {
    const grp = new THREE.Group();
    const rScale = 1 + Math.max(0, tier - 1) * 0.065;
    const wScale = 1 + Math.max(0, tier - 1) * 0.08;
    const hi = new THREE.Group();
    hi.name = "WheelHi";
    const rimColor = tier <= 1 ? 0x94a3b8 : tier === 2 ? 0xa855f7 : 0xf59e0b;
    let rimMat = null;
    tpl.wheels[WHEEL_IDS[idx]].parts.forEach((part) => {
      let mat = tplMat(part);
      if (part.key === "rim") {
        rimMat = rimMat || createRimMaterial(rimColor);
        mat = rimMat;
      }
      const m = new THREE.Mesh(part.geometry, mat);
      if (part.key === "rim") {
        m.userData.isRim = true;
        m.userData.defaultRimColor = rimColor;
      }
      hi.add(m);
    });
    grp.add(hi);
    if (tpl.wheelLod) {
      const lo = new THREE.Group();
      lo.name = "WheelLod";
      tpl.wheelLod.forEach((part) => {
        const m = new THREE.Mesh(part.geometry, part.key === "rim" ? rimMat || createRimMaterial(rimColor) : tplMat(part));
        if (part.key === "rim") {
          m.userData.isRim = true;
          m.userData.defaultRimColor = rimColor;
        }
        lo.add(m);
      });
      // LOD1 wheel is authored for the left side; mirror for the right
      if (idx === 1 || idx === 3) lo.scale.x = -1;
      lo.visible = false;
      grp.add(lo);
      grp.userData.lodHi = hi;
      grp.userData.lodLo = lo;
    }
    grp.scale.set(wScale, rScale, rScale);
    grp.userData.effectiveRadius = spec.wheelRadius * rScale;
    return grp;
  };

  // Attach/Detach mesh builder mapped purely by socketType
  const buildSocketVisual = (socket, part) => {
    const tier = part.tier || 1;
    if (socket.socketType === "U-01_Wheel" && tpl) {
      const m = createGlbWheel(socket.wheelIdx, tier);
      applyRimToWheel(m, currentRimStyle);
      wheelPivots[socket.wheelIdx].position.y = m.userData.effectiveRadius;
      wheelMeshes[socket.wheelIdx] = m;
      return m;
    }
    if (socket.socketType === "U-01_Wheel") {
      const m = createWheelMesh(spec.wheelRadius, spec.wheelWidth, tier);
      applyRimToWheel(m, currentRimStyle);
      wheelPivots[socket.wheelIdx].position.y = m.userData.effectiveRadius;
      wheelMeshes[socket.wheelIdx] = m;
      return m;
    }
    if (socket.socketType === "U-02_Battery") return createBatteryMesh(tier);
    if (socket.socketType === "U-03_Engine") return createEngineMesh(spec, tier);
    if (socket.socketType === "U-05_FuelTank") return createFuelTankMesh(tier);
    if (socket.socketType === "U-04_Headlight") {
      return createHeadlightPodMesh(tier, socket.id.endsWith("_L") ? hlLeftMat : hlRightMat);
    }
    if (socket.socketType === "U-06_ArmorPanel") return createDoorArmorMesh(tier);
    if (socket.socketType === "U-07_RoofRack") return createRoofRackMesh(bodyW, tier);
    if (socket.socketType === "U-08_BullBar") return createBullBarMesh(spec.trackWidth, tier);
    return null;
  };

  const attachPartToSocket = (socketId, part) => {
    const sock = sockets[socketId];
    if (!canAttachToSocket(part, sock)) return false;
    const mesh = buildSocketVisual(sock, part);
    if (mesh) {
      sock.node.add(mesh);
      sock.mesh = mesh;
    }
    sock.occupiedBy = part;
    if (
      sockets.Socket_Wheel_FL.occupiedBy &&
      sockets.Socket_Wheel_FR.occupiedBy &&
      sockets.Socket_Wheel_RL.occupiedBy &&
      sockets.Socket_Wheel_RR.occupiedBy
    ) {
      jackStands.visible = false;
    }
    return true;
  };

  const detachPartFromSocket = (socketId) => {
    const sock = sockets[socketId];
    if (!sock || !sock.occupiedBy) return null;
    const removed = sock.occupiedBy;
    sock.occupiedBy = null;
    if (sock.mesh) {
      sock.node.remove(sock.mesh);
      sock.mesh = null;
    }
    if (sock.isWheel) {
      wheelMeshes[sock.wheelIdx] = null;
    }
    return removed;
  };

  // Pre-populate sockets (stripped starter leaves Battery, Engine, Fuel, and FR/RL wheels empty!)
  const wheelPartId = options.wheelTier >= 3 ? "wheels_t3" : options.wheelTier === 2 ? "wheels_t2" : options.wheelTier === 1 ? "wheels_t1" : "starter_wheels";
  ["Socket_Wheel_FL", "Socket_Wheel_FR", "Socket_Wheel_RL", "Socket_Wheel_RR"].forEach((id, idx) => {
    if (stripped && (idx === 1 || idx === 2)) return;
    attachPartToSocket(id, createPartInstance(wheelPartId, stripped ? 65 : 95));
  });
  if (!stripped) {
    attachPartToSocket("Socket_Battery", createPartInstance("starter_battery", 95));
    attachPartToSocket("Socket_Engine", createPartInstance("starter_ignition", 95));
    attachPartToSocket("Socket_FuelTank", createPartInstance("starter_fuel", 95));
  }
  attachPartToSocket("Socket_Headlight_L", createPartInstance("headlight_t1", 95));
  attachPartToSocket("Socket_Headlight_R", createPartInstance("headlight_t1", 95));

  // Center SpotLight holder (exclusively mounted on player's active driven vehicle!)
  let mountedSpotLight = null;
  const attachCenterSpotLight = (spotLight) => {
    mountedSpotLight = spotLight;
    spotLight.position.set(0, 0.56, totalLen * 0.5 + 0.1);
    spotLight.target.position.set(0, 0.1, totalLen * 0.5 + 16);
    chassisGroup.add(spotLight);
    chassisGroup.add(spotLight.target);
  };
  const detachCenterSpotLight = () => {
    if (!mountedSpotLight) return;
    mountedSpotLight.intensity = 0;
    chassisGroup.remove(mountedSpotLight);
    chassisGroup.remove(mountedSpotLight.target);
    mountedSpotLight = null;
  };

  const hasWorkingBattery = () => {
    const bat = sockets.Socket_Battery.occupiedBy;
    return Boolean(bat && bat.condition > 0);
  };
  const hasEngine = () => Boolean(sockets.Socket_Engine.occupiedBy);
  const getMissingWheelTilt = () => {
    const fl = !sockets.Socket_Wheel_FL.occupiedBy;
    const fr = !sockets.Socket_Wheel_FR.occupiedBy;
    const rl = !sockets.Socket_Wheel_RL.occupiedBy;
    const rr = !sockets.Socket_Wheel_RR.occupiedBy;
    const missingCount = (fl ? 1 : 0) + (fr ? 1 : 0) + (rl ? 1 : 0) + (rr ? 1 : 0);
    const pitchOffset = ((fl || fr ? 1 : 0) - (rl || rr ? 1 : 0)) * 0.085;
    const rollOffset = ((fl || rl ? 1 : 0) - (fr || rr ? 1 : 0)) * -0.095;
    const steerPull = ((fl || rl ? 1 : 0) - (fr || rr ? 1 : 0)) * 0.24;
    return {
      missingCount,
      pitchOffset,
      rollOffset,
      steerPull,
      speedMult: Math.max(0.28, 1 - missingCount * 0.24),
    };
  };

  const setLights = ({ braking = false, reversing = false, headlightsOn = false } = {}) => {
    const batteryOk = hasWorkingBattery();
    const leftOn = Boolean(headlightsOn && batteryOk && sockets.Socket_Headlight_L.occupiedBy);
    const rightOn = Boolean(headlightsOn && batteryOk && sockets.Socket_Headlight_R.occupiedBy);

    hlLeftMat.emissiveIntensity = leftOn ? 2.6 : sockets.Socket_Headlight_L.occupiedBy ? 0.12 : 0;
    hlRightMat.emissiveIntensity = rightOn ? 2.6 : sockets.Socket_Headlight_R.occupiedBy ? 0.12 : 0;
    glowConeL.visible = leftOn;
    glowConeR.visible = rightOn;

    if (mountedSpotLight) {
      mountedSpotLight.intensity = leftOn && rightOn ? 2.6 : leftOn || rightOn ? 1.35 : 0;
    }

    if (reversing) {
      vehTaillightMat.color.setHex(0xf8fafc);
      vehTaillightMat.emissive.setHex(0xe2e8f0);
      vehTaillightMat.emissiveIntensity = 1.9;
    } else if (braking) {
      vehTaillightMat.color.setHex(0xff2a2a);
      vehTaillightMat.emissive.setHex(0xff1111);
      vehTaillightMat.emissiveIntensity = 2.4;
    } else {
      vehTaillightMat.color.setHex(0xef4444);
      vehTaillightMat.emissive.setHex(0x991b1b);
      vehTaillightMat.emissiveIntensity = leftOn || rightOn ? 0.95 : 0.35;
    }
  };

  // Smooth 0.4s pivot open/close animations
  const togglePivot = (key, forceOpen = null) => {
    const entry = pivots[key];
    if (!entry) return false;
    const next = forceOpen === null ? !entry.open : Boolean(forceOpen);
    entry.open = next;
    if (key === "Trunk_Pivot" && vanDoorLPivot && vanDoorRPivot) {
      vanDoorLPivot.open = next;
      vanDoorRPivot.open = next;
    }
    return next;
  };
  const setAllPanelsOpen = (open) => {
    ["Hood_Pivot", "DoorL_Pivot", "DoorR_Pivot", "Trunk_Pivot"].forEach((k) => togglePivot(k, open));
  };
  const updatePivots = (dt) => {
    const step = dt / 0.4; // exact 0.4s open/close duration
    Object.values(pivots).forEach((p) => {
      const target = p.open ? 1 : 0;
      if (p.progress === target) return;
      if (p.progress < target) p.progress = Math.min(1, p.progress + step);
      else p.progress = Math.max(0, p.progress - step);
      // Smooth ease-in-out
      const t = p.progress * p.progress * (3 - 2 * p.progress);
      if (spec.rearDoorType === "van_doors" && p.node.name === "Trunk_Pivot") return;
      p.node.rotation[p.axis] = p.openAngle * t;
    });
  };

  // Backward-compatible tier setters (used by Showroom & AI setup)
  const setTireTier = (tireTier, showAllWheels = true) => {
    const partId = tireTier >= 3 ? "wheels_t3" : tireTier === 2 ? "wheels_t2" : tireTier === 1 ? "wheels_t1" : "starter_wheels";
    ["Socket_Wheel_FL", "Socket_Wheel_FR", "Socket_Wheel_RL", "Socket_Wheel_RR"].forEach((id, idx) => {
      detachPartFromSocket(id);
      if (showAllWheels || (idx !== 1 && idx !== 2)) {
        attachPartToSocket(id, createPartInstance(partId, 100));
      }
    });
    if (showAllWheels) jackStands.visible = false;
  };
  const setSuspTier = buildSuspensionCorners;
  const setEngineTier = (tier) => {
    detachPartFromSocket("Socket_Engine");
    const pid = tier >= 3 ? "engine_t3" : tier === 2 ? "engine_t2" : tier === 1 ? "engine_t1" : "starter_ignition";
    attachPartToSocket("Socket_Engine", createPartInstance(pid, 100));
  };
  const setArmorTier = (tier) => {
    detachPartFromSocket("Socket_BullBar");
    if (tier > 0) {
      const pid = tier >= 3 ? "bull_bar_t3" : "armor_t1";
      attachPartToSocket("Socket_BullBar", createPartInstance(pid, 100));
    }
  };

  // Collect all raycastable tap colliders (+20% bigger invisible boxes)
  const tapColliders = [];
  root.traverse((obj) => {
    if (obj.userData && obj.userData.tapTarget) tapColliders.push(obj);
  });

  chassisGroup.position.y = spec.rideHeight;

  // ------------------------------------------------------------------
  // GLB skin: replace the procedural shell with the template body (+ LOD1 for distant cars)
  // ------------------------------------------------------------------
  let lodState = null;
  if (tpl) {
    frameGroup.visible = false;
    bodyGroup.children.slice().forEach((ch) => {
      if (ch !== tlL && ch !== tlR) bodyGroup.remove(ch);
    });
    suspensionGroup.visible = false;
    const glbBody = new THREE.Group();
    glbBody.name = "BodyGLB";
    glbBody.position.y = -RH; // template is authored in the root frame
    mountParts(glbBody, tpl.body, "BodyShell");
    chassisGroup.add(glbBody);
    if (tpl.bodyLod && tpl.bodyLod.length) {
      const glbLod = new THREE.Group();
      glbLod.name = "BodyGLB_LOD1";
      glbLod.position.y = -RH;
      glbLod.visible = false;
      mountParts(glbLod, tpl.bodyLod, "BodyShellLod");
      chassisGroup.add(glbLod);
      lodState = { hi: glbBody, lo: glbLod, far: false };
      const camPos = new THREE.Vector3();
      const rootPos = new THREE.Vector3();
      // Switch on distance to the camera. Runs from the always-drawn contact shadow (1 frame latency, no game.js hook).
      shadowPlane.onBeforeRender = (_r, _s, camera) => {
        camera.getWorldPosition(camPos);
        root.getWorldPosition(rootPos);
        const d2 = camPos.distanceToSquared(rootPos);
        const far = lodState.far ? d2 > LOD_EXIT_DIST * LOD_EXIT_DIST : d2 > LOD_ENTER_DIST * LOD_ENTER_DIST;
        if (far === lodState.far) return;
        lodState.far = far;
        lodState.hi.visible = !far;
        lodState.lo.visible = far;
        glbHiMeshes.forEach((m) => (m.visible = !far));
        // under-hood parts are invisible from distance: skip their draw calls
        ["Socket_Battery", "Socket_Engine", "Socket_FuelTank"].forEach((id) => {
          const sk = sockets[id];
          if (sk && sk.mesh) sk.mesh.visible = !far;
        });
        for (let i = 0; i < wheelMeshes.length; i++) {
          const w = wheelMeshes[i];
          if (w && w.userData.lodHi) {
            w.userData.lodHi.visible = !far;
            w.userData.lodLo.visible = far;
          }
        }
      };
    }
  }

  const rig = {
    type,
    spec,
    root,
    chassisGroup,
    wheelPivots,
    wheelMeshes,
    jackStands,
    pivots,
    sockets,
    tapColliders,
    bodyMat,
    slots: {
      get battery() {
        return sockets.Socket_Battery.node;
      },
      get ignition() {
        return sockets.Socket_Engine.node;
      },
    },
    attachPartToSocket,
    detachPartFromSocket,
    togglePivot,
    setAllPanelsOpen,
    updatePivots,
    hasWorkingBattery,
    hasEngine,
    getMissingWheelTilt,
    attachCenterSpotLight,
    detachCenterSpotLight,
    setTireTier,
    setSuspTier,
    setEngineTier,
    setArmorTier,
    setRimStyle,
    setDecal,
    updateFan: (dt, rpmNorm = 0.2) => {
      const engMesh = sockets.Socket_Engine && sockets.Socket_Engine.mesh;
      const fan = engMesh && engMesh.userData && engMesh.userData.fanPivot;
      if (fan) fan.rotation.z += dt * (4.5 + rpmNorm * 26);
    },
    setLights,
    isGlb: Boolean(tpl),
    getLodLevel: () => (lodState && lodState.far ? 1 : 0),
  };
  registerVehicleVfx(rig);
  return rig;
}
