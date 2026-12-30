import * as THREE from "../vendor/three.module.min.js";
import { PART_CATALOG, createStarterLootList } from "./parts.js";
import { createVehicleMesh } from "./vehicles.js";
import {
  createConcreteSlabTexture,
  createDesertTerrainTexture,
  createTexasAsphaltTextures,
} from "./textures.js";

export function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Long sweeping West Texas FM-170 East-West 2-lane highway centerline
export function getMainHighwayZ(x) {
  return Math.sin(x * 0.00145) * 140 + Math.cos(x * 0.00058) * 58;
}

// Intersecting North-South US-385 2-lane highway centerline
export function getSpurHighwayX(z) {
  return Math.sin(z * 0.00155) * 115;
}

export const STARTER_GARAGE_POS = {
  x: -1680,
  z: getMainHighwayZ(-1680) + 28,
};

// Long-distance Texas pit-stops (~1,050m to 1,350m apart along the 2-lane highway)
export const POI_LIST = [
  {
    id: "starter_garage",
    name: "Starter Garage #01 (Westbound FM-170)",
    type: "garage",
    x: STARTER_GARAGE_POS.x,
    z: STARTER_GARAGE_POS.z,
    tier: 0,
  },
  {
    id: "pecos_pitstop",
    name: "Pecos Bend Gas & Pit-Stop",
    type: "service",
    x: -620,
    z: getMainHighwayZ(-620) - 27,
    tier: 1,
    heroVehicle: "cargo_van",
  },
  {
    id: "mesa_crossroads",
    name: "Mesa Crossroads Hub (US-385 Jct)",
    type: "depot",
    x: 95,
    z: getMainHighwayZ(95) + 32,
    tier: 3,
    heroVehicle: "dakar_coupe",
  },
  {
    id: "east_baja_depot",
    name: "Big Bend Baja Shock Depot",
    type: "depot",
    x: 1260,
    z: getMainHighwayZ(1260) - 28,
    tier: 3,
    heroVehicle: "ranger_raptor",
  },
  {
    id: "north_permian_service",
    name: "Permian Oilfield Tuning",
    type: "service",
    x: getSpurHighwayX(-1240) + 27,
    z: -1240,
    tier: 2,
    heroVehicle: "wrx_rally",
  },
  {
    id: "south_redline_garage",
    name: "Redline V8 Roadhouse",
    type: "depot",
    x: getSpurHighwayX(1240) - 27,
    z: 1240,
    tier: 3,
    heroVehicle: "challenger_widebody",
  },
  {
    id: "nw_scrapyard",
    name: "Ironworks Badlands Scrapyard",
    type: "scrapyard",
    x: -980,
    z: -940,
    tier: 2,
    heroVehicle: "desert_buggy",
  },
  {
    id: "se_salvage",
    name: "Rio Canyon Salvage Yard",
    type: "scrapyard",
    x: 960,
    z: 920,
    tier: 2,
    heroVehicle: "bronco_raptor",
  },
];

export function getRoadDistance(x, z) {
  let dMain = 9999;
  if (Math.abs(x) <= 2120) {
    // Approximate perpendicular distance to gently curved FM-170
    const zCenter = getMainHighwayZ(x);
    const slope = 0.00145 * 140 * Math.cos(x * 0.00145) - 0.00058 * 58 * Math.sin(x * 0.00058);
    dMain = Math.abs(z - zCenter) / Math.hypot(1, slope);
  }
  let dSpur = 9999;
  if (Math.abs(z) <= 1980) {
    const xCenter = getSpurHighwayX(z);
    const slope = 0.00155 * 115 * Math.cos(z * 0.00155);
    dSpur = Math.abs(x - xCenter) / Math.hypot(1, slope);
  }
  return Math.min(dMain, dSpur);
}

export function isOnRoad(x, z) {
  // Regular Texas 2-lane asphalt width (~9.2m paved -> half-width 4.8m)
  return getRoadDistance(x, z) < 4.9;
}

export function getTerrainHeight(x, z) {
  // Sweeping West Texas plains, dry arroyos, and distant canyon rim rise
  const basinDist = Math.hypot(x, z);
  const raw =
    Math.sin(x * 0.0036) * Math.cos(z * 0.0034) * 6.5 +
    Math.sin(x * 0.011 + 0.9) * Math.sin(z * 0.0105) * 1.85 +
    Math.max(0, basinDist - 1850) * 0.032;

  const roadDist = getRoadDistance(x, z);
  let flatFactor = THREE.MathUtils.clamp((roadDist - 6.0) / 18.0, 0, 1);

  for (let i = 0; i < POI_LIST.length; i++) {
    const p = POI_LIST[i];
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < 46) {
      const poiFlat = THREE.MathUtils.clamp((d - 24) / 22, 0, 1);
      flatFactor = Math.min(flatFactor, poiFlat);
    }
  }
  return raw * flatFactor;
}

function buildHighwayRibbonMesh(points, halfWidth, material) {
  const count = points.length;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices = [];

  let accumDist = 0;
  for (let i = 0; i < count; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(count - 1, i + 1)];
    if (i > 0) {
      accumDist += Math.hypot(p.x - prev.x, p.z - prev.z);
    }
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    // Perpendicular right vector
    const nx = -tz / len;
    const nz = tx / len;

    const lx = p.x - nx * halfWidth;
    const lz = p.z - nz * halfWidth;
    const rx = p.x + nx * halfWidth;
    const rz = p.z + nz * halfWidth;

    const ly = getTerrainHeight(lx, lz) + 0.055;
    const ry = getTerrainHeight(rx, rz) + 0.055;

    const vi = i * 6;
    positions[vi] = lx;
    positions[vi + 1] = ly;
    positions[vi + 2] = lz;
    positions[vi + 3] = rx;
    positions[vi + 4] = ry;
    positions[vi + 5] = rz;

    const ui = i * 4;
    const vCoord = accumDist / 22.0; // Repeats dashed yellow stripe cleanly every 22m
    uvs[ui] = 0;
    uvs[ui + 1] = vCoord;
    uvs[ui + 2] = 1;
    uvs[ui + 3] = vCoord;

    if (i < count - 1) {
      const a = i * 2;
      const b = i * 2 + 1;
      const c = (i + 1) * 2;
      const d = (i + 1) * 2 + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

export function createWorld(scene, seed = 424242, maxAniso = 4) {
  const rand = mulberry32(seed);
  const colliders = [];
  const lootItems = [];
  const worldVehicles = [];
  const servicePads = [];

  // 1. Photorealistic Procedural Desert & Caliche Terrain (4.8km x 4.8km)
  const worldSize = 4800;
  const segs = 168;
  const terrainGeo = new THREE.PlaneGeometry(worldSize, worldSize, segs, segs);
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);

  const cRoadbed = new THREE.Color(0x6d5c49);
  const cCaliche = new THREE.Color(0xb89469);
  const cScrub = new THREE.Color(0x9b7c54);
  const cRedMesa = new THREE.Color(0x9e5938);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const vy = getTerrainHeight(vx, vz);
    posAttr.setY(i, vy);

    const rd = getRoadDistance(vx, vz);
    if (rd < 9.5) {
      tmpColor.copy(cRoadbed);
    } else {
      const hillBlend = THREE.MathUtils.clamp((vy + 1.5) / 11, 0, 1);
      const patch = 0.5 + 0.5 * Math.sin(vx * 0.008 + vz * 0.006);
      tmpColor.copy(cCaliche).lerp(cScrub, patch * 0.65).lerp(cRedMesa, hillBlend * 0.85);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  terrainGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const desertTex = createDesertTerrainTexture(maxAniso);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: desertTex,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.03,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  scene.add(terrainMesh);

  // 2. Continuous 2-Lane Texas Highway Ribbons (FM-170 East-West + US-385 North-South)
  const asphaltTextures = createTexasAsphaltTextures(maxAniso);
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTextures.map,
    roughnessMap: asphaltTextures.roughnessMap,
    roughness: 0.84,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const mainPoints = [];
  for (let x = -2120; x <= 2120; x += 24) {
    mainPoints.push({ x, z: getMainHighwayZ(x) });
  }
  const mainHighway = buildHighwayRibbonMesh(mainPoints, 5.4, roadMat);
  scene.add(mainHighway);

  const spurPoints = [];
  for (let z = -1980; z <= 1980; z += 24) {
    spurPoints.push({ x: getSpurHighwayX(z), z });
  }
  const spurHighway = buildHighwayRibbonMesh(spurPoints, 5.4, roadMat);
  spurHighway.position.y = 0.012; // Clean overlap at crossroads
  scene.add(spurHighway);

  // 3. Authentic Texas Roadside Utility Poles & Fence Posts (InstancedMesh)
  const poleCoords = [];
  for (let x = -2050; x <= 2050; x += 72) {
    const hz = getMainHighwayZ(x);
    poleCoords.push({ x, z: hz - 10.5 });
  }
  for (let z = -1900; z <= 1900; z += 80) {
    if (Math.abs(z) < 90) continue;
    const hx = getSpurHighwayX(z);
    poleCoords.push({ x: hx + 10.5, z });
  }

  const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 7.6, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x4b3624, roughness: 0.92 });
  const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, poleCoords.length);

  const armGeo = new THREE.BoxGeometry(2.1, 0.12, 0.14);
  const armInst = new THREE.InstancedMesh(armGeo, poleMat, poleCoords.length);
  const dummy = new THREE.Object3D();

  poleCoords.forEach((p, idx) => {
    const py = getTerrainHeight(p.x, p.z);
    dummy.position.set(p.x, py + 3.8, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(p.x, py + 7.15, p.z);
    dummy.updateMatrix();
    armInst.setMatrixAt(idx, dummy.matrix);
  });
  scene.add(poleInst, armInst);

  // Roadside Texas Highway Mileposts & Amber Reflector Markers (InstancedMesh for crisp 100 MPH speed sense)
  const markerCoords = [];
  for (let x = -2000; x <= 2000; x += 110) {
    const hz = getMainHighwayZ(x);
    markerCoords.push({ x, z: hz + 6.4 });
  }
  for (let z = -1880; z <= 1880; z += 110) {
    if (Math.abs(z) < 80) continue;
    const hx = getSpurHighwayX(z);
    markerCoords.push({ x: hx - 6.4, z });
  }
  const postGeo = new THREE.BoxGeometry(0.12, 1.35, 0.08);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55 });
  const signPostInst = new THREE.InstancedMesh(postGeo, postMat, markerCoords.length);

  const reflectorGeo = new THREE.BoxGeometry(0.24, 0.28, 0.12);
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.55,
    roughness: 0.3,
  });
  const reflectorInst = new THREE.InstancedMesh(reflectorGeo, reflectorMat, markerCoords.length);

  markerCoords.forEach((m, idx) => {
    const my = getTerrainHeight(m.x, m.z);
    dummy.position.set(m.x, my + 0.68, m.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    signPostInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(m.x, my + 1.25, m.z);
    dummy.updateMatrix();
    reflectorInst.setMatrixAt(idx, dummy.matrix);
  });
  scene.add(signPostInst, reflectorInst);

  // 4. Build Garages & Remote Pit-Stops
  const concreteTex = createConcreteSlabTexture();
  const matCorrugated = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.68, metalness: 0.52 });
  const matRustRoof = new THREE.MeshStandardMaterial({ color: 0x92381c, roughness: 0.78, metalness: 0.35 });
  const matConcrete = new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.92 });
  const matWood = new THREE.MeshStandardMaterial({ color: 0x733a1a, roughness: 0.88 });
  const matNeonAmber = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 0.95 });

  const buildGarageStructure = (poi) => {
    const g = new THREE.Group();
    const gy = getTerrainHeight(poi.x, poi.z);
    g.position.set(poi.x, gy, poi.z);

    // Concrete apron & bay slab
    const slab = new THREE.Mesh(new THREE.BoxGeometry(20, 0.22, 18), matConcrete);
    slab.position.y = 0.06;
    g.add(slab);

    if (poi.type !== "scrapyard") {
      const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 15.0), matCorrugated);
      wallL.position.set(-8.6, 2.7, 0);
      const wallR = wallL.clone();
      wallR.position.x = 8.6;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(18.4, 0.38, 16.0), matRustRoof);
      roof.position.set(0, 5.5, 0);
      roof.rotation.z = 0.035;

      const sign = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.15, 0.38), matNeonAmber);
      sign.position.set(0, 6.1, 7.8);

      const benchL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.95, 4.4), matWood);
      benchL.position.set(-7.1, 0.55, -2.5);
      const benchR = benchL.clone();
      benchR.position.x = 7.1;

      g.add(wallL, wallR, roof, sign, benchL, benchR);

      colliders.push({ x: poi.x - 8.6, z: poi.z, hw: 0.7, hd: 7.5 });
      colliders.push({ x: poi.x + 8.6, z: poi.z, hw: 0.7, hd: 7.5 });
    } else {
      const postL = new THREE.Mesh(new THREE.BoxGeometry(0.6, 6.4, 0.6), matRustRoof);
      postL.position.set(-9.0, 3.2, 7.5);
      const postR = postL.clone();
      postR.position.x = 9.0;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(19.0, 0.85, 0.6), matNeonAmber);
      beam.position.set(0, 6.4, 7.5);
      g.add(postL, postR, beam);
    }

    if (poi.type === "service") {
      // Orient fuel awning canopy cleanly between the highway asphalt and the garage bay
      const dMain = Math.abs(poi.z - getMainHighwayZ(poi.x));
      const dSpur = Math.abs(poi.x - getSpurHighwayX(poi.z));
      let canopyX = 0;
      let canopyZ = 11.8;
      if (dMain <= dSpur) {
        canopyZ = poi.z < getMainHighwayZ(poi.x) ? 11.8 : -11.8;
      } else {
        canopyX = poi.x < getSpurHighwayX(poi.z) ? 11.8 : -11.8;
        canopyZ = 0;
      }

      const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.35, 5.5), matCorrugated);
      canopy.position.set(canopyX, 4.2, canopyZ);
      const colL = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 4.2, 8), matRustRoof);
      colL.position.set(canopyX - 3.4, 2.1, canopyZ);
      const colR = colL.clone();
      colR.position.x = canopyX + 3.4;

      const pumpA = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.85, 0.55), matRustRoof);
      pumpA.position.set(canopyX - 1.1, 1.0, canopyZ);
      const pumpB = pumpA.clone();
      pumpB.position.x = canopyX + 1.1;

      const padRing = new THREE.Mesh(
        new THREE.RingGeometry(4.2, 4.65, 28).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
      );
      padRing.position.set(canopyX, 0.12, canopyZ);

      g.add(canopy, colL, colR, pumpA, pumpB, padRing);
      colliders.push({ x: poi.x + canopyX, z: poi.z + canopyZ, hw: 2.0, hd: 0.9 });
      servicePads.push({
        x: poi.x + canopyX,
        z: poi.z + canopyZ,
        radius: 6.8,
        name: poi.name,
      });
    }

    scene.add(g);
  };

  POI_LIST.forEach((poi) => {
    buildGarageStructure(poi);
    if (poi.id === "starter_garage") return;

    const tierPool =
      poi.tier === 1
        ? ["wheels_t1", "suspension_t1", "engine_t1", "armor_t1", "fuel_t2"]
        : poi.tier === 2
        ? ["wheels_t2", "suspension_t2", "engine_t2", "armor_t2", "fuel_t2", "wheels_t1"]
        : ["wheels_t3", "suspension_t3", "engine_t3", "armor_t3", "fuel_t2", "engine_t2"];

    const offsets = [
      [-4.8, -3.5],
      [4.8, -3.0],
      [-4.5, 3.2],
      [4.6, 3.4],
    ];
    const count = poi.tier >= 2 ? 4 : 3;
    for (let k = 0; k < count; k++) {
      const partId = tierPool[Math.floor(rand() * tierPool.length)];
      const lx = poi.x + offsets[k][0];
      const lz = poi.z + offsets[k][1];
      lootItems.push({
        uid: `${poi.id}_loot_${k}`,
        partId,
        x: lx,
        y: getTerrainHeight(lx, lz) + 0.7,
        z: lz,
      });
    }

    if (poi.heroVehicle) {
      const vx = poi.x + 12.2;
      const vz = poi.z + 4.5;
      const rig = createVehicleMesh(poi.heroVehicle, { stripped: false });
      rig.setTireTier(poi.tier >= 3 ? 2 : 1, true);
      rig.setSuspTier(poi.tier >= 3 ? 2 : 1);
      rig.setArmorTier(poi.tier >= 3 ? 1 : 0);
      rig.root.position.set(vx, getTerrainHeight(vx, vz), vz);
      rig.root.rotation.y = (rand() - 0.5) * 0.8;
      scene.add(rig.root);

      const beaconGeo = new THREE.RingGeometry(2.1, 2.45, 24);
      beaconGeo.rotateX(-Math.PI / 2);
      const beacon = new THREE.Mesh(
        beaconGeo,
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
      );
      beacon.position.y = 0.08;
      rig.root.add(beacon);

      worldVehicles.push({
        id: `hero_${poi.id}`,
        type: poi.heroVehicle,
        rig,
        x: vx,
        y: getTerrainHeight(vx, vz),
        z: vz,
        yaw: rig.root.rotation.y,
        vx: 0,
        vz: 0,
        yawRate: 0,
        speed: 0,
        steerAngle: 0,
        wheelSpin: 0,
        rpm: 900,
        gear: 1,
        hp: rig.spec.maxHp + (poi.tier >= 3 ? 25 : 0),
        maxHp: rig.spec.maxHp + (poi.tier >= 3 ? 25 : 0),
        fuel: 100,
        nitro: 100,
        maxNitro: 100,
        mods: {
          tireTier: poi.tier >= 3 ? 2 : 1,
          suspTier: poi.tier >= 3 ? 2 : 1,
          engineTier: poi.tier >= 3 ? 1 : 0,
          armorTier: poi.tier >= 3 ? 1 : 0,
          offroadGrip: poi.tier >= 3 ? 0.32 : 0.18,
          maxSpeedBonus: poi.tier >= 3 ? 9 : 2,
          accelBonus: poi.tier >= 3 ? 0.16 : 0,
          clearanceBonus: poi.tier >= 3 ? 0.12 : 0.06,
          handlingBonus: poi.tier >= 3 ? 0.2 : 0.12,
          ramBonus: poi.tier >= 3 ? 0.25 : 0,
          nitroBonus: 0,
        },
        beacon,
        occupied: false,
      });
    }
  });

  // Starter Garage Loot
  const starterY = getTerrainHeight(STARTER_GARAGE_POS.x, STARTER_GARAGE_POS.z);
  const starterLoot = createStarterLootList({
    x: STARTER_GARAGE_POS.x,
    y: starterY,
    z: STARTER_GARAGE_POS.z,
  });
  starterLoot.forEach((item) => lootItems.push(item));

  // 5. InstancedMesh Texas Desert Props (Red-Rock Boulders, Mesquite Scrubs, Yucca/Cacti, Oil Drums)
  const rockGeo = new THREE.DodecahedronGeometry(1.6, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x82573e, roughness: 0.94 });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, 220);

  const scrubGeo = new THREE.DodecahedronGeometry(1.1, 0);
  const scrubMat = new THREE.MeshStandardMaterial({ color: 0x5c6632, roughness: 0.92 });
  const scrubInst = new THREE.InstancedMesh(scrubGeo, scrubMat, 280);

  const barrelGeo = new THREE.CylinderGeometry(0.45, 0.45, 1.15, 8);
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0xc2410c, roughness: 0.65, metalness: 0.35 });
  const barrelInst = new THREE.InstancedMesh(barrelGeo, barrelMat, 110);

  const placeFree = (minRoadDist, maxR) => {
    for (let tries = 0; tries < 28; tries++) {
      const px = (rand() - 0.5) * maxR * 2;
      const pz = (rand() - 0.5) * maxR * 2;
      if (getRoadDistance(px, pz) < minRoadDist) continue;
      let nearPoi = false;
      for (let i = 0; i < POI_LIST.length; i++) {
        if (Math.hypot(px - POI_LIST[i].x, pz - POI_LIST[i].z) < 38) {
          nearPoi = true;
          break;
        }
      }
      if (!nearPoi) return { x: px, z: pz };
    }
    return { x: 1800, z: 1800 };
  };

  for (let i = 0; i < 220; i++) {
    const p = placeFree(16, 2050);
    const s = 0.8 + rand() * 2.8;
    dummy.position.set(p.x, getTerrainHeight(p.x, p.z) + s * 0.45, p.z);
    dummy.rotation.set(rand() * 2, rand() * 3, rand() * 2);
    dummy.scale.set(s * 1.35, s * 0.78, s);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    if (s > 1.75) {
      colliders.push({ x: p.x, z: p.z, hw: s * 1.1, hd: s * 1.1 });
    }
  }
  scene.add(rockInst);

  for (let i = 0; i < 280; i++) {
    const p = placeFree(12, 2050);
    const s = 0.65 + rand() * 0.95;
    dummy.position.set(p.x, getTerrainHeight(p.x, p.z) + 0.5 * s, p.z);
    dummy.rotation.set(0, rand() * Math.PI, 0);
    dummy.scale.set(s * 1.3, s * 0.75, s * 1.2);
    dummy.updateMatrix();
    scrubInst.setMatrixAt(i, dummy.matrix);
  }
  scene.add(scrubInst);

  for (let i = 0; i < 110; i++) {
    const poi = POI_LIST[Math.floor(rand() * POI_LIST.length)];
    const px = poi.x + (rand() - 0.5) * 44;
    const pz = poi.z + (rand() - 0.5) * 44;
    dummy.position.set(px, getTerrainHeight(px, pz) + 0.55, pz);
    dummy.rotation.set(0, rand() * Math.PI, rand() > 0.85 ? 1.4 : 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    barrelInst.setMatrixAt(i, dummy.matrix);
  }
  scene.add(barrelInst);

  // 6. Visual Loot Crates
  const lootGroup = new THREE.Group();
  scene.add(lootGroup);

  const createLootMesh = (item) => {
    const def = PART_CATALOG[item.partId];
    const g = new THREE.Group();
    g.position.set(item.x, item.y, item.z);

    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.65, 0.9),
      new THREE.MeshStandardMaterial({
        color: def.color,
        roughness: 0.35,
        metalness: 0.4,
        emissive: def.color,
        emissiveIntensity: 0.32,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 0.96, 16).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: def.color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    ring.position.y = -0.42;
    g.add(box, ring);

    item.mesh = g;
    item.box = box;
    item.collected = false;
    lootGroup.add(g);
  };

  lootItems.forEach(createLootMesh);

  // 7. Winners Circle Extraction Helipad (Big Bend Sky Sanctuary Rescue Point)
  const extractionX = 1950;
  const extractionZ = getMainHighwayZ(1950) + 14;
  const extY = getTerrainHeight(extractionX, extractionZ);
  const extractionPos = { x: extractionX, z: extractionZ, radius: 14.0 };

  const helipadGroup = new THREE.Group();
  helipadGroup.position.set(extractionX, extY, extractionZ);

  const padSlab = new THREE.Mesh(
    new THREE.CylinderGeometry(16, 16, 0.25, 32),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.3 })
  );
  padSlab.position.y = 0.08;

  const padRing = new THREE.Mesh(
    new THREE.RingGeometry(13.5, 15.2, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide })
  );
  padRing.position.y = 0.22;

  const rescueBeamGeo = new THREE.CylinderGeometry(0.8, 4.2, 120, 24, 1, true);
  const rescueBeamMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const rescueBeam = new THREE.Mesh(rescueBeamGeo, rescueBeamMat);
  rescueBeam.position.y = 60;

  helipadGroup.add(padSlab, padRing, rescueBeam);
  scene.add(helipadGroup);

  // 8. Sequential Highway Checkpoint Gates along FM-170 Eastbound
  const checkpointXs = [-1080, -320, 480, 1260];
  const checkpoints = checkpointXs.map((cx, idx) => {
    const cz = getMainHighwayZ(cx);
    const cy = getTerrainHeight(cx, cz);
    const gateGroup = new THREE.Group();
    gateGroup.position.set(cx, cy, cz);

    const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.6 });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });

    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 8.5, 0.65), postMat);
    postL.position.set(0, 4.25, -10.5);
    const postR = postL.clone();
    postR.position.z = 10.5;
    const beamTop = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 22), glowMat);
    beamTop.position.set(0, 8.4, 0);
    const stripGeo = new THREE.PlaneGeometry(21, 0.85);
    stripGeo.rotateX(-Math.PI / 2);
    stripGeo.rotateY(Math.PI / 2);
    const roadStrip = new THREE.Mesh(stripGeo, glowMat);
    roadStrip.position.set(0, 0.14, 0);

    gateGroup.add(postL, postR, beamTop, roadStrip);
    scene.add(gateGroup);

    return {
      index: idx,
      label: `CP ${idx + 1}`,
      x: cx,
      z: cz,
      radius: 15.5,
      crossed: false,
      glowMat,
    };
  });

  // 9. Signature Highway Landmarks (Water Tower + Rusted Overpass Gantry)
  const towerGroup = new THREE.Group();
  const wtX = -720;
  const wtZ = getMainHighwayZ(wtX) - 34;
  const wtY = getTerrainHeight(wtX, wtZ);
  towerGroup.position.set(wtX, wtY, wtZ);
  const legGeo = new THREE.BoxGeometry(0.45, 16, 0.45);
  [[-3.2, -3.2], [3.2, -3.2], [-3.2, 3.2], [3.2, 3.2]].forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(legGeo, matCorrugated);
    leg.position.set(lx, 8, lz);
    towerGroup.add(leg);
  });
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 5.2, 12), matRustRoof);
  tank.position.y = 18.2;
  const tankCap = new THREE.Mesh(new THREE.ConeGeometry(4.9, 2.2, 12), matCorrugated);
  tankCap.position.y = 21.9;
  const tankBand = new THREE.Mesh(new THREE.CylinderGeometry(4.66, 4.66, 0.75, 12), matNeonAmber);
  tankBand.position.y = 18.2;
  towerGroup.add(tank, tankCap, tankBand);
  scene.add(towerGroup);

  const overX = 120;
  const overZ = getMainHighwayZ(overX);
  const overY = getTerrainHeight(overX, overZ);
  const overpass = new THREE.Group();
  overpass.position.set(overX, overY, overZ);
  const ovPillarL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 11, 2.2), matConcrete);
  ovPillarL.position.set(0, 5.5, -13.5);
  const ovPillarR = ovPillarL.clone();
  ovPillarR.position.z = 13.5;
  const ovDeck = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.35, 30), matRustRoof);
  ovDeck.position.set(0, 10.6, 0);
  const ovSign = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.6, 12), matNeonAmber);
  ovSign.position.set(-2.45, 11.4, 0);
  overpass.add(ovPillarL, ovPillarR, ovDeck, ovSign);
  scene.add(overpass);

  // Permian Oilfield Pumpjack + Gas Flare Tower (signature West Texas industrial skyline)
  const rigX = -280;
  const rigZ = getMainHighwayZ(rigX) + 46;
  const rigY = getTerrainHeight(rigX, rigZ);
  const pumpjack = new THREE.Group();
  pumpjack.position.set(rigX, rigY, rigZ);
  const pjBase = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.5, 2.6), matConcrete);
  pjBase.position.y = 0.25;
  const pjPost = new THREE.Mesh(new THREE.BoxGeometry(0.85, 5.2, 0.85), matCorrugated);
  pjPost.position.set(0, 2.6, 0);
  const pjBeam = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.65, 0.75), matRustRoof);
  pjBeam.position.set(0, 5.2, 0);
  pjBeam.rotation.z = 0.22;
  const pjHead = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.9), matNeonAmber);
  pjHead.position.set(3.2, 5.6, 0);
  const flareStack = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 19, 8), matCorrugated);
  flareStack.position.set(-14, 9.5, -8);
  const flareTip = new THREE.Mesh(new THREE.DodecahedronGeometry(1.25, 0), matNeonAmber);
  flareTip.position.set(-14, 19.6, -8);
  pumpjack.add(pjBase, pjPost, pjBeam, pjHead, flareStack, flareTip);
  scene.add(pumpjack);
  colliders.push({ x: rigX, z: rigZ, hw: 3.1, hd: 1.6 });

  // Approach Gantry Milemarker (0.95 km east of Overpass, framing the final sprint to Victory Line)
  const approachX = 1040;
  const approachZ = getMainHighwayZ(approachX);
  const approachY = getTerrainHeight(approachX, approachZ);
  const gantry = new THREE.Group();
  gantry.position.set(approachX, approachY, approachZ);
  const gPostL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 9.2, 0.65), matCorrugated);
  gPostL.position.set(0, 4.6, -11.2);
  const gPostR = gPostL.clone();
  gPostR.position.z = 11.2;
  const gBoard = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.1, 23.2), matRustRoof);
  gBoard.position.set(0, 8.8, 0);
  const gTrim = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.48, 22.4), matNeonAmber);
  gTrim.position.set(-0.08, 8.8, 0);
  gantry.add(gPostL, gPostR, gBoard, gTrim);
  scene.add(gantry);

  // 10. Animated Low-Poly Rescue Helicopter hovering over Winner's Circle helipad
  const rescueChopper = new THREE.Group();
  rescueChopper.position.set(0, 18.5, 0);
  const heliBodyMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.42, metalness: 0.3 });
  const heliDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.5 });
  const heliGlassMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15, metalness: 0.7 });
  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(6.8, 2.2, 2.6), heliBodyMat);
  const noseGlass = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.3, 2.3), heliGlassMat);
  noseGlass.position.set(3.2, 0.2, 0);
  const tailBoom = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.85, 0.85), heliBodyMat);
  tailBoom.position.set(-6.0, 0.5, 0);
  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 0.35), matNeonAmber);
  tailFin.position.set(-8.8, 1.2, 0);
  const skidL = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.22, 0.28), heliDarkMat);
  skidL.position.set(0, -1.6, -1.2);
  const skidR = skidL.clone();
  skidR.position.z = 1.2;

  const mainRotor = new THREE.Group();
  mainRotor.position.set(0.2, 1.6, 0);
  const bladeA = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.14, 0.55), heliDarkMat);
  const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 11.6), heliDarkMat);
  mainRotor.add(bladeA, bladeB);

  const tailRotor = new THREE.Group();
  tailRotor.position.set(-9.0, 1.4, 0.45);
  const tBlade = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.26, 0.12), heliDarkMat);
  tailRotor.add(tBlade);

  rescueChopper.add(fuselage, noseGlass, tailBoom, tailFin, skidL, skidR, mainRotor, tailRotor);
  rescueChopper.userData = { mainRotor, tailRotor, baseY: 18.5 };
  helipadGroup.add(rescueChopper);

  return {
    colliders,
    lootItems,
    worldVehicles,
    servicePads,
    extractionPos,
    rescueBeam,
    rescueChopper,
    checkpoints,
    roadMat,
    spawnDropCrate(partId, x, z) {
      const item = {
        uid: `drop_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
        partId,
        x,
        y: getTerrainHeight(x, z) + 0.75,
        z,
      };
      lootItems.push(item);
      createLootMesh(item);
    },
  };
}
