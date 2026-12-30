import * as THREE from "../vendor/three.module.min.js";
import { createVehicleMesh } from "./vehicles.js";
import { getMainHighwayZ, getTerrainHeight, mulberry32, POI_LIST, STARTER_GARAGE_POS } from "./world.js";
import { STORM_PHASES } from "./raceMath.js";

export class StormController {
  constructor(scene, seed) {
    const rand = mulberry32(seed + 77);
    // Keep late storm pressure biased toward the highway corridor & Winner's Circle
    this.targetCenter = {
      x: 520 + (rand() - 0.5) * 420,
      z: getMainHighwayZ(520) + (rand() - 0.5) * 280,
    };
    this.center = { x: 0, z: 0 };
    this.radius = 2150;
    this.phaseIndex = 0;
    this.phaseElapsed = 0;
    this.startRadius = 2150;

    const wallGeo = new THREE.CylinderGeometry(1, 1, 320, 48, 1, true);
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0x9333ea,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.wallMesh = new THREE.Mesh(wallGeo, wallMat);
    this.wallMesh.position.y = 125;
    this.wallMesh.scale.set(this.radius, 1, this.radius);
    scene.add(this.wallMesh);

    const rimGeo = new THREE.RingGeometry(0.988, 1.008, 64);
    rimGeo.rotateX(-Math.PI / 2);
    this.groundRing = new THREE.Mesh(
      rimGeo,
      new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide })
    );
    this.groundRing.position.y = 2.0;
    this.groundRing.scale.set(this.radius, this.radius, 1);
    scene.add(this.groundRing);
  }

  update(dt) {
    const phase = STORM_PHASES[this.phaseIndex];
    this.phaseElapsed += dt;
    this.wallMesh.rotation.y += dt * 0.06;

    if (this.phaseIndex > 0) {
      const t = Math.min(1, this.phaseElapsed / phase.duration);
      this.radius = THREE.MathUtils.lerp(this.startRadius, phase.targetRadius, t);
      this.center.x = THREE.MathUtils.lerp(0, this.targetCenter.x, this.phaseIndex / 4);
      this.center.z = THREE.MathUtils.lerp(0, this.targetCenter.z, this.phaseIndex / 4);
    }

    if (this.phaseElapsed >= phase.duration && this.phaseIndex < STORM_PHASES.length - 1) {
      this.phaseIndex++;
      this.phaseElapsed = 0;
      this.startRadius = this.radius;
    }

    this.wallMesh.position.x = this.center.x;
    this.wallMesh.position.z = this.center.z;
    this.wallMesh.scale.set(this.radius, 1, this.radius);

    this.groundRing.position.x = this.center.x;
    this.groundRing.position.z = this.center.z;
    this.groundRing.scale.set(this.radius, this.radius, 1);
  }

  getTimeRemaining() {
    const phase = STORM_PHASES[this.phaseIndex];
    return Math.max(0, Math.ceil(phase.duration - this.phaseElapsed));
  }

  getPhaseLabel() {
    return STORM_PHASES[this.phaseIndex].label;
  }

  getDps() {
    return STORM_PHASES[this.phaseIndex].dps;
  }

  isOutside(x, z) {
    return Math.hypot(x - this.center.x, z - this.center.z) > this.radius;
  }

  distanceInside(x, z) {
    return this.radius - Math.hypot(x - this.center.x, z - this.center.z);
  }
}

export class AiScavengerManager {
  constructor(scene, seed, count = 24, extractionPos = null, colliders = []) {
    this.scene = scene;
    this.rand = mulberry32(seed + 911);
    this.bots = [];
    this.extractionPos = extractionPos || { x: 1950, z: getMainHighwayZ(1950) + 14, radius: 14.0 };
    this.colliders = colliders || [];
    this.finishedOrder = [];

    const names = [
      "DieselDan",
      "ApexValkyrie",
      "RustKing",
      "GravelGhost",
      "TurboKid",
      "SandViper",
      "WrenchWolf",
      "BajaBull",
      "OctaneMae",
      "DustRunner",
      "CanyonHawk",
      "PecosPete",
      "TorqueTessa",
      "CalicheCarl",
      "BlowerBob",
      "MesquiteMina",
      "ScrapyardSam",
      "DuneDuke",
      "RedlineRita",
      "AxelFury",
      "NitroNora",
      "GasketGus",
      "SparkySal",
      "SlickSid",
    ];
    const chassisPool = [
      "starter_truck",
      "ranger_raptor",
      "bronco_raptor",
      "wrx_rally",
      "challenger_widebody",
      "dakar_coupe",
      "cargo_van",
      "desert_buggy",
    ];

    // Stage rivals fairly near the west/mid corridor so everyone races east toward the Winner's Circle
    const westStagingPois = POI_LIST.filter((p) => p.x < 350 && p.id !== "starter_garage");

    for (let i = 0; i < count; i++) {
      let sx;
      let sz;
      if (i < 12) {
        // Two-column staggered highway grid pack starting just east of Starter Garage #01 on FM-170
        const row = Math.floor(i / 2);
        sx = STARTER_GARAGE_POS.x + 82 + row * 24 + (this.rand() - 0.5) * 9;
        const lane = i % 2 === 0 ? -4.2 : 4.2;
        sz = getMainHighwayZ(sx) + lane;
      } else {
        const poi = westStagingPois[i % westStagingPois.length] || POI_LIST[1];
        const ring = Math.floor((i - 12) / Math.max(1, westStagingPois.length));
        const angle = (i / Math.max(1, count - 12)) * Math.PI * 2;
        const radius = 26 + ring * 10;
        sx = Math.min(-160, poi.x + Math.cos(angle) * radius);
        sz = poi.z + Math.sin(angle) * radius;
      }

      const chassisType = chassisPool[i % chassisPool.length];
      const rig = createVehicleMesh(chassisType, { stripped: false });
      rig.setTireTier(i % 3 === 0 ? 2 : 1, true);
      const sy = getTerrainHeight(sx, sz);
      rig.root.position.set(sx, sy, sz);
      scene.add(rig.root);

      const detourPoi = i % 3 === 1 && westStagingPois.length > 0
        ? westStagingPois[i % westStagingPois.length]
        : null;

      // Balanced 3-wave pacing (Vanguard / Mid-Pack / Scavengers) so 25-car packs stay competitive
      const prepTimer =
        i < 6
          ? 12 + (i % 3) * 3 + this.rand() * 5
          : i < 16
          ? 18 + (i % 4) * 4 + this.rand() * 7
          : 24 + (i % 4) * 4 + this.rand() * 8;
      const paceFactor =
        i < 6
          ? 0.78 + this.rand() * 0.16
          : i < 16
          ? 0.74 + this.rand() * 0.16
          : 0.71 + this.rand() * 0.16;

      this.bots.push({
        id: `ai_${i}`,
        callsign: names[i % names.length],
        type: chassisType,
        rig,
        x: sx,
        y: sy,
        z: sz,
        yaw: Math.PI * 0.5, // Facing east down FM-170
        speed: 0,
        vx: 0,
        vz: 0,
        hp: rig.spec.maxHp,
        maxHp: rig.spec.maxHp,
        alive: true,
        finished: false,
        finishPlace: 0,
        // Stagger launch so player finishes wrenching starter truck & joins an active pack
        prepTimer,
        partsLevel: 1 + Math.floor(this.rand() * 3),
        strategy: detourPoi ? "pitstop" : "race",
        detourTarget: detourPoi ? { x: detourPoi.x, z: detourPoi.z } : null,
        detourTimer: detourPoi ? 15 + this.rand() * 11 : 0,
        laneOffset: (i % 3 - 1) * 3.8 + (this.rand() - 0.5) * 1.4,
        paceFactor,
        targetX: sx + 120,
        targetZ: getMainHighwayZ(sx + 120),
        retargetTimer: 0,
        wheelSpin: 0,
      });
    }
  }

  _resolveBotColliders(bot, radius = 1.85) {
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const dx = bot.x - c.x;
      const dz = bot.z - c.z;
      const ox = c.hw + radius - Math.abs(dx);
      const oz = c.hd + radius - Math.abs(dz);
      if (ox > 0 && oz > 0) {
        if (ox < oz) {
          bot.x += dx >= 0 ? ox : -ox;
        } else {
          bot.z += dz >= 0 ? oz : -oz;
        }
        bot.speed *= 0.6;
        return true;
      }
    }
    return false;
  }

  getStandings(playerEntity) {
    const ext = this.extractionPos;
    const entries = [];

    if (playerEntity) {
      entries.push({
        id: "player",
        callsign: "YOU",
        isPlayer: true,
        alive: true,
        finished: false,
        finishPlace: 0,
        distToFinish: Math.hypot(ext.x - playerEntity.x, ext.z - playerEntity.z),
      });
    }

    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (!b.alive && !b.finished) continue;
      entries.push({
        id: b.id,
        callsign: b.callsign,
        isPlayer: false,
        alive: b.alive,
        finished: b.finished,
        finishPlace: b.finishPlace,
        distToFinish: b.finished ? 0 : Math.hypot(ext.x - b.x, ext.z - b.z),
      });
    }

    entries.sort((a, b) => {
      if (a.finished && b.finished) return a.finishPlace - b.finishPlace;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return a.distToFinish - b.distToFinish;
    });

    const playerIdx = entries.findIndex((e) => e.isPlayer);
    const leader = entries[0] || null;
    const playerEntry = playerIdx >= 0 ? entries[playerIdx] : null;
    return {
      rank: playerIdx >= 0 ? playerIdx + 1 : entries.length,
      total: entries.length,
      leader,
      playerDist: playerEntry ? playerEntry.distToFinish : 0,
      gapToLeader: playerEntry && leader ? Math.max(0, playerEntry.distToFinish - leader.distToFinish) : 0,
      finishedCount: this.finishedOrder.length,
      entries,
    };
  }

  update(dt, storm, playerCar, onBotWrecked, onBotFinished) {
    const ext = this.extractionPos;
    const playerDist = playerCar ? Math.hypot(ext.x - playerCar.x, ext.z - playerCar.z) : 9999;

    // Gentle bot-to-bot separation so racers pack cleanly instead of overlapping
    for (let i = 0; i < this.bots.length; i++) {
      const a = this.bots[i];
      if (!a.alive || a.finished) continue;
      for (let j = i + 1; j < this.bots.length; j++) {
        const b = this.bots[j];
        if (!b.alive || b.finished) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01 && d < 3.4) {
          const nx = dx / d;
          const nz = dz / d;
          const push = (3.4 - d) * 0.5;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
        }
      }
    }

    this.bots.forEach((bot) => {
      if (!bot.alive || bot.finished) return;

      if (bot.prepTimer > 0) {
        bot.prepTimer -= dt;
        return;
      }

      // Check Winner's Circle extraction finish
      const distToExt = Math.hypot(ext.x - bot.x, ext.z - bot.z);
      if (distToExt < ext.radius) {
        bot.finished = true;
        bot.finishPlace = this.finishedOrder.length + 1;
        this.finishedOrder.push(bot);
        bot.speed = 0;
        bot.rig.root.visible = false;
        if (onBotFinished) onBotFinished(bot, bot.finishPlace);
        return;
      }

      // Pit-stop upgrade detour phase (early race variety)
      if (bot.strategy === "pitstop" && bot.detourTarget) {
        bot.detourTimer -= dt;
        const dDetour = Math.hypot(bot.detourTarget.x - bot.x, bot.detourTarget.z - bot.z);
        if (dDetour < 34 || bot.detourTimer <= 0 || storm.isOutside(bot.x, bot.z)) {
          bot.strategy = "race";
          bot.partsLevel = Math.min(4, bot.partsLevel + 1);
          bot.paceFactor = Math.min(1.02, bot.paceFactor + 0.08);
          bot.detourTarget = null;
        } else {
          bot.targetX = bot.detourTarget.x;
          bot.targetZ = bot.detourTarget.z;
        }
      }

      if (bot.strategy === "race") {
        bot.retargetTimer -= dt;
        if (bot.retargetTimer <= 0) {
          bot.retargetTimer = 0.65;
          if (distToExt < 230 || bot.x > ext.x - 140) {
            // Final dash straight into the Winner's Circle helipad!
            bot.targetX = ext.x;
            bot.targetZ = ext.z;
          } else {
            // Follow curved FM-170 eastbound highway spline toward the extraction point
            const lookAheadX = Math.min(ext.x, Math.max(bot.x + 115, -1650));
            bot.targetX = lookAheadX;
            bot.targetZ = getMainHighwayZ(lookAheadX) + bot.laneOffset;
          }
        }
      }

      // Storm urgency: apply DPS outside the ring and steer harder inward/eastward
      if (storm.isOutside(bot.x, bot.z)) {
        bot.hp -= storm.getDps() * 0.45 * dt;
        const safeX = THREE.MathUtils.lerp(bot.targetX, storm.center.x, 0.35);
        const safeZ = THREE.MathUtils.lerp(bot.targetZ, storm.center.z, 0.35);
        bot.targetX = safeX;
        bot.targetZ = safeZ;
      }

      const dx = bot.targetX - bot.x;
      const dz = bot.targetZ - bot.z;
      const desiredYaw = Math.atan2(dx, dz);
      let diff = desiredYaw - bot.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;

      const steer = Math.max(-1, Math.min(1, diff * 1.95));
      bot.yaw += steer * bot.rig.spec.turnRate * 0.92 * dt;

      // Subtle rubber-banding so packs remain exciting without unfair teleporting
      let rubberBand = 1.0;
      if (playerCar) {
        if (distToExt < playerDist - 420) rubberBand = 0.8;
        else if (distToExt > playerDist + 520) rubberBand = 1.12;
      }

      const turnBrake = Math.abs(diff) > 0.65;
      const targetSpeed = bot.rig.spec.baseMaxSpeed * bot.paceFactor * rubberBand * (turnBrake ? 0.56 : 0.84);
      bot.speed = THREE.MathUtils.lerp(bot.speed, targetSpeed, dt * (turnBrake ? 2.4 : 1.25));

      const vx = Math.sin(bot.yaw) * bot.speed;
      const vz = Math.cos(bot.yaw) * bot.speed;
      bot.vx = vx;
      bot.vz = vz;
      bot.x = THREE.MathUtils.clamp(bot.x + vx * dt, -2280, 2280);
      bot.z = THREE.MathUtils.clamp(bot.z + vz * dt, -2280, 2280);
      const hitBuilding = this._resolveBotColliders(bot, 1.85);
      if (hitBuilding) {
        const dodgeDir = bot.laneOffset >= 0 ? 1 : -1;
        bot.yaw += dodgeDir * 0.65 * dt;
      }

      const fwdX = Math.sin(bot.yaw);
      const fwdZ = Math.cos(bot.yaw);
      const frontY = getTerrainHeight(bot.x + fwdX * 1.5, bot.z + fwdZ * 1.5);
      const rearY = getTerrainHeight(bot.x - fwdX * 1.5, bot.z - fwdZ * 1.5);
      bot.y = (frontY + rearY) * 0.5;

      bot.rig.root.position.set(bot.x, bot.y, bot.z);
      bot.rig.root.rotation.y = bot.yaw;
      bot.rig.chassisGroup.rotation.x = Math.atan2(rearY - frontY, 3.0);
      bot.rig.chassisGroup.rotation.z = THREE.MathUtils.lerp(bot.rig.chassisGroup.rotation.z, steer * 0.05, dt * 6);
      if (bot.rig.setLights) {
        const nearPlayer = !playerCar || Math.hypot(bot.x - playerCar.x, bot.z - playerCar.z) < 220;
        bot.rig.setLights({ braking: turnBrake, reversing: false, headlightsOn: nearPlayer });
      }

      bot.wheelSpin += (bot.speed / bot.rig.spec.wheelRadius) * dt;
      bot.rig.wheelPivots.forEach((p, idx) => {
        if (idx < 2) p.rotation.y = steer * 0.32;
        if (bot.rig.wheelMeshes[idx]) bot.rig.wheelMeshes[idx].rotation.x = bot.wheelSpin;
      });

      if (bot.hp <= 0) {
        bot.alive = false;
        bot.rig.root.visible = false;
        if (onBotWrecked) onBotWrecked(bot, false);
      }
    });
  }
}
