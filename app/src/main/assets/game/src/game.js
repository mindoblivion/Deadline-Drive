import "./bootTelemetry.js"; // must stay first: forwards JS errors during module evaluation
import * as THREE from "../vendor/three.module.min.js";
import { SoundEngine } from "./audio.js";
import { canAttachToSocket, createPartInstance, PART_CATALOG, PART_SLOTS, UNIVERSAL_SOCKETS } from "./parts.js";
import { createVehicleMesh, VEHICLE_SPECS } from "./vehicles.js";
import {
  createWorld,
  getMainHighwayZ,
  getSpurHighwayX,
  getTerrainHeight,
  isOnRoad,
  POI_LIST,
  STARTER_GARAGE_POS,
} from "./world.js";
import { AiScavengerManager, StormController } from "./storm.js";
import { DynamicSkyWeather } from "./skyWeather.js";
import { computeScaledGridConfig, computeTuningModifiers } from "./raceMath.js";
import { PerfMonitor } from "./perfMonitor.js";
import { clampSettingsToQualityLevel } from "./perfMath.js";
import { FunnelTracker } from "./telemetry.js";
import {
  createRemoteTrack,
  createSendGate,
  isTrackStale,
  pushSnapshotSmooth,
  sampleAt,
  smoothVisual,
  stepSendGate,
} from "./netSync.js";

const DEFAULT_SETTINGS = {
  steeringMode: "normal", // "assisted" | "normal" | "simulation"
  absEnabled: true,
  tcsEnabled: true,
  stmEnabled: true,
  steeringSensitivity: 1.0,
  cameraSensitivity: 1.0,
  steeringAssist: 0.45,
  autoRecenterCamera: true,
  invertLookY: false,
  swapDrivingControls: false,
  hapticsEnabled: true,
  weatherMode: "dynamic", // "dynamic" | "clear" | "sunset" | "rain"
  pixelRatioCap: 1.35,
  drawDistanceMode: "far",
  particleQuality: "high",
  targetFps: 60,
  showFpsCounter: false,
  perfOverlay: false, // dev overlay (also toggled by 5 taps on the storm/status pill)
  adaptiveQuality: true, // step quality down on sustained < 28 FPS
  masterVolume: 0.85,
  engineVolume: 0.8,
  sfxVolume: 0.9,
  muteAll: false,
  speedUnit: "MPH",
  largeMinimap: false,
  showMechanicalHints: true,
  activeDailyModifier: "standard",
  onboardingCompleted: false,
};

function disposeObjectTree(root) {
  if (!root) return;
  const disposedGeos = new Set();
  const disposedMats = new Set();
  const disposeMaterial = (mat) => {
    if (!mat || disposedMats.has(mat) || (mat.userData && mat.userData.shared)) return;
    disposedMats.add(mat);
    ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "bumpMap"].forEach((key) => {
      if (mat[key] && typeof mat[key].dispose === "function") {
        mat[key].dispose();
      }
    });
    if (typeof mat.dispose === "function") mat.dispose();
  };
  root.traverse((obj) => {
    if (obj.geometry && !disposedGeos.has(obj.geometry) && typeof obj.geometry.dispose === "function") {
      disposedGeos.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (Array.isArray(obj.material)) {
      obj.material.forEach(disposeMaterial);
    } else if (obj.material) {
      disposeMaterial(obj.material);
    }
  });
}

class RustbeltGame {
  constructor() {
    this.canvas = document.getElementById("gl-canvas");
    this.minimap = document.getElementById("minimap-canvas");
    this.miniCtx = this.minimap.getContext("2d");
    this.sound = new SoundEngine();
    this.settings = { ...DEFAULT_SETTINGS };

    this.matchConfig = {
      lobbyId: "local_practice",
      seed: 424242,
      playerUid: "local_player",
      callsign: "Driver",
      humanCount: 1,
    };

    this.mode = "on_foot"; // "on_foot" | "driving" | "showroom"
    this.matchEnded = false;
    this.partsInstalledCount = 0;
    this.takedowns = 0;
    this.carriedPartId = null;
    this.nearbyLoot = null;
    this.nearbyVehicle = null;
    this.syncAccumulator = 0;

    // Input state
    this.moveVec = { x: 0, y: 0 };
    this.driveInput = { left: false, right: false, gas: false, brake: false, nitro: false };
    this.cameraYaw = 0; // Looking North (-Z) straight through starter garage bay onto FM-170 highway
    this.cameraPitch = 0.28;
    this.lookDragActive = false;
    this._thunderAudioCooldown = 0;
    this._pitStopAudioAccum = 0;
    this._pitStopAlertCooldown = 0;

    // Showroom state
    this.showroomGroup = null;
    this.showroomTurntable = null;
    this.showroomVehicleRig = null;
    this.showroomVehicleType = "ranger_raptor";
    this.showroomBuildState = "stock";
    this.showroomZoom = 1.0;
    this.showroomPanelsOpen = false;
    this.showroomLivery = "stock";
    this.showroomRimStyle = "stock_steel";
    this.showroomDecal = "none";

    // Universal rig interaction: raycaster, single real SpotLight, headlights & Hold-to-Detach
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.playerSpotLight = new THREE.SpotLight(0xfff4d6, 0, 56, Math.PI * 0.24, 0.5, 1.35);
    this.playerSpotLight.castShadow = false;
    this.headlightsOverride = null; // null = auto dusk/rain, true/false = long-press override
    this.inspectedSocket = null; // { veh, socket }
    this.droppedPartPhysics = [];
    this.carriedPartInstance = null;

    this.paused = false;
    this.contextLost = false;
    this._rafId = 0;
    this._lastFrameTime = performance.now();
    this._dustAccum = 0;
    this.cameraShake = 0;
    this.matchElapsed = 0;
    this.topSpeedMps = 0;
    this.crossedCheckpoints = 0;
    this.botFinishers = [];
    this.lastStandings = null;
    this.pitStopsUsed = 0;
    this._inPitStopLastFrame = false;
    this.steeringSliderActive = false;
    this.steerModeInput = "buttons"; // "buttons" | "slider" | "tilt"
    this.steerSliderValue = 0;
    this.tiltSteerValue = 0;
    this._tiltListenerBound = false;
    this._onDeviceOrientation = null;
    this.lookBackActive = false;
    this.hitStopTimer = 0;
    this.crankAnimTimer = 0;
    this._launchCountdown = 0;
    this._lastCountdownBeep = 4;
    this._didLaunchCountdown = false;
    this.isDrafting = false;
    this.lastGear = 1;
    this.shiftFlashTimer = 0;
    this.airTime = 0;
    this.startDistanceToFinish = 1950;
    this._smokeAccum = 0;
    this._skidAccum = 0;

    this.audioFocusMuted = false;
    this._wasBoosting = false;
    this._blowoffCooldown = 0;
    this.remoteWinner = null;
    this.diagnostics = { jsErrors: 0, contextLosses: 0, restoredCount: 0, lastError: "" };
    this._onboardingDismissed = (() => {
      try {
        return localStorage.getItem("rustbelt_onboarding_done") === "1";
      } catch {
        return false;
      }
    })();
    this._noNitroAlertCooldown = 0;

    // FPS telemetry
    this._fpsFrames = 0;
    this._fpsLastReport = performance.now();

    this.remotePlayers = new Map(); // uid -> { rig, targetX, targetY, targetZ, targetYaw, x, y, z, yaw, chassisType, alive, callsign }
    this.flyAnims = [];

    // Telemetry: funnel analytics + perf monitor (see telemetry.js / perfMonitor.js)
    this.funnel = new FunnelTracker();
    this.perf = null;
    this._qualityLevel = 0;

    this._initScene();
    this._bindControls();
    this._initPerfMonitor();
    this._startLoop();
  }

  _initPerfMonitor() {
    this.perf = new PerfMonitor({
      getRenderer: () => this.renderer,
      getVehicleCount: () => this._countActiveVehicles(),
      getContext: () => ({
        mode: this.mode,
        track: this.settings.selectedTrack || "highway_sprint",
        humans: this.matchConfig.humanCount || 1,
        elapsed_s: Math.round(this.matchElapsed || 0),
      }),
      adaptiveEnabled: () => this.settings.adaptiveQuality !== false && this.mode !== "showroom",
      onQualityStep: (level) => {
        this._qualityLevel = level;
        this.applySettings({});
      },
    });
    this.perf.bindTapToggle(document.getElementById("storm-pill"));
    if (this.settings.perfOverlay || this.perf.overlayVisible) this.perf.setOverlayVisible(true, false);
  }

  _countActiveVehicles() {
    let n = this.activeVehicle ? 1 : 0;
    if (this.aiManager && Array.isArray(this.aiManager.bots)) {
      for (const b of this.aiManager.bots) if (b.alive && !b.finished) n++;
    }
    if (this.remotePlayers) {
      for (const rp of this.remotePlayers.values()) if (rp.alive !== false) n++;
    }
    return n;
  }

  _funnelElapsed() {
    return Math.round(this.matchElapsed || 0);
  }

  /** Called by Kotlin right before it tears the WebView down (exit dialog / back). */
  notifyLeaving(trigger = "exit_dialog") {
    if (this.funnel) this.funnel.abandon(trigger, this._funnelElapsed());
    if (this.perf && !this.matchEnded) this.perf.sendSummary("leave");
    return true;
  }

  _reportDiagnostics(event, detail = "") {
    try {
      if (window.AndroidBridge && window.AndroidBridge.reportDiagnostics) {
        window.AndroidBridge.reportDiagnostics(
          JSON.stringify({
            event,
            detail: String(detail || "").slice(0, 220),
            mode: this.mode,
            ...this.diagnostics,
          })
        );
      }
    } catch {
      // ignore bridge errors during shutdown
    }
  }

  _initScene() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.pixelRatioCap, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdfd3be);
    this.scene.fog = new THREE.FogExp2(0xdfd3be, 0.00046);

    // Far plane stays >= 4200 so the 3600m atmospheric sky dome never clips
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.25, 4200);

    // Dynamic Rayleigh/Mie sky dome, sun, PMREM reflections & monsoon weather
    this.skyWeather = new DynamicSkyWeather(this.scene, this.renderer);

    this._onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener("resize", this._onResize);

    // Graceful WebGL context-loss / restoration recovery + runtime diagnostics
    this._onWindowError = (ev) => {
      this.diagnostics.jsErrors++;
      this.diagnostics.lastError = ev && ev.message ? ev.message : "Script error";
      this._reportDiagnostics("js_error", this.diagnostics.lastError);
    };
    this._onUnhandledRejection = (ev) => {
      this.diagnostics.jsErrors++;
      const reason = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : "Unhandled rejection";
      this.diagnostics.lastError = reason;
      this._reportDiagnostics("promise_rejection", reason);
    };
    window.addEventListener("error", this._onWindowError);
    window.addEventListener("unhandledrejection", this._onUnhandledRejection);

    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.diagnostics.contextLosses++;
      this.sound.updateEngine(false, 0, 0);
      this.sound.updateSurfaceAudio(false, 0, 0, false);
      this.sound.updateWeatherAudio(0, false);
      if (this.sound.updateChopperAudio) this.sound.updateChopperAudio(false, 9999);
      document.getElementById("context-lost-overlay")?.classList.remove("hidden");
      this._reportDiagnostics("webgl_context_lost");
    };
    this._onContextRestored = () => {
      this.contextLost = false;
      this.diagnostics.restoredCount++;
      this._lastFrameTime = performance.now();
      document.getElementById("context-lost-overlay")?.classList.add("hidden");
      if (this.skyWeather && typeof this.skyWeather._bakeEnvironment === "function") {
        this.skyWeather._bakeEnvironment();
      }
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this._reportDiagnostics("webgl_context_restored");
      if (this.perf) this.perf.markDiscontinuity();
    };
    this.canvas.addEventListener("webglcontextlost", this._onContextLost, false);
    this.canvas.addEventListener("webglcontextrestored", this._onContextRestored, false);

    const params = new URLSearchParams(window.location.search);
    if (params.get("mode") === "showroom") {
      const initialVeh = params.get("vehicle") || "ranger_raptor";
      const initialBuild = params.get("build") || "stock";
      this.enterShowroom(initialVeh, initialBuild);
    } else {
      this._setupWorld(this.matchConfig.seed);
    }

    this.applySettings(this.settings);
  }

  _setupWorld(seed) {
    // Clear previous world objects & GPU buffers on re-init
    if (this.activeVehicle && this.activeVehicle.rig && this.activeVehicle.rig.detachCenterSpotLight) {
      this.activeVehicle.rig.detachCenterSpotLight();
    }
    this.remotePlayers.clear();
    this._netSendGate = null;
    if (this.worldGroup) {
      this.scene.remove(this.worldGroup);
      disposeObjectTree(this.worldGroup);
    }
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.world = createWorld(this.worldGroup, seed, maxAniso);
    this.storm = new StormController(this.worldGroup, seed);

    const { botCount } = computeScaledGridConfig(this.matchConfig.humanCount || 1, 25);
    this.aiManager = new AiScavengerManager(
      this.worldGroup,
      seed,
      botCount,
      this.world.extractionPos,
      this.world.colliders
    );

    // Build Starter Truck on jack stands inside Starter Garage #01
    const gx = STARTER_GARAGE_POS.x;
    const gz = STARTER_GARAGE_POS.z;
    const gy = getTerrainHeight(gx, gz);

    const starterRig = createVehicleMesh("starter_truck", { stripped: true });
    starterRig.root.position.set(gx, gy, gz);
    starterRig.root.rotation.y = Math.PI; // Facing -Z straight out open garage bay onto FM-170 highway
    starterRig.togglePivot("Hood_Pivot", true);
    starterRig.togglePivot("Trunk_Pivot", true);
    this.worldGroup.add(starterRig.root);

    this.starterVehicle = {
      id: "starter_truck_bay",
      type: "starter_truck",
      rig: starterRig,
      x: gx,
      y: gy,
      z: gz,
      yaw: Math.PI,
      vx: 0,
      vz: 0,
      yawRate: 0,
      speed: 0,
      steerAngle: 0,
      wheelSpin: 0,
      rpm: 900,
      gear: 1,
      absActive: false,
      tcsActive: false,
      stmActive: false,
      hp: starterRig.spec.maxHp,
      maxHp: starterRig.spec.maxHp,
      fuel: 0,
      nitro: 100,
      maxNitro: 100,
      starterChecklist: {
        battery: false,
        ignition: false,
        wheels: false,
        fuel: false,
      },
      mods: {
        tireTier: 0,
        suspTier: 0,
        engineTier: 0,
        armorTier: 0,
        offroadGrip: 0,
        maxSpeedBonus: 0,
        accelBonus: 0,
        clearanceBonus: 0,
        handlingBonus: 0,
        ramBonus: 0,
        nitroBonus: 0,
      },
      occupied: false,
    };
    this.world.worldVehicles.unshift(this.starterVehicle);
    this.activeVehicle = null;
    this.playerOwnedVehicle = this.starterVehicle;

    // On-foot Mechanic Avatar
    this.playerAvatar = this._createMechanicMesh();
    this.playerPos = { x: gx - 2.2, y: gy, z: gz + 4.0 };
    this.playerYaw = Math.PI;
    this.cameraYaw = 0;
    this.playerAvatar.position.set(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    this.worldGroup.add(this.playerAvatar);

    // Lightweight InstancedMesh Dust Particle Pool (48 spheres)
    const dustGeo = new THREE.SphereGeometry(0.28, 5, 5);
    const dustMat = new THREE.MeshBasicMaterial({ color: 0xd6b084, transparent: true, opacity: 0.45 });
    this.dustInst = new THREE.InstancedMesh(dustGeo, dustMat, 48);
    this.dustParticles = Array.from({ length: 48 }, () => ({ active: false, life: 0, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0 }));
    this.dustIdx = 0;
    this.worldGroup.add(this.dustInst);

    // Lightweight InstancedMesh Collision Spark Pool (32 sparks)
    const sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 0.38);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, 32);
    this.sparkParticles = Array.from({ length: 32 }, () => ({ active: false, life: 0, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0 }));
    this.sparkIdx = 0;
    this.worldGroup.add(this.sparkInst);

    // Pooled InstancedMesh Hood Damage Smoke (32 puffs)
    const smokeGeo = new THREE.SphereGeometry(0.36, 5, 5);
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.55 });
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, 32);
    this.smokeParticles = Array.from({ length: 32 }, () => ({ active: false, life: 0, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0 }));
    this.smokeIdx = 0;
    this.worldGroup.add(this.smokeInst);

    // Pooled InstancedMesh Wreck Debris Chunks (36 boxes)
    const debrisGeo = new THREE.BoxGeometry(0.28, 0.14, 0.34);
    const debrisMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.5 });
    this.debrisInst = new THREE.InstancedMesh(debrisGeo, debrisMat, 36);
    this.debrisParticles = Array.from({ length: 36 }, () => ({
      active: false, life: 0, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, vrx: 0, vry: 0, groundY: 0,
    }));
    this.debrisIdx = 0;
    this.worldGroup.add(this.debrisInst);

    // Pooled InstancedMesh Skid Marks / Dirt Ruts (140 flat quads)
    const skidGeo = new THREE.PlaneGeometry(0.34, 1.15);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({ color: 0x111317, transparent: true, opacity: 0.42, depthWrite: false });
    this.skidInst = new THREE.InstancedMesh(skidGeo, skidMat, 140);
    this.skidMarks = Array.from({ length: 140 }, () => ({ active: false, life: 0, x: 0, y: -50, z: 0, yaw: 0 }));
    this.skidIdx = 0;
    this.worldGroup.add(this.skidInst);

    // Pooled InstancedMesh Off-Road Dirt Tire Ruts (180 soft brown caliche quads)
    const rutGeo = new THREE.PlaneGeometry(0.42, 1.25);
    rutGeo.rotateX(-Math.PI / 2);
    const rutMat = new THREE.MeshBasicMaterial({ color: 0x5c422c, transparent: true, opacity: 0.34, depthWrite: false });
    this.rutInst = new THREE.InstancedMesh(rutGeo, rutMat, 180);
    this.dirtRuts = Array.from({ length: 180 }, () => ({ active: false, life: 0, x: 0, y: -50, z: 0, yaw: 0 }));
    this.rutIdx = 0;
    this.worldGroup.add(this.rutInst);

    // Translucent PB Ghost Replay Car (only visible when a previous personal best exists for this track)
    this._ghostMesh = new THREE.Group();
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const ghostBody = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.85, 4.3), ghostMat);
    ghostBody.position.y = 0.72;
    const ghostCab = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.58, 2.0), ghostMat);
    ghostCab.position.set(0, 1.38, -0.25);
    this._ghostMesh.add(ghostBody, ghostCab);
    this._ghostMesh.visible = false;
    this.worldGroup.add(this._ghostMesh);

    // Diegetic 3D Directional Guide Arrow floating above active car
    this.guideArrow = new THREE.Group();
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.9 });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 1.15), arrowMat);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.95, 4), arrowMat);
    head.rotation.x = Math.PI / 2;
    head.position.z = 0.92;
    this.guideArrow.add(shaft, head);
    this.guideArrow.visible = false;
    this.worldGroup.add(this.guideArrow);

    // Twin additive Exhaust Flame cones (attached lazily to active vehicle)
    const flameGeo = new THREE.ConeGeometry(0.14, 0.95, 6);
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.exhaustFlameL = new THREE.Mesh(flameGeo, flameMat);
    this.exhaustFlameR = new THREE.Mesh(flameGeo, flameMat.clone());
    this.exhaustFlameL.visible = false;
    this.exhaustFlameR.visible = false;
    this.worldGroup.add(this.exhaustFlameL, this.exhaustFlameR);

    this.mode = "on_foot";
    this.matchEnded = false;
    if (this.funnel) {
      this.funnel.beginMatch({ track: this.settings.selectedTrack || "highway_sprint", humanCount: this.matchConfig.humanCount || 1, seed });
    }
    if (this.perf) this.perf.beginMatch();
    this.partsInstalledCount = 0;
    this.takedowns = 0;
    this.carriedPartId = null;
    this.matchElapsed = 0;
    this.topSpeedMps = 0;
    this.crossedCheckpoints = 0;
    this.botFinishers = [];
    this.lastStandings = null;
    this.pitStopsUsed = 0;
    this._inPitStopLastFrame = false;
    this.hitStopTimer = 0;
    this.crankAnimTimer = 0;
    this._launchCountdown = 0;
    this._lastCountdownBeep = 4;
    this._didLaunchCountdown = false;
    document.getElementById("countdown-overlay")?.classList.add("hidden");
    this.isDrafting = false;
    this.lastGear = 1;
    this.shiftFlashTimer = 0;
    this.airTime = 0;
    this.cameraShake = 0;
    this._dustAccum = 0;
    this._smokeAccum = 0;
    this._skidAccum = 0;
    this._rutAccum = 0;
    this._ghostRecord = [];
    this._ghostRecordAccum = 0;
    this._ghostPlayback = this._loadGhostForTrack(this.settings.selectedTrack || "highway_sprint");
    if (this._ghostMesh) this._ghostMesh.visible = false;
    if (this.world && this.world.extractionPos) {
      this.startDistanceToFinish = Math.max(200, Math.hypot(this.world.extractionPos.x - gx, this.world.extractionPos.z - gz));
    }
    this.droppedPartPhysics = [];
    this.flyAnims = [];
    this.inspectedSocket = null;
    this.carriedPartInstance = null;
    this.headlightsOverride = null;
    this._wasBoosting = false;
    this._blowoffCooldown = 0;
    this.remoteWinner = null;
    if (this.camera) {
      this.camera.fov = 62;
      this.camera.updateProjectionMatrix();
    }
    if (this.sound && this.sound.updateChopperAudio) {
      this.sound.updateChopperAudio(false, 9999);
    }
    document.getElementById("socket-card")?.classList.add("hidden");
    document.getElementById("part-card")?.classList.add("hidden");
    document.getElementById("draft-badge")?.classList.add("hidden");
    document.getElementById("race-progress-track")?.classList.add("hidden");
    document.getElementById("alert-banner")?.classList.add("hidden");
    this._refreshHudVisibility();
    this._updateObjectiveHud();
  }

  _createMechanicMesh() {
    const g = new THREE.Group();
    const torso = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.72, 0.32),
      new THREE.MeshStandardMaterial({ color: 0xd95d24, roughness: 0.7 })
    );
    torso.position.y = 1.05;
    const legs = new THREE.Mesh(
      new THREE.BoxGeometry(0.48, 0.72, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
    );
    legs.position.y = 0.36;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
    );
    head.position.y = 1.62;
    g.add(torso, legs, head);
    return g;
  }

  initMatch(config) {
    document.getElementById("game-root").classList.remove("showroom-mode");
    if (this.showroomGroup) {
      this.scene.remove(this.showroomGroup);
      disposeObjectTree(this.showroomGroup);
      this.showroomGroup = null;
      this.showroomTurntable = null;
      this.showroomVehicleRig = null;
    }
    this.scene.background = new THREE.Color(0xdfd3be);
    this.scene.fog = new THREE.FogExp2(0xdfd3be, 0.00046);
    if (this.skyWeather) {
      this.skyWeather.skyDome.visible = true;
    }
    this.matchConfig = { ...this.matchConfig, ...config };
    this._setupWorld(Number(this.matchConfig.seed) || 424242);
    this.applySettings(this.settings);
    if (window.AndroidBridge && window.AndroidBridge.onEngineReady) {
      window.AndroidBridge.onEngineReady();
    }
  }

  applySettings(cfg) {
    if (!cfg || typeof cfg !== "object") return;
    this.settings = { ...this.settings, ...cfg };
    // Debug setting flips the dev overlay only when the setting itself changes, so a 5-tap
    // toggle (persisted in localStorage) survives routine settings pushes from Kotlin.
    if (typeof cfg.perfOverlay === "boolean" && cfg.perfOverlay !== Boolean(this._lastPerfOverlaySetting)) {
      this._lastPerfOverlaySetting = cfg.perfOverlay;
      if (this.perf) this.perf.setOverlayVisible(cfg.perfOverlay, false);
    }
    // Adaptive quality never touches the user's saved settings (Kotlin DataStore); it only
    // clamps the effective values used by this session's renderer.
    if (this._qualityLevel) {
      const eff = clampSettingsToQualityLevel(this.settings, this._qualityLevel);
      this.settings.pixelRatioCap = eff.pixelRatioCap;
      this.settings.particleQuality = eff.particleQuality;
      this.settings.drawDistanceMode = eff.drawDistanceMode;
    }

    const cappedRatio = Math.min(window.devicePixelRatio || 1, Number(this.settings.pixelRatioCap) || 1.35, 1.5);
    if (this.renderer) {
      this.renderer.setPixelRatio(Math.max(0.75, cappedRatio));
    }

    if (this.skyWeather) {
      const mod = this.settings.activeDailyModifier || "standard";
      const trackWeather =
        mod === "monsoon" || this.settings.selectedTrack === "monsoon_salt_flats"
          ? "rain"
          : this.settings.selectedTrack === "red_mesa_dusk"
            ? "dusk"
            : this.settings.selectedTrack === "canyon_night"
              ? "sunset"
              : this.settings.weatherMode || "dynamic";
      this.skyWeather.setConfig({
        weatherMode: trackWeather,
        particleQuality: this.settings.particleQuality || "high",
        drawDistanceMode: this.settings.drawDistanceMode || "far",
      });
    }

    if (this.mode !== "showroom" && this.camera) {
      if (this.camera.far !== 4200) {
        this.camera.far = 4200;
        this.camera.updateProjectionMatrix();
      }
    }

    this.sound.setVolumes({
      masterVolume: Number(this.settings.masterVolume),
      engineVolume: Number(this.settings.engineVolume),
      sfxVolume: Number(this.settings.sfxVolume),
      muteAll: Boolean(this.settings.muteAll) || this.audioFocusMuted,
    });

    const muteBtn = document.getElementById("btn-mute");
    if (muteBtn) {
      muteBtn.textContent = this.settings.muteAll ? "SFX OFF" : "SFX ON";
    }
    const nitroBtn = document.getElementById("btn-nitro");
    if (nitroBtn) {
      const noNitro = this.settings.activeDailyModifier === "no_nitro";
      nitroBtn.style.opacity = noNitro ? "0.35" : "1";
      nitroBtn.textContent = noNitro ? "LOCKED" : "NITRO";
    }
    this._updateOnboardingUi();

    const driveControls = document.getElementById("driving-controls");
    const footControls = document.getElementById("onfoot-controls");
    const opacityVal = String(THREE.MathUtils.clamp(Number(this.settings.controlOpacity) || 0.92, 0.55, 1.0));
    if (driveControls) {
      driveControls.classList.toggle("swapped", Boolean(this.settings.swapDrivingControls));
      driveControls.style.opacity = opacityVal;
    }
    if (footControls) {
      footControls.style.opacity = opacityVal;
    }

    const minimapWrap = document.getElementById("minimap-wrap");
    if (minimapWrap) {
      minimapWrap.classList.toggle("large", Boolean(this.settings.largeMinimap));
    }

    const objCard = document.getElementById("objective-card");
    if (objCard) {
      objCard.classList.toggle("hidden", !this.settings.showMechanicalHints);
    }

    const fpsBadge = document.getElementById("fps-badge");
    if (fpsBadge) {
      fpsBadge.classList.toggle("hidden", !this.settings.showFpsCounter);
    }

    if (this.settings.selectedLivery) {
      this.showroomLivery = this.settings.selectedLivery;
      if (this.showroomVehicleRig) this._applyLiveryTint(this.showroomVehicleRig, this.settings.selectedLivery);
      if (this.starterVehicle && this.starterVehicle.rig) {
        this._applyLiveryTint(this.starterVehicle.rig, this.settings.selectedLivery);
      }
      if (this.activeVehicle && this.activeVehicle.rig) {
        this._applyLiveryTint(this.activeVehicle.rig, this.settings.selectedLivery);
      }
    }

    if (this.settings.selectedRimStyle) {
      this.showroomRimStyle = this.settings.selectedRimStyle;
      if (this.showroomVehicleRig && this.showroomVehicleRig.setRimStyle) {
        this.showroomVehicleRig.setRimStyle(this.settings.selectedRimStyle);
      }
      if (this.starterVehicle && this.starterVehicle.rig && this.starterVehicle.rig.setRimStyle) {
        this.starterVehicle.rig.setRimStyle(this.settings.selectedRimStyle);
      }
      if (this.activeVehicle && this.activeVehicle.rig && this.activeVehicle.rig.setRimStyle) {
        this.activeVehicle.rig.setRimStyle(this.settings.selectedRimStyle);
      }
    }

    if (this.settings.selectedDecal) {
      this.showroomDecal = this.settings.selectedDecal;
      if (this.showroomVehicleRig && this.showroomVehicleRig.setDecal) {
        this.showroomVehicleRig.setDecal(this.settings.selectedDecal);
      }
      if (this.starterVehicle && this.starterVehicle.rig && this.starterVehicle.rig.setDecal) {
        this.starterVehicle.rig.setDecal(this.settings.selectedDecal);
      }
      if (this.activeVehicle && this.activeVehicle.rig && this.activeVehicle.rig.setDecal) {
        this.activeVehicle.rig.setDecal(this.settings.selectedDecal);
      }
    }

    if (this.mode === "driving" && this.activeVehicle) {
      this._updateVehicleHud();
    }
  }

  enterShowroom(vehicleType = "ranger_raptor", buildState = "stock") {
    this.mode = "showroom";
    this.sound.updateEngine(false, 0, 0);
    this.sound.updateSurfaceAudio(false, 0, 0, false);
    this.sound.updateWeatherAudio(0, false);
    document.getElementById("game-root").classList.add("showroom-mode");

    if (this.worldGroup) {
      this.scene.remove(this.worldGroup);
      disposeObjectTree(this.worldGroup);
      this.worldGroup = null;
    }

    this.scene.background = new THREE.Color(0x14171e);
    this.scene.fog = new THREE.FogExp2(0x14171e, 0.018);
    if (this.skyWeather) {
      this.skyWeather.skyDome.visible = false;
      this.skyWeather.rainInst.visible = false;
      this.skyWeather.hemiLight.color.setHex(0xcbe4ff);
      this.skyWeather.hemiLight.groundColor.setHex(0x475569);
      this.skyWeather.hemiLight.intensity = 1.2;
      this.skyWeather.sunLight.color.setHex(0xfff2d6);
      this.skyWeather.sunLight.intensity = 1.55;
      this.skyWeather.sunLight.position.set(12, 18, 10);
    }

    if (!this.showroomGroup) {
      this.showroomGroup = new THREE.Group();
      this.scene.add(this.showroomGroup);

      // Garage turntable bay + safety amber rim + workshop grid
      const bayFloor = new THREE.Mesh(
        new THREE.CylinderGeometry(18, 18, 0.2, 32),
        new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.9, metalness: 0.15 })
      );
      bayFloor.position.y = -0.22;
      this.showroomGroup.add(bayFloor);

      const grid = new THREE.GridHelper(32, 24, 0x334155, 0x242a35);
      grid.position.y = -0.11;
      this.showroomGroup.add(grid);

      this.showroomTurntable = new THREE.Group();
      this.showroomGroup.add(this.showroomTurntable);

      const deck = new THREE.Mesh(
        new THREE.CylinderGeometry(3.35, 3.55, 0.14, 36),
        new THREE.MeshStandardMaterial({ color: 0x272d38, roughness: 0.55, metalness: 0.55 })
      );
      deck.position.y = -0.07;
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(3.42, 0.05, 8, 42),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x78350f, emissiveIntensity: 0.6, roughness: 0.3 })
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.01;
      this.showroomTurntable.add(deck, rim);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
      rimLight.position.set(-8, 6, -10);
      const fillLight = new THREE.PointLight(0xf59e0b, 1.35, 18);
      fillLight.position.set(4, 2.2, 5);
      this.showroomGroup.add(rimLight, fillLight);
    }

    this.cameraYaw = 0.72;
    this.cameraPitch = 0.28;
    this.showroomZoom = 1.0;
    this.setShowroomVehicle(vehicleType, buildState);
  }

  setShowroomVehicle(vehicleType = "ranger_raptor", buildState = "stock") {
    this.showroomVehicleType = vehicleType;
    this.showroomBuildState = buildState;
    if (!this.showroomTurntable) return;

    if (this.showroomVehicleRig) {
      this.showroomTurntable.remove(this.showroomVehicleRig.root);
      disposeObjectTree(this.showroomVehicleRig.root);
      this.showroomVehicleRig = null;
    }

    const isStripped = buildState === "stripped";
    const rig = createVehicleMesh(vehicleType, { stripped: isStripped });
    if (buildState === "upgraded") {
      rig.setTireTier(3, true);
      rig.setSuspTier(3);
      rig.chassisGroup.position.y = rig.spec.rideHeight + 0.14;
      rig.setEngineTier(3);
      rig.setArmorTier(3);
      rig.attachPartToSocket("Socket_RoofRack", createPartInstance("roof_rack_t2", 100));
      rig.attachPartToSocket("Socket_Armor_Door_L", createPartInstance("armor_panel_t2", 100));
      rig.attachPartToSocket("Socket_Armor_Door_R", createPartInstance("armor_panel_t2", 100));
      rig.attachPartToSocket("Socket_Headlight_L", createPartInstance("headlight_t3", 100));
      rig.attachPartToSocket("Socket_Headlight_R", createPartInstance("headlight_t3", 100));
    } else if (buildState === "stock") {
      rig.setTireTier(0, true);
      rig.setSuspTier(0);
      rig.setEngineTier(0);
      rig.setArmorTier(0);
    } else {
      rig.setTireTier(0, false);
    }

    rig.setAllPanelsOpen(this.showroomPanelsOpen);
    rig.setLights({ headlightsOn: buildState !== "stripped" });
    this._applyLiveryTint(rig, this.showroomLivery);
    if (rig.setRimStyle) rig.setRimStyle(this.showroomRimStyle);
    if (rig.setDecal) rig.setDecal(this.showroomDecal);
    rig.root.position.set(0, 0.02, 0);
    this.showroomTurntable.add(rig.root);
    this.showroomVehicleRig = rig;
  }

  _applyLiveryTint(rig, liveryId = "stock") {
    if (!rig || !rig.bodyMat) return;
    const tints = {
      stock: 0xffffff,
      baja_orange: 0xfb923c,
      desert_tan: 0xe7cfa1,
      stealth_slate: 0x64748b,
      rescue_teal: 0x2dd4bf,
    };
    rig.bodyMat.color.setHex(tints[liveryId] !== undefined ? tints[liveryId] : 0xffffff);
  }

  setShowroomLivery(liveryId = "stock") {
    this.showroomLivery = liveryId || "stock";
    if (this.showroomVehicleRig) {
      this._applyLiveryTint(this.showroomVehicleRig, this.showroomLivery);
    }
  }

  setShowroomRimStyle(rimId = "stock_steel") {
    this.showroomRimStyle = rimId || "stock_steel";
    if (this.showroomVehicleRig && this.showroomVehicleRig.setRimStyle) {
      this.showroomVehicleRig.setRimStyle(this.showroomRimStyle);
    }
  }

  setShowroomDecal(decalId = "none") {
    this.showroomDecal = decalId || "none";
    if (this.showroomVehicleRig && this.showroomVehicleRig.setDecal) {
      this.showroomVehicleRig.setDecal(this.showroomDecal);
    }
  }

  setShowroomPanelsOpen(open) {
    this.showroomPanelsOpen = Boolean(open);
    if (this.showroomVehicleRig) {
      this.showroomVehicleRig.setAllPanelsOpen(this.showroomPanelsOpen);
    }
  }

  setShowroomZoom(zoomLevel) {
    this.showroomZoom = THREE.MathUtils.clamp(Number(zoomLevel) || 1.0, 0.68, 1.55);
  }

  setPaused(paused) {
    const wasPaused = this.paused;
    this.paused = Boolean(paused);
    if (this.perf && wasPaused !== this.paused) this.perf.setPaused(this.paused);
    if (this.sound && this.sound.setContextSuspended) this.sound.setContextSuspended(this.paused);
    if (this.paused && !wasPaused && !this._disposing && this.mode !== "showroom" && this.funnel) {
      this.funnel.abandon("app_background", this._funnelElapsed());
      if (this.perf && !this.matchEnded) this.perf.sendSummary("background");
    }
    if (this.paused) {
      this.sound.updateEngine(false, 0, 0);
      this.sound.updateSurfaceAudio(false, 0, 0, false);
      this.sound.updateWeatherAudio(0, false);
      if (this.sound.updateChopperAudio) this.sound.updateChopperAudio(false, 9999);
      this.driveInput = { left: false, right: false, gas: false, brake: false, nitro: false };
      this.moveVec = { x: 0, y: 0 };
    } else {
      this._lastFrameTime = performance.now();
    }
  }

  setAudioFocusMuted(muted) {
    this.audioFocusMuted = Boolean(muted);
    if (this.sound) {
      this.sound.setMuted(this.audioFocusMuted || Boolean(this.settings.muteAll));
    }
  }

  _completeOnboarding() {
    if (this._onboardingDismissed && this.settings.onboardingCompleted) return;
    this._onboardingDismissed = true;
    this.settings.onboardingCompleted = true;
    try {
      localStorage.setItem("rustbelt_onboarding_done", "1");
    } catch {
      // ignore storage errors
    }
    document.getElementById("onboarding-pill")?.classList.add("hidden");
    if (window.AndroidBridge && window.AndroidBridge.onOnboardingCompleted) {
      window.AndroidBridge.onOnboardingCompleted();
    }
  }

  _updateOnboardingUi() {
    const pill = document.getElementById("onboarding-pill");
    const textEl = document.getElementById("onboarding-text");
    if (!pill || !textEl) return;
    if (this.mode === "showroom" || this.matchEnded || this.settings.onboardingCompleted || this._onboardingDismissed) {
      pill.classList.add("hidden");
      return;
    }
    const sc = this.starterVehicle && this.starterVehicle.starterChecklist;
    const doneCount = sc ? [sc.battery, sc.ignition, sc.wheels, sc.fuel].filter(Boolean).length : 0;
    if (doneCount < 4) {
      const nextHint = !sc?.battery
        ? "Battery (Red U-02)"
        : !sc?.ignition
        ? "Engine (Orange U-03)"
        : !sc?.wheels
        ? "Wheels (Blue U-01)"
        : "Fuel Tank (Green U-05)";
      textEl.textContent = `STEP 1/3 • Grab ${nextHint} & snap onto your Hauler (${doneCount}/4)`;
      pill.classList.remove("hidden");
    } else if (this.mode === "on_foot") {
      textEl.textContent = "STEP 2/3 • Tap DRIVE CAR to roll onto FM-170";
      pill.classList.remove("hidden");
    } else if (this.crossedCheckpoints < 1) {
      textEl.textContent = "STEP 3/3 • Race east through the first glowing checkpoint gate";
      pill.classList.remove("hidden");
    } else {
      this._completeOnboarding();
    }
  }

  dispose() {
    this._disposing = true;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this.setPaused(true);
    if (this._onResize) window.removeEventListener("resize", this._onResize);
    if (this._onWindowError) window.removeEventListener("error", this._onWindowError);
    if (this._onUnhandledRejection) window.removeEventListener("unhandledrejection", this._onUnhandledRejection);
    if (this._onContextLost) this.canvas.removeEventListener("webglcontextlost", this._onContextLost);
    if (this._onContextRestored) this.canvas.removeEventListener("webglcontextrestored", this._onContextRestored);
    if (this._tiltListenerBound && this._onDeviceOrientation) {
      window.removeEventListener("deviceorientation", this._onDeviceOrientation);
      this._tiltListenerBound = false;
    }
    if (this.worldGroup) {
      this.scene.remove(this.worldGroup);
      disposeObjectTree(this.worldGroup);
      this.worldGroup = null;
    }
    if (this.showroomGroup) {
      this.scene.remove(this.showroomGroup);
      disposeObjectTree(this.showroomGroup);
      this.showroomGroup = null;
      this.showroomTurntable = null;
      this.showroomVehicleRig = null;
    }
    if (this.skyWeather && this.skyWeather.envTarget) {
      this.skyWeather.envTarget.dispose();
    }
    if (this.skyWeather && this.skyWeather.pmrem) {
      this.skyWeather.pmrem.dispose();
    }
    if (this.renderer) {
      this.renderer.dispose();
    }
  }

  updateRemotePlayers(playersList) {
    if (!Array.isArray(playersList)) return;
    const nowMs = performance.now();
    const seen = new Set();
    playersList.forEach((p) => {
      if (!p || !p.userId || p.userId === this.matchConfig.playerUid) return;
      seen.add(p.userId);
      let entry = this.remotePlayers.get(p.userId);
      if (!entry) {
        const rig = createVehicleMesh(p.chassisType || "starter_truck", { stripped: false });
        rig.setTireTier(1, true);
        this.worldGroup.add(rig.root);
        entry = {
          uid: p.userId,
          callsign: p.callsign || "Rival",
          chassisType: p.chassisType || "starter_truck",
          rig,
          x: p.x || 0,
          y: p.y || 0,
          z: p.z || 0,
          yaw: p.yaw || 0,
          targetX: p.x || 0,
          targetY: p.y || 0,
          targetZ: p.z || 0,
          targetYaw: p.yaw || 0,
          speed: Number(p.speed) || 0,
          wheelSpin: 0,
          alive: p.alive !== false,
          // netSync snapshot buffer: interpolation ~120 ms behind + dead reckoning
          track: createRemoteTrack(),
        };
        this.remotePlayers.set(p.userId, entry);
        pushSnapshotSmooth(entry.track, p, nowMs, nowMs);
      } else {
        if (p.chassisType && p.chassisType !== entry.chassisType) {
          this.worldGroup.remove(entry.rig.root);
          disposeObjectTree(entry.rig.root);
          entry.rig = createVehicleMesh(p.chassisType, { stripped: false });
          entry.rig.setTireTier(1, true);
          this.worldGroup.add(entry.rig.root);
          entry.chassisType = p.chassisType;
        }
        entry.targetX = Number(p.x) || 0;
        entry.targetY = Number(p.y) || 0;
        entry.targetZ = Number(p.z) || 0;
        entry.targetYaw = Number(p.yaw) || 0;
        if (p.callsign) entry.callsign = p.callsign;
        const wasAlive = entry.alive;
        entry.alive = p.alive !== false;
        if (!entry.track) entry.track = createRemoteTrack();
        // A revived/respawned player must not interpolate from where they died.
        if (entry.alive && !wasAlive) entry.track = createRemoteTrack();
        pushSnapshotSmooth(entry.track, p, nowMs, nowMs);
        entry.rig.root.visible = entry.alive;
      }
    });
    // Cleanly remove & dispose disconnected remote players
    for (const [uid, entry] of this.remotePlayers.entries()) {
      if (!seen.has(uid)) {
        this.worldGroup.remove(entry.rig.root);
        disposeObjectTree(entry.rig.root);
        this.remotePlayers.delete(uid);
      }
    }
  }

  _bindControls() {
    const unlockAudio = () => this.sound.unlock();

    // Look pad (right-side / background touch drag)
    const lookPad = document.getElementById("look-pad");
    let lookPointerId = null;
    let lastLookX = 0;
    let lastLookY = 0;
    let downX = 0;
    let downY = 0;
    let downTime = 0;

    lookPad.addEventListener("pointerdown", (e) => {
      unlockAudio();
      if (lookPointerId !== null) return;
      lookPointerId = e.pointerId;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      downX = e.clientX;
      downY = e.clientY;
      downTime = performance.now();
      this.lookDragActive = true;
    });
    lookPad.addEventListener("pointermove", (e) => {
      if (e.pointerId !== lookPointerId) return;
      const dx = e.clientX - lastLookX;
      const dy = e.clientY - lastLookY;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      const sens = Number(this.settings.cameraSensitivity) || 1.0;
      const ySign = this.settings.invertLookY ? -1 : 1;
      this.cameraYaw -= dx * 0.0075 * sens;
      this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.005 * sens * ySign, 0.06, 0.92);
    });
    const endLook = (e) => {
      if (e.pointerId === lookPointerId) {
        const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
        const heldMs = performance.now() - downTime;
        lookPointerId = null;
        this.lookDragActive = false;
        if (moved < 12 && heldMs < 320) {
          this._handleCanvasTap(e.clientX, e.clientY);
        }
      }
    };
    lookPad.addEventListener("pointerup", endLook);
    lookPad.addEventListener("pointercancel", endLook);

    // Virtual Joystick (On-Foot Movement)
    const joyZone = document.getElementById("joystick-zone");
    const joyKnob = document.getElementById("joystick-knob");
    const joyBase = document.getElementById("joystick-base");
    let joyPointerId = null;

    const updateStick = (clientX, clientY) => {
      const rect = joyBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.4;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.moveVec.x = dx / maxR;
      this.moveVec.y = dy / maxR;
    };

    joyZone.addEventListener("pointerdown", (e) => {
      unlockAudio();
      e.stopPropagation();
      joyPointerId = e.pointerId;
      joyZone.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });
    joyZone.addEventListener("pointermove", (e) => {
      if (e.pointerId !== joyPointerId) return;
      updateStick(e.clientX, e.clientY);
    });
    const resetStick = (e) => {
      if (e.pointerId !== joyPointerId) return;
      joyPointerId = null;
      this.moveVec.x = 0;
      this.moveVec.y = 0;
      joyKnob.style.transform = "translate(0px, 0px)";
    };
    joyZone.addEventListener("pointerup", resetStick);
    joyZone.addEventListener("pointercancel", resetStick);

    // Driving Left/Right Steer + Gas/Brake/Nitro multi-touch hold buttons
    const bindHoldBtn = (id, key) => {
      const el = document.getElementById(id);
      const down = (e) => {
        unlockAudio();
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        this.driveInput[key] = true;
        el.classList.add("active");
      };
      const up = (e) => {
        e.preventDefault();
        this.driveInput[key] = false;
        el.classList.remove("active");
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    };

    bindHoldBtn("btn-steer-left", "left");
    bindHoldBtn("btn-steer-right", "right");
    bindHoldBtn("btn-gas", "gas");
    bindHoldBtn("btn-brake", "brake");
    bindHoldBtn("btn-nitro", "nitro");

    // Steering layout toggle: Buttons -> Analog Drag Slider -> Tilt / Gyro -> Buttons
    const layoutBtn = document.getElementById("btn-steer-layout");
    const btnCluster = document.getElementById("steer-buttons-cluster");
    const sliderCluster = document.getElementById("steer-slider-cluster");
    const sliderThumb = document.getElementById("steer-slider-thumb");
    if (layoutBtn && btnCluster && sliderCluster && sliderThumb) {
      const bindTiltListener = () => {
        if (this._tiltListenerBound) return true;
        if (typeof window.DeviceOrientationEvent === "undefined") return false;
        this._onDeviceOrientation = (ev) => {
          if (this.steerModeInput !== "tilt") return;
          const angle = (screen.orientation && typeof screen.orientation.angle === "number")
            ? screen.orientation.angle
            : (typeof window.orientation === "number" ? window.orientation : 90);
          // Map landscape roll to steering (beta when rotated 90/-90, gamma in 0/180)
          let tiltDeg = 0;
          if (angle === 90) tiltDeg = -(ev.beta || 0);
          else if (angle === -90 || angle === 270) tiltDeg = (ev.beta || 0);
          else tiltDeg = -(ev.gamma || 0);
          const deadzone = 2.5;
          if (Math.abs(tiltDeg) < deadzone) {
            this.tiltSteerValue = 0;
          } else {
            const norm = (Math.abs(tiltDeg) - deadzone) / 22;
            this.tiltSteerValue = Math.sign(tiltDeg) * THREE.MathUtils.clamp(norm, 0, 1);
          }
        };
        window.addEventListener("deviceorientation", this._onDeviceOrientation);
        this._tiltListenerBound = true;
        return true;
      };
      const applySteerModeUi = () => {
        this.steeringSliderActive = this.steerModeInput === "slider";
        this.steerSliderValue = 0;
        this.tiltSteerValue = 0;
        sliderThumb.style.transform = "translateX(0px)";
        btnCluster.classList.toggle("hidden", this.steerModeInput === "slider");
        sliderCluster.classList.toggle("hidden", this.steerModeInput !== "slider");
        if (this.steerModeInput === "buttons") layoutBtn.textContent = "SLIDER";
        else if (this.steerModeInput === "slider") layoutBtn.textContent = "TILT";
        else layoutBtn.textContent = "BTNS";
      };
      layoutBtn.addEventListener("click", async () => {
        unlockAudio();
        if (this.steerModeInput === "buttons") {
          this.steerModeInput = "slider";
          applySteerModeUi();
        } else if (this.steerModeInput === "slider") {
          let granted = true;
          if (
            typeof window.DeviceOrientationEvent !== "undefined" &&
            typeof window.DeviceOrientationEvent.requestPermission === "function"
          ) {
            try {
              granted = (await window.DeviceOrientationEvent.requestPermission()) === "granted";
            } catch {
              granted = false;
            }
          }
          if (granted && bindTiltListener()) {
            this.steerModeInput = "tilt";
            applySteerModeUi();
            this._flashAlert("TILT STEERING ON • TAP BTNS TO SWITCH");
          } else {
            this.steerModeInput = "buttons";
            applySteerModeUi();
            this._flashAlert("TILT SENSOR UNAVAILABLE");
          }
        } else {
          this.steerModeInput = "buttons";
          applySteerModeUi();
        }
      });
      let sliderPtr = null;
      const updateSlider = (clientX) => {
        const rect = sliderCluster.getBoundingClientRect();
        const maxOffset = Math.max(24, rect.width * 0.5 - 34);
        const dx = THREE.MathUtils.clamp(clientX - (rect.left + rect.width * 0.5), -maxOffset, maxOffset);
        sliderThumb.style.transform = `translateX(${dx}px)`;
        // Positive = steer left (matching rawSteer convention)
        this.steerSliderValue = -dx / maxOffset;
      };
      sliderCluster.addEventListener("pointerdown", (e) => {
        unlockAudio();
        e.preventDefault();
        e.stopPropagation();
        sliderPtr = e.pointerId;
        sliderCluster.setPointerCapture(e.pointerId);
        updateSlider(e.clientX);
      });
      sliderCluster.addEventListener("pointermove", (e) => {
        if (e.pointerId !== sliderPtr) return;
        updateSlider(e.clientX);
      });
      const resetSlider = (e) => {
        if (e.pointerId !== sliderPtr) return;
        sliderPtr = null;
        this.steerSliderValue = 0;
        sliderThumb.style.transform = "translateX(0px)";
      };
      sliderCluster.addEventListener("pointerup", resetSlider);
      sliderCluster.addEventListener("pointercancel", resetSlider);
    }

    // Hold-to-glance Rear-View Camera button
    const lookBackBtn = document.getElementById("btn-look-back");
    if (lookBackBtn) {
      const startLook = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.lookBackActive = true;
        lookBackBtn.classList.add("active");
      };
      const endLook = () => {
        this.lookBackActive = false;
        lookBackBtn.classList.remove("active");
      };
      lookBackBtn.addEventListener("pointerdown", startLook);
      lookBackBtn.addEventListener("pointerup", endLook);
      lookBackBtn.addEventListener("pointercancel", endLook);
      lookBackBtn.addEventListener("pointerleave", endLook);
    }

    // Interactive Buttons
    document.getElementById("btn-interact").addEventListener("click", () => {
      unlockAudio();
      this._handleInteractClick();
    });
    document.getElementById("btn-install-part").addEventListener("click", () => {
      unlockAudio();
      this._installCarriedPart();
    });
    document.getElementById("btn-drop-part").addEventListener("click", () => {
      this._dropCarriedPart();
    });
    document.getElementById("btn-enter-car").addEventListener("click", () => {
      unlockAudio();
      if (this.nearbyVehicle) this._enterVehicle(this.nearbyVehicle);
    });
    document.getElementById("btn-exit-car").addEventListener("click", () => {
      this._exitVehicle();
    });
    document.getElementById("btn-inspect-car").addEventListener("click", () => {
      this._openSpecModal();
    });
    document.getElementById("btn-close-spec").addEventListener("click", () => {
      document.getElementById("spec-modal").classList.add("hidden");
    });

    // Socket Inspector: Close + Hold-to-Detach (0.55s)
    const closeSockBtn = document.getElementById("btn-close-socket");
    if (closeSockBtn) {
      closeSockBtn.addEventListener("click", () => {
        this.inspectedSocket = null;
        document.getElementById("socket-card")?.classList.add("hidden");
      });
    }
    const holdDetachBtn = document.getElementById("btn-hold-detach");
    const detachFill = document.getElementById("detach-progress-fill");
    if (holdDetachBtn && detachFill) {
      let detachTimer = null;
      let detachStart = 0;
      const cancelHold = () => {
        if (detachTimer) {
          cancelAnimationFrame(detachTimer);
          detachTimer = null;
        }
        detachFill.style.width = "0%";
      };
      const tickHold = () => {
        const pct = Math.min(1, (performance.now() - detachStart) / 550);
        detachFill.style.width = `${Math.round(pct * 100)}%`;
        if (pct >= 1) {
          cancelHold();
          this._detachInspectedPart();
        } else {
          detachTimer = requestAnimationFrame(tickHold);
        }
      };
      holdDetachBtn.addEventListener("pointerdown", (e) => {
        unlockAudio();
        e.preventDefault();
        e.stopPropagation();
        detachStart = performance.now();
        detachTimer = requestAnimationFrame(tickHold);
      });
      holdDetachBtn.addEventListener("pointerup", cancelHold);
      holdDetachBtn.addEventListener("pointercancel", cancelHold);
      holdDetachBtn.addEventListener("pointerleave", cancelHold);
    }

    // Long-press Headlights icon on HUD -> toggles headlights ON/OFF
    const lightsBtn = document.getElementById("btn-headlights");
    if (lightsBtn) {
      let lpTimer = null;
      let lpFired = false;
      lightsBtn.addEventListener("pointerdown", (e) => {
        unlockAudio();
        e.preventDefault();
        e.stopPropagation();
        lpFired = false;
        lpTimer = setTimeout(() => {
          lpFired = true;
          const next = !this._areHeadlightsActive();
          this.headlightsOverride = next;
          lightsBtn.classList.toggle("active", next);
          this.sound.playWrenchInstall();
          if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(25);
          this._flashAlert(next ? "HEADLIGHTS ON (DRAINS BATTERY AT NIGHT)" : "HEADLIGHTS OFF");
        }, 350);
      });
      const endLights = () => {
        if (lpTimer) {
          clearTimeout(lpTimer);
          lpTimer = null;
        }
        if (!lpFired) {
          this._flashAlert("LONG-PRESS LIGHTS TO TOGGLE ON/OFF");
        }
      };
      lightsBtn.addEventListener("pointerup", endLights);
      lightsBtn.addEventListener("pointercancel", endLights);
    }

    const muteBtn = document.getElementById("btn-mute");
    muteBtn.addEventListener("click", () => {
      const nextMuted = !this.settings.muteAll;
      this.settings.muteAll = nextMuted;
      this.sound.setMuted(nextMuted || this.audioFocusMuted);
      muteBtn.textContent = nextMuted ? "SFX OFF" : "SFX ON";
    });

    const skipOnboardingBtn = document.getElementById("btn-skip-onboarding");
    if (skipOnboardingBtn) {
      skipOnboardingBtn.addEventListener("click", () => {
        this._completeOnboarding();
      });
    }

    const menuBtn = document.getElementById("btn-menu");
    if (menuBtn) {
      menuBtn.addEventListener("click", () => {
        if (window.AndroidBridge && window.AndroidBridge.openSettings) {
          window.AndroidBridge.openSettings();
        }
      });
    }

    document.getElementById("btn-leave").addEventListener("click", () => {
      this.notifyLeaving("leave_button");
      if (window.AndroidBridge && window.AndroidBridge.leaveMatch) {
        window.AndroidBridge.leaveMatch();
      }
    });
    const rematchBtn = document.getElementById("btn-rematch");
    if (rematchBtn) {
      rematchBtn.addEventListener("click", () => {
        unlockAudio();
        document.getElementById("end-modal").classList.add("hidden");
        const nextSeed = (Number(this.matchConfig.seed) || 424242) + 17;
        this.matchConfig.seed = nextSeed;
        this._setupWorld(nextSeed);
        this.applySettings(this.settings);
        this._flashAlert("NEW RACE STARTED — BUILD FAST & HIT FM-170!");
      });
    }
    document.getElementById("btn-return-lobby").addEventListener("click", () => {
      this.notifyLeaving("return_lobby");
      if (window.AndroidBridge && window.AndroidBridge.leaveMatch) {
        window.AndroidBridge.leaveMatch();
      }
    });
  }

  _areHeadlightsActive() {
    if (this.headlightsOverride !== null) return this.headlightsOverride;
    return Boolean(
      this.skyWeather && (this.skyWeather.rainIntensity > 0.16 || this.skyWeather.skyUniforms.uSunDir.value.y < 0.36)
    );
  }

  _handleCanvasTap(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // Showroom tap -> swing open/close hinged Hood / Doors / Trunk / Tailgate / Barn Doors
    if (this.mode === "showroom" && this.showroomVehicleRig) {
      const hits = this.raycaster.intersectObjects(this.showroomVehicleRig.tapColliders, false);
      if (hits.length > 0) {
        const info = hits[0].object.userData.tapTarget;
        if (info && info.kind === "pivot") {
          this.showroomVehicleRig.togglePivot(info.key);
          this.sound.playWrenchInstall();
        }
      }
      return;
    }

    if (this.mode !== "on_foot" || !this.world) return;
    const targets = [];
    this.world.worldVehicles.forEach((v) => {
      if (Math.hypot(v.x - this.playerPos.x, v.z - this.playerPos.z) <= 10.5 && v.rig.tapColliders) {
        v.rig.tapColliders.forEach((col) => {
          col.userData.ownerVeh = v;
          targets.push(col);
        });
      }
    });
    if (targets.length === 0) return;
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return;

    const hitObj = hits[0].object;
    const info = hitObj.userData.tapTarget;
    const veh = hitObj.userData.ownerVeh;
    if (!info || !veh) return;

    if (info.kind === "pivot") {
      const nowOpen = veh.rig.togglePivot(info.key);
      this.sound.playWrenchInstall();
      if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(20);
      const nice = info.key.replace("_Pivot", "").replace("L", " Left").replace("R", " Right");
      this._flashAlert(`${nice.toUpperCase()} ${nowOpen ? "OPENED" : "CLOSED"}`);
      return;
    }

    if (info.kind === "socket") {
      const sock = veh.rig.sockets[info.key];
      if (!sock) return;
      if (sock.requiresOpen && veh.rig.pivots[sock.requiresOpen] && !veh.rig.pivots[sock.requiresOpen].open) {
        this._flashAlert(`TAP ${sock.requiresOpen.replace("_Pivot", "").toUpperCase()} TO OPEN FIRST`);
        return;
      }

      // Pure universal socket attach check: NEVER checks which vehicle it is!
      if (!sock.occupiedBy && this.carriedPartId) {
        const partInst = this.carriedPartInstance || createPartInstance(this.carriedPartId, 95);
        if (canAttachToSocket(partInst, sock)) {
          this._installCarriedPart(veh, sock.id);
        } else {
          this._flashAlert(`WRONG SOCKET (${sock.socketType}) — NEEDS ${partInst.socketType}`);
        }
        return;
      }

      if (sock.occupiedBy) {
        this._openSocketInspector(veh, sock);
      } else {
        this._flashAlert(`EMPTY ${UNIVERSAL_SOCKETS[sock.socketType] || sock.socketType}`);
      }
    }
  }

  _openSocketInspector(veh, sock) {
    const part = sock.occupiedBy;
    if (!part) return;
    this.inspectedSocket = { veh, socket: sock };
    const typeBadge = document.getElementById("sock-type-badge");
    typeBadge.textContent = part.socketType;
    const sockPrefix = (part.socketType || "").split("_")[0].toLowerCase();
    typeBadge.className = `badge-amber${sockPrefix ? ` badge-sock-${sockPrefix}` : ""}`;
    document.getElementById("sock-tier-badge").textContent = part.tierLabel || `TIER ${part.tier || 1}`;
    document.getElementById("sock-title").textContent = part.name;
    document.getElementById("sock-meta").textContent = `COND ${Math.round(part.condition)}% • ${part.weight || 10} KG • ${part.partId}`;
    document.getElementById("sock-desc").textContent = part.desc || "Universal part. Hold Detach to drop beside vehicle.";
    document.getElementById("detach-progress-fill").style.width = "0%";
    document.getElementById("socket-card").classList.remove("hidden");
  }

  _recomputeVehicleMods(veh) {
    if (!veh || !veh.rig) return;
    const m = {
      tireTier: 0,
      suspTier: 0,
      engineTier: 0,
      armorTier: 0,
      offroadGrip: 0,
      maxSpeedBonus: 0,
      accelBonus: 0,
      clearanceBonus: 0,
      handlingBonus: 0,
      ramBonus: 0,
      nitroBonus: 0,
    };
    let maxHpBonus = 0;
    const socks = veh.rig.sockets ? Object.values(veh.rig.sockets) : [];
    for (let i = 0; i < socks.length; i++) {
      const p = socks[i].occupiedBy;
      const def = p ? PART_CATALOG[p.partId] : null;
      if (!def || !def.mods) continue;
      if (def.mods.tireTier !== undefined && def.mods.tireTier >= m.tireTier) {
        m.tireTier = def.mods.tireTier;
        m.offroadGrip = Math.max(m.offroadGrip, def.mods.offroadGrip || 0);
      }
      if (def.mods.suspTier !== undefined && def.mods.suspTier > m.suspTier) {
        m.suspTier = def.mods.suspTier;
        m.clearanceBonus = Math.max(m.clearanceBonus, def.mods.clearanceBonus || 0);
        m.handlingBonus = Math.max(m.handlingBonus, def.mods.handlingBonus || 0);
      }
      if (def.mods.engineTier !== undefined && def.mods.engineTier > m.engineTier) {
        m.engineTier = def.mods.engineTier;
        m.accelBonus = Math.max(m.accelBonus, def.mods.accelBonus || 0);
        m.maxSpeedBonus = Math.max(m.maxSpeedBonus, def.mods.maxSpeedBonus || 0);
      }
      if (def.mods.armorTier !== undefined && def.mods.armorTier > m.armorTier) {
        m.armorTier = def.mods.armorTier;
        m.ramBonus = Math.max(m.ramBonus, def.mods.ramBonus || 0);
      }
      if (def.mods.maxHpBonus) maxHpBonus += def.mods.maxHpBonus;
      if (def.mods.ramBonus) m.ramBonus = Math.max(m.ramBonus, def.mods.ramBonus);
      if (def.mods.nitroBonus) m.nitroBonus += def.mods.nitroBonus;
    }
    veh.mods = m;
    veh.maxHp = veh.rig.spec.maxHp + maxHpBonus;
    veh.hp = Math.min(veh.maxHp, veh.hp);
    veh.maxNitro = 100 * (1 + m.nitroBonus);
    veh.nitro = Math.min(veh.maxNitro, veh.nitro);
    veh.rig.setSuspTier(m.suspTier);
    veh.rig.chassisGroup.position.y = veh.rig.spec.rideHeight + m.clearanceBonus;
  }

  _detachInspectedPart() {
    if (!this.inspectedSocket) return;
    const { veh, socket } = this.inspectedSocket;
    const removed = veh.rig.detachPartFromSocket(socket.id);
    this.inspectedSocket = null;
    document.getElementById("socket-card").classList.add("hidden");
    if (!removed) return;

    if (socket.socketType === "U-05_FuelTank") {
      veh.fuel = 0;
    }
    if (veh.id === "starter_truck_bay" && veh.starterChecklist && veh.rig.sockets) {
      veh.starterChecklist.battery = veh.rig.hasWorkingBattery();
      veh.starterChecklist.ignition = veh.rig.hasEngine();
      veh.starterChecklist.fuel = Boolean(veh.rig.sockets.Socket_FuelTank?.occupiedBy);
      veh.starterChecklist.wheels = [
        "Socket_Wheel_FL",
        "Socket_Wheel_FR",
        "Socket_Wheel_RL",
        "Socket_Wheel_RR",
      ].every((wid) => Boolean(veh.rig.sockets[wid]?.occupiedBy));
    }
    this._recomputeVehicleMods(veh);

    // Spawn dropped physical part beside the car with bouncy gravity!
    const dropX = this.playerPos.x + (Math.random() - 0.5) * 1.4;
    const dropZ = this.playerPos.z + (Math.random() - 0.5) * 1.4;
    const dropY = getTerrainHeight(dropX, dropZ) + 1.15;
    this.world.spawnDropCrate(removed.partId, dropX, dropZ);
    const created = this.world.lootItems[this.world.lootItems.length - 1];
    if (created) {
      created.condition = removed.condition;
      created.y = dropY;
      this.droppedPartPhysics.push({ item: created, vy: 2.8, groundY: getTerrainHeight(dropX, dropZ) + 0.52 });
    }
    this.sound.playImpact(0.32);
    if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(35);
    this._flashAlert(`DETACHED ${removed.name.toUpperCase()} (${removed.socketType})`);
    this._updateObjectiveHud();
  }

  _isStarterComplete() {
    const sc = this.starterVehicle.starterChecklist;
    return sc.battery && sc.ignition && sc.wheels && sc.fuel;
  }

  _isVehicleDriveable(v) {
    if (!v.rig.hasEngine()) return false;
    if (!v.rig.hasWorkingBattery()) return false;
    if (v.id === "starter_truck_bay") {
      return this._isStarterComplete() && v.fuel > 0 && v.hp > 0;
    }
    return v.fuel > 0 && v.hp > 0;
  }

  _handleInteractClick() {
    if (!this.nearbyLoot || this.carriedPartId) return;
    this.nearbyLoot.collected = true;
    this.nearbyLoot.mesh.visible = false;
    this.carriedPartId = this.nearbyLoot.partId;
    this.carriedPartInstance = createPartInstance(
      this.nearbyLoot.partId,
      this.nearbyLoot.condition !== undefined ? this.nearbyLoot.condition : 95
    );
    this.nearbyLoot = null;
    this._showCarriedPartCard();
  }

  _showCarriedPartCard() {
    const card = document.getElementById("part-card");
    if (!this.carriedPartId) {
      card.classList.add("hidden");
      return;
    }
    const def = PART_CATALOG[this.carriedPartId];
    document.getElementById("part-tier-badge").textContent = def.tierLabel;
    document.getElementById("part-slot-badge").textContent = def.socketType || PART_SLOTS[def.slot] || "CHASSIS";
    document.getElementById("part-title").textContent = def.name;
    document.getElementById("part-desc").textContent = def.desc;
    document.getElementById("part-delta").textContent = def.statDelta;
    card.classList.remove("hidden");
  }

  _dropCarriedPart() {
    if (!this.carriedPartId) return;
    const cond = this.carriedPartInstance ? this.carriedPartInstance.condition : 95;
    this.world.spawnDropCrate(this.carriedPartId, this.playerPos.x, this.playerPos.z);
    const created = this.world.lootItems[this.world.lootItems.length - 1];
    if (created) created.condition = cond;
    this.carriedPartId = null;
    this.carriedPartInstance = null;
    this._showCarriedPartCard();
  }

  _installCarriedPart(explicitVeh = null, explicitSocketId = null) {
    if (!this.carriedPartId) return;
    const targetVeh = explicitVeh || this.nearbyVehicle || this.playerOwnedVehicle;
    if (!targetVeh || Math.hypot(this.playerPos.x - targetVeh.x, this.playerPos.z - targetVeh.z) > 12) {
      this._flashAlert("WALK CLOSER TO YOUR VEHICLE TO INSTALL");
      return;
    }

    const def = PART_CATALOG[this.carriedPartId];
    const partInst = this.carriedPartInstance || createPartInstance(def.id, 95);

    // Pure universal socket attach: find explicit socket or first matching empty socket!
    let targetSocketId = explicitSocketId;
    if (!targetSocketId && targetVeh.rig.sockets) {
      const sockList = Object.values(targetVeh.rig.sockets);
      const emptyMatch = sockList.find((s) => canAttachToSocket(partInst, s));
      if (emptyMatch) {
        targetSocketId = emptyMatch.id;
      } else {
        // If all matching sockets occupied, swap onto the lowest-tier occupied one
        const sameType = sockList.filter((s) => s.socketType === partInst.socketType);
        if (sameType.length > 0) {
          sameType.sort((a, b) => (a.occupiedBy?.tier || 0) - (b.occupiedBy?.tier || 0));
          targetSocketId = sameType[0].id;
          const swappedOut = targetVeh.rig.detachPartFromSocket(targetSocketId);
          if (swappedOut && !def.starter) {
            this.world.spawnDropCrate(swappedOut.partId, this.playerPos.x + 1.1, this.playerPos.z);
          }
        }
      }
    }

    this.carriedPartId = null;
    this.carriedPartInstance = null;
    this._showCarriedPartCard();

    if (targetSocketId) {
      targetVeh.rig.attachPartToSocket(targetSocketId, partInst);
      if (def.socketType === "U-01_Wheel" && def.starter) {
        // Starter kit completes all missing hubs to roll off jack stands cleanly
        ["Socket_Wheel_FR", "Socket_Wheel_RL"].forEach((wid) => {
          if (!targetVeh.rig.sockets[wid].occupiedBy) {
            targetVeh.rig.attachPartToSocket(wid, createPartInstance(def.id, partInst.condition));
          }
        });
      }
    }

    // Animated 3D visual bolt-on fly-in!
    const flyBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.42, 0.55),
      new THREE.MeshStandardMaterial({ color: def.color, emissive: def.color, emissiveIntensity: 0.7 })
    );
    flyBox.position.set(this.playerPos.x, this.playerPos.y + 1.4, this.playerPos.z);
    this.worldGroup.add(flyBox);
    this.flyAnims.push({
      mesh: flyBox,
      start: flyBox.position.clone(),
      end: new THREE.Vector3(targetVeh.x, targetVeh.y + 0.9, targetVeh.z),
      t: 0,
    });

    // Update starter checklist & mechanical mods
    if (targetVeh.id === "starter_truck_bay") {
      if (def.socketType === "U-02_Battery") targetVeh.starterChecklist.battery = true;
      if (def.socketType === "U-03_Engine") targetVeh.starterChecklist.ignition = true;
      if (def.socketType === "U-01_Wheel") targetVeh.starterChecklist.wheels = true;
      if (def.socketType === "U-05_FuelTank") targetVeh.starterChecklist.fuel = true;
      const sc = targetVeh.starterChecklist;
      const slotKey = { "U-02_Battery": "battery", "U-03_Engine": "ignition", "U-01_Wheel": "wheels", "U-05_FuelTank": "fuel" }[def.socketType];
      if (slotKey && this.funnel) {
        this.funnel.starterPartInstalled({
          partId: def.id,
          slot: slotKey,
          done: [sc.battery, sc.ignition, sc.wheels, sc.fuel].filter(Boolean).length,
          elapsedS: this._funnelElapsed(),
        });
      }
    }

    if (def.fuelRestore) targetVeh.fuel = Math.min(100, targetVeh.fuel + def.fuelRestore);
    if (def.hpRestore) targetVeh.hp = Math.min(targetVeh.maxHp, targetVeh.hp + def.hpRestore);
    if (def.mods) {
      const m = targetVeh.mods;
      if (def.mods.tireTier !== undefined && def.mods.tireTier >= m.tireTier) {
        m.tireTier = def.mods.tireTier;
        m.offroadGrip = Math.max(m.offroadGrip, def.mods.offroadGrip || 0);
      }
      if (def.mods.suspTier !== undefined && def.mods.suspTier > m.suspTier) {
        m.suspTier = def.mods.suspTier;
        m.clearanceBonus = Math.max(m.clearanceBonus, def.mods.clearanceBonus || 0);
        m.handlingBonus = Math.max(m.handlingBonus, def.mods.handlingBonus || 0);
        targetVeh.rig.setSuspTier(m.suspTier);
        targetVeh.rig.chassisGroup.position.y = targetVeh.rig.spec.rideHeight + m.clearanceBonus;
      }
      if (def.mods.engineTier !== undefined && def.mods.engineTier > m.engineTier) {
        m.engineTier = def.mods.engineTier;
        m.accelBonus = Math.max(m.accelBonus, def.mods.accelBonus || 0);
        m.maxSpeedBonus = Math.max(m.maxSpeedBonus, def.mods.maxSpeedBonus || 0);
      }
      if (def.mods.armorTier !== undefined && def.mods.armorTier > m.armorTier) {
        m.armorTier = def.mods.armorTier;
        m.ramBonus = Math.max(m.ramBonus, def.mods.ramBonus || 0);
        targetVeh.maxHp = targetVeh.rig.spec.maxHp + (def.mods.maxHpBonus || 0);
        targetVeh.hp = Math.min(targetVeh.maxHp, targetVeh.hp + 25);
      } else if (def.mods.maxHpBonus) {
        targetVeh.maxHp += def.mods.maxHpBonus;
        targetVeh.hp = Math.min(targetVeh.maxHp, targetVeh.hp + def.mods.maxHpBonus);
      }
      if (def.mods.ramBonus) m.ramBonus = Math.max(m.ramBonus, def.mods.ramBonus);
      if (def.mods.nitroBonus) {
        m.nitroBonus += def.mods.nitroBonus;
        targetVeh.maxNitro = 100 * (1 + m.nitroBonus);
        targetVeh.nitro = targetVeh.maxNitro;
      }
    }

    this.partsInstalledCount++;
    this.sound.playWrenchInstall();
    if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(35);

    if (targetVeh.id === "starter_truck_bay" && this._isStarterComplete()) {
      this.sound.playEngineStart();
      this.crankAnimTimer = 0.78;
      this.cameraShake = Math.max(this.cameraShake, 0.35);
      this._spawnSparks(targetVeh.x, targetVeh.y + 0.5, targetVeh.z, 12);
      this._flashAlert("ENGINE IGNITED! ENTER DRIVER SEAT & HIT FM-170!");
    } else {
      this._flashAlert(`SNAPPED ${def.name.toUpperCase()} -> ${partInst.socketType}`);
    }

    if (window.AndroidBridge && window.AndroidBridge.onPartInstalled) {
      window.AndroidBridge.onPartInstalled(def.id, this.partsInstalledCount);
    }

    this._updateObjectiveHud();
    this._updateVehicleHud();
  }

  _enterVehicle(v) {
    if (!v.rig.hasEngine()) {
      this._flashAlert("NO ENGINE INSTALLED (SOCKET U-03_Engine)");
      return;
    }
    if (!v.rig.hasWorkingBattery()) {
      this._flashAlert("BATTERY MISSING OR DEAD (SOCKET U-02_Battery)");
      return;
    }
    if (v.fuel <= 0) {
      this._flashAlert("FUEL TANK EMPTY — INSTALL U-05_FuelTank");
      return;
    }
    if (!this._isVehicleDriveable(v)) {
      this._flashAlert("FINISH INSTALLING STARTER PARTS FIRST!");
      return;
    }
    if (v.vx === undefined) v.vx = 0;
    if (v.vz === undefined) v.vz = 0;
    if (v.yawRate === undefined) v.yawRate = 0;
    if (v.rpm === undefined) v.rpm = 900;
    if (v.gear === undefined) v.gear = 1;
    this.activeVehicle = v;
    this.playerOwnedVehicle = v;
    v.occupied = true;
    v.rig.setAllPanelsOpen(false);
    v.rig.attachCenterSpotLight(this.playerSpotLight);
    if (v.beacon) v.beacon.visible = false;
    this.mode = "driving";
    this.playerAvatar.visible = false;
    this.cameraYaw = v.yaw;
    if (this.funnel) this.funnel.firstDriveStarted({ vehicleType: v.type || "starter_truck", elapsedS: this._funnelElapsed() });
    document.getElementById("socket-card")?.classList.add("hidden");
    this.inspectedSocket = null;
    if (this.sound && this.sound.setEngineProfile) {
      this.sound.setEngineProfile(v.type || "starter_truck");
    }
    this.sound.playEngineStart();
    if (!this._didLaunchCountdown) {
      this._didLaunchCountdown = true;
      const startAtMs = Number(this.matchConfig && this.matchConfig.matchStartAtMs) || 0;
      if (startAtMs > 0) {
        const elapsedSinceStart = (Date.now() - startAtMs) / 1000;
        const remaining = 3.2 - elapsedSinceStart;
        this._launchCountdown = remaining > 0.25 ? Math.min(3.2, remaining) : 0;
      } else {
        this._launchCountdown = 3.2;
      }
      this._lastCountdownBeep = 4;
    }
    this._refreshHudVisibility();
    this._updateObjectiveHud();
    this._updateVehicleHud();
  }

  _exitVehicle() {
    if (!this.activeVehicle) return;
    const v = this.activeVehicle;
    v.occupied = false;
    v.rig.detachCenterSpotLight();
    v.vx = 0;
    v.vz = 0;
    v.yawRate = 0;
    v.speed = 0;
    v.rpm = 850;
    v.absActive = false;
    v.tcsActive = false;
    v.stmActive = false;
    this.mode = "on_foot";
    this.playerPos.x = v.x - Math.cos(v.yaw) * 2.4;
    this.playerPos.z = v.z + Math.sin(v.yaw) * 2.4;
    this.playerPos.y = getTerrainHeight(this.playerPos.x, this.playerPos.z);
    this.playerAvatar.position.set(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    this.playerAvatar.visible = true;
    this.activeVehicle = null;
    this.driveInput = { left: false, right: false, gas: false, brake: false, nitro: false };
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this._refreshHudVisibility();
    this._updateObjectiveHud();
  }

  _openSpecModal() {
    const v = this.nearbyVehicle || this.activeVehicle || this.playerOwnedVehicle;
    if (!v) return;
    document.getElementById("spec-veh-name").textContent = `${v.rig.spec.name} (${v.rig.spec.realWorldBasis})`;
    document.getElementById("spec-engineering-notes").textContent = v.rig.spec.engineeringNote;
    const list = document.getElementById("spec-slots-list");
    list.innerHTML = "";
    const rows = [
      ["Drivetrain", v.rig.spec.driveType],
      ["Wheelbase / Track", `${v.rig.spec.wheelbase.toFixed(2)}m / ${v.rig.spec.trackWidth.toFixed(2)}m`],
      ["Tires", `Tier ${v.mods.tireTier}`],
      ["Suspension", `Tier ${v.mods.suspTier}`],
      ["Powertrain", `Tier ${v.mods.engineTier}`],
      ["Armor & Skid", `Tier ${v.mods.armorTier}`],
    ];
    rows.forEach(([k, val]) => {
      const div = document.createElement("div");
      div.className = "spec-slot-row";
      div.innerHTML = `<span>${k}</span><strong class="mono">${val}</strong>`;
      list.appendChild(div);
    });
    document.getElementById("spec-modal").classList.remove("hidden");
  }

  _refreshHudVisibility() {
    const onFootEl = document.getElementById("onfoot-controls");
    const driveEl = document.getElementById("driving-controls");
    const vehHud = document.getElementById("vehicle-hud");
    if (this.mode === "driving") {
      onFootEl.classList.add("hidden");
      driveEl.classList.remove("hidden");
      vehHud.classList.remove("hidden");
    } else {
      onFootEl.classList.remove("hidden");
      driveEl.classList.add("hidden");
      vehHud.classList.add("hidden");
    }
  }

  _updateObjectiveHud() {
    const title = document.getElementById("objective-text");
    const sub = document.getElementById("objective-sub");
    const sc = this.starterVehicle.starterChecklist;
    const doneCount = [sc.battery, sc.ignition, sc.wheels, sc.fuel].filter(Boolean).length;

    const checklistEl = document.getElementById("starter-checklist");
    if (checklistEl) {
      checklistEl.classList.toggle("hidden", doneCount >= 4);
      document.getElementById("chk-battery")?.classList.toggle("done", sc.battery);
      document.getElementById("chk-ignition")?.classList.toggle("done", sc.ignition);
      document.getElementById("chk-wheels")?.classList.toggle("done", sc.wheels);
      document.getElementById("chk-fuel")?.classList.toggle("done", sc.fuel);
    }

    const navEl = document.getElementById("nav-waypoint-pill");
    if (navEl) {
      navEl.classList.toggle("hidden", doneCount < 4);
    }

    if (doneCount < 4) {
      title.textContent = `Assemble starter parts (${doneCount}/4)`;
      sub.textContent = this.carriedPartId
        ? "Walk near truck & tap INSTALL ON CAR"
        : "Scavenge glowing parts in Starter Garage #01";
    } else if (this.mode === "on_foot" && this.partsInstalledCount <= 4) {
      title.textContent = "Starter truck is ready!";
      sub.textContent = "Tap DRIVE CAR & race east on FM-170";
    } else {
      title.textContent = "Race to the Winner's Circle";
      sub.textContent = "Beat rivals to the green rescue beam • Hit pit-stops fast";
    }
    this._updateOnboardingUi();
  }

  _updateVehicleHud() {
    const v = this.activeVehicle;
    if (!v) return;
    document.getElementById("veh-name").textContent = v.rig.spec.name.toUpperCase();
    document.getElementById("veh-layout").textContent = v.rig.spec.layoutBadge;
    const mph = Math.abs(v.speed) * 2.237;
    const isKmh = this.settings.speedUnit === "KMH";
    const speedVal = Math.round(isKmh ? mph * 1.60934 : mph);
    const unitLabel = isKmh ? "KM/H" : "MPH";
    document.getElementById("speed-readout").innerHTML = `${speedVal} <small>${unitLabel}</small>`;

    const gearEl = document.getElementById("gear-readout");
    if (gearEl) {
      gearEl.textContent = v.gear === "R" ? "R" : String(v.gear || 1);
    }
    const rpmEl = document.getElementById("rpm-bar");
    if (rpmEl) {
      const rpmPct = THREE.MathUtils.clamp(((v.rpm || 900) - 800) / 6400, 0.1, 1.0) * 100;
      rpmEl.style.width = `${rpmPct.toFixed(0)}%`;
    }
    const assistEl = document.getElementById("assist-badges");
    if (assistEl) {
      const modeTag = (this.settings.steeringMode || "normal").toUpperCase();
      const parts = [modeTag];
      if (this.settings.absEnabled) parts.push(v.absActive ? "[ABS]" : "ABS");
      if (this.settings.tcsEnabled) parts.push(v.tcsActive ? "[TCS]" : "TCS");
      if (this.settings.stmEnabled) parts.push(v.stmActive ? "[STM]" : "STM");
      assistEl.textContent = parts.join(" • ");
      assistEl.classList.toggle("engaging", Boolean(v.absActive || v.tcsActive || v.stmActive));
    }

    document.getElementById("hp-bar").style.width = `${Math.max(0, (v.hp / v.maxHp) * 100)}%`;
    document.getElementById("fuel-bar").style.width = `${Math.max(0, v.fuel)}%`;
    document.getElementById("nitro-bar").style.width = `${Math.max(0, (v.nitro / v.maxNitro) * 100)}%`;
    const batBar = document.getElementById("battery-bar");
    if (batBar && v.rig.sockets && v.rig.sockets.Socket_Battery) {
      const bat = v.rig.sockets.Socket_Battery.occupiedBy;
      batBar.style.width = `${bat ? Math.max(0, Math.min(100, bat.condition)) : 0}%`;
    }
    const lightsBtn = document.getElementById("btn-headlights");
    if (lightsBtn) {
      lightsBtn.classList.toggle("active", Boolean(this._areHeadlightsActive() && v.rig.hasWorkingBattery()));
    }
  }

  _flashAlert(msg) {
    const banner = document.getElementById("alert-banner");
    banner.textContent = msg;
    banner.classList.remove("hidden");
    clearTimeout(this._alertTimer);
    this._alertTimer = setTimeout(() => banner.classList.add("hidden"), 2800);
  }

  _spawnDust(x, y, z, colorHex = 0xd6b084) {
    const pq = this.settings.particleQuality || "high";
    if (pq === "off") return;
    if (pq === "low" && Math.random() > 0.3) return;
    const p = this.dustParticles[this.dustIdx];
    this.dustIdx = (this.dustIdx + 1) % this.dustParticles.length;
    p.active = true;
    p.life = 0.65;
    p.x = x + (Math.random() - 0.5) * 0.6;
    p.y = y + 0.25;
    p.z = z + (Math.random() - 0.5) * 0.6;
    p.vx = (Math.random() - 0.5) * 1.8;
    p.vy = 1.4 + Math.random() * 1.2;
    p.vz = (Math.random() - 0.5) * 1.8;
    this.dustInst.material.color.setHex(colorHex);
  }

  _spawnSparks(x, y, z, count = 10) {
    if (!this.sparkParticles || (this.settings.particleQuality || "high") === "off") return;
    const total = (this.settings.particleQuality || "high") === "low" ? Math.ceil(count * 0.5) : count;
    for (let i = 0; i < total; i++) {
      const s = this.sparkParticles[this.sparkIdx];
      this.sparkIdx = (this.sparkIdx + 1) % this.sparkParticles.length;
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 11;
      s.active = true;
      s.life = 0.28 + Math.random() * 0.22;
      s.x = x;
      s.y = y + 0.65;
      s.z = z;
      s.vx = Math.cos(a) * spd;
      s.vy = 2.6 + Math.random() * 5.2;
      s.vz = Math.sin(a) * spd;
    }
  }

  _spawnSmoke(x, y, z, dark = false) {
    if (!this.smokeParticles || (this.settings.particleQuality || "high") === "off") return;
    const p = this.smokeParticles[this.smokeIdx];
    this.smokeIdx = (this.smokeIdx + 1) % this.smokeParticles.length;
    p.active = true;
    p.life = dark ? 1.15 : 0.85;
    p.x = x + (Math.random() - 0.5) * 0.35;
    p.y = y + 1.15;
    p.z = z + (Math.random() - 0.5) * 0.35;
    p.vx = (Math.random() - 0.5) * 1.1;
    p.vy = dark ? 2.4 : 1.7;
    p.vz = (Math.random() - 0.5) * 1.1;
    if (this.smokeInst) {
      this.smokeInst.material.color.setHex(dark ? 0x1e293b : 0x94a3b8);
    }
  }

  _spawnDebris(x, y, z, count = 12) {
    if (!this.debrisParticles || (this.settings.particleQuality || "high") === "off") return;
    const ground = getTerrainHeight(x, z) + 0.14;
    for (let i = 0; i < count; i++) {
      const d = this.debrisParticles[this.debrisIdx];
      this.debrisIdx = (this.debrisIdx + 1) % this.debrisParticles.length;
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 11;
      d.active = true;
      d.life = 1.6 + Math.random() * 0.8;
      d.x = x;
      d.y = y + 0.9;
      d.z = z;
      d.vx = Math.cos(a) * spd;
      d.vy = 4.5 + Math.random() * 6.5;
      d.vz = Math.sin(a) * spd;
      d.rx = Math.random() * 3;
      d.ry = Math.random() * 3;
      d.vrx = (Math.random() - 0.5) * 12;
      d.vry = (Math.random() - 0.5) * 12;
      d.groundY = ground;
    }
  }

  _spawnSkidMark(x, y, z, yaw) {
    if (!this.skidMarks || (this.settings.particleQuality || "high") === "off") return;
    const m = this.skidMarks[this.skidIdx];
    this.skidIdx = (this.skidIdx + 1) % this.skidMarks.length;
    m.active = true;
    m.life = 4.5;
    m.x = x;
    m.y = y + 0.06;
    m.z = z;
    m.yaw = yaw;
  }

  _spawnDirtRut(x, y, z, yaw) {
    if (!this.dirtRuts || (this.settings.particleQuality || "high") === "off") return;
    const r = this.dirtRuts[this.rutIdx];
    this.rutIdx = (this.rutIdx + 1) % this.dirtRuts.length;
    r.active = true;
    r.life = 8.5;
    r.x = x;
    r.y = y + 0.05;
    r.z = z;
    r.yaw = yaw;
  }

  _loadGhostForTrack(trackId) {
    try {
      const raw = window.localStorage && window.localStorage.getItem(`rb_ghost_${trackId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.samples) && parsed.samples.length >= 2) {
        return parsed;
      }
    } catch {
      // ignore storage errors on restricted WebViews
    }
    return null;
  }

  _saveGhostIfBest(trackId, elapsedSec) {
    try {
      if (!window.localStorage || !this._ghostRecord || this._ghostRecord.length < 4) return;
      const existing = this._loadGhostForTrack(trackId);
      if (!existing || elapsedSec < Number(existing.timeSec || 99999)) {
        window.localStorage.setItem(
          `rb_ghost_${trackId}`,
          JSON.stringify({ timeSec: elapsedSec, samples: this._ghostRecord })
        );
      }
    } catch {
      // ignore storage quota errors
    }
  }

  _resolveColliders(entity, radius) {
    for (let i = 0; i < this.world.colliders.length; i++) {
      const c = this.world.colliders[i];
      const dx = entity.x - c.x;
      const dz = entity.z - c.z;
      const ox = c.hw + radius - Math.abs(dx);
      const oz = c.hd + radius - Math.abs(dz);
      if (ox > 0 && oz > 0) {
        if (ox < oz) {
          entity.x += dx >= 0 ? ox : -ox;
        } else {
          entity.z += dz >= 0 ? oz : -oz;
        }
        return true;
      }
    }
    return false;
  }

  _startLoop() {
    this._lastFrameTime = performance.now();
    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      if (this.paused || this.contextLost) {
        this._lastFrameTime = now;
        return;
      }
      const minInterval = Number(this.settings.targetFps) === 30 ? 31 : 0;
      const elapsedMs = now - this._lastFrameTime;
      if (minInterval > 0 && elapsedMs < minInterval) {
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, elapsedMs / 1000));
      this._lastFrameTime = now;

      if (this.mode === "showroom") {
        this._stepShowroom(dt);
      } else {
        this._step(dt, now * 0.001);
      }
      this.renderer.render(this.scene, this.camera);
      if (this.perf) this.perf.frame(now);

      if (this.settings.showFpsCounter) {
        this._fpsFrames++;
        if (now - this._fpsLastReport >= 500) {
          const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsLastReport));
          const el = document.getElementById("fps-badge");
          if (el) el.textContent = `${fps} FPS`;
          this._fpsFrames = 0;
          this._fpsLastReport = now;
        }
      }
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _stepShowroom(dt) {
    if (!this.lookDragActive && this.showroomTurntable) {
      this.showroomTurntable.rotation.y += dt * 0.34;
    }
    if (this.showroomVehicleRig) {
      if (this.showroomVehicleRig.updatePivots) this.showroomVehicleRig.updatePivots(dt);
      if (this.showroomVehicleRig.updateFan && this.showroomBuildState !== "stripped") {
        this.showroomVehicleRig.updateFan(dt, 0.14);
      }
      if (this.showroomBuildState !== "stripped") {
        // Gentle front wheel turn showcase
        const steerWave = Math.sin(performance.now() * 0.0012) * 0.22;
        this.showroomVehicleRig.wheelPivots.forEach((p, idx) => {
          if (idx < 2) p.rotation.y = steerWave;
        });
      }
    }
    const orbitDist = 5.4 / (this.showroomZoom || 1.0);
    const camX = Math.sin(this.cameraYaw) * orbitDist;
    const camZ = Math.cos(this.cameraYaw) * orbitDist;
    const camY = 1.15 + this.cameraPitch * 3.4;
    this.camera.position.lerp(new THREE.Vector3(camX, camY, camZ), Math.min(1, dt * 12));
    this.camera.lookAt(0, 0.72, 0);
  }

  _step(dt, elapsed) {
    if (this.matchEnded) return;
    if (this._launchCountdown > 0) {
      this._launchCountdown = Math.max(0, this._launchCountdown - dt);
      const cdEl = document.getElementById("countdown-overlay");
      if (cdEl) {
        if (this._launchCountdown > 0.5) {
          const num = Math.ceil(this._launchCountdown - 0.45);
          cdEl.textContent = String(Math.max(1, num));
          cdEl.classList.remove("hidden", "go");
          if (num < this._lastCountdownBeep) {
            this._lastCountdownBeep = num;
            this.sound.playPitStopService();
          }
        } else if (this._launchCountdown > 0.02) {
          cdEl.textContent = "GO!";
          cdEl.classList.remove("hidden");
          cdEl.classList.add("go");
          if (this._lastCountdownBeep !== 0) {
            this._lastCountdownBeep = 0;
            this.sound.playEngineStart();
          }
        } else {
          cdEl.classList.add("hidden");
          cdEl.classList.remove("go");
        }
      }
    }
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      return;
    }
    this.matchElapsed += dt;
    this.cameraShake = Math.max(0, this.cameraShake - dt * 2.8);
    if (this.shiftFlashTimer > 0) this.shiftFlashTimer = Math.max(0, this.shiftFlashTimer - dt);

    // Animated starter ignition crank (engine shake + headlight flash)
    if (this.crankAnimTimer > 0 && this.starterVehicle && this.starterVehicle.rig) {
      this.crankAnimTimer = Math.max(0, this.crankAnimTimer - dt);
      const pulse = Math.sin(this.crankAnimTimer * 44) * (this.crankAnimTimer / 0.78);
      this.starterVehicle.rig.chassisGroup.rotation.z = pulse * 0.055;
      this.starterVehicle.rig.chassisGroup.position.y =
        this.starterVehicle.rig.spec.rideHeight + Math.abs(pulse) * 0.08;
      if (this.starterVehicle.rig.setLights) {
        this.starterVehicle.rig.setLights({ headlightsOn: Math.floor(this.crankAnimTimer * 18) % 2 === 0 });
      }
    }

    // Pulse Winner's Circle extraction beacon & hover rescue helicopter
    if (this.world && this.world.rescueBeam) {
      this.world.rescueBeam.rotation.y += dt * 1.1;
      this.world.rescueBeam.material.opacity = 0.34 + Math.sin(elapsed * 4.2) * 0.14;
    }
    if (this.world && this.world.rescueChopper) {
      const ch = this.world.rescueChopper;
      const ud = ch.userData || {};
      ch.position.y = (ud.baseY || 18.5) + Math.sin(elapsed * 1.8) * 0.55;
      ch.rotation.y = Math.sin(elapsed * 0.4) * 0.12;
      if (ud.mainRotor) ud.mainRotor.rotation.y += dt * 18.0;
      if (ud.tailRotor) ud.tailRotor.rotation.x += dt * 26.0;
    }
    if (this.sound && this.sound.updateChopperAudio && this.world && this.world.extractionPos) {
      const listener = this.mode === "driving" && this.activeVehicle ? this.activeVehicle : this.playerPos;
      const chDist = Math.hypot(
        this.world.extractionPos.x - listener.x,
        this.world.extractionPos.z - listener.z
      );
      this.sound.updateChopperAudio(true, chDist);
    }

    // Animate floating loot crates & gold beacons
    for (let i = 0; i < this.world.lootItems.length; i++) {
      const item = this.world.lootItems[i];
      if (!item.collected && item.box) {
        item.box.rotation.y = elapsed * 1.6 + i;
        item.box.position.y = Math.sin(elapsed * 2.8 + i) * 0.12;
      }
    }
    this.world.worldVehicles.forEach((v) => {
      if (v.beacon && v.beacon.visible) {
        v.beacon.scale.setScalar(1 + Math.sin(elapsed * 3.5) * 0.07);
      }
      if (v.rig && v.rig.updatePivots) {
        v.rig.updatePivots(dt);
      }
    });

    // Bouncy physics drop for detached parts beside the car
    for (let i = this.droppedPartPhysics.length - 1; i >= 0; i--) {
      const dp = this.droppedPartPhysics[i];
      dp.vy -= 14 * dt;
      dp.item.y += dp.vy * dt;
      if (dp.item.y <= dp.groundY) {
        dp.item.y = dp.groundY;
        dp.vy *= -0.35;
        if (Math.abs(dp.vy) < 0.6) {
          this.droppedPartPhysics.splice(i, 1);
        }
      }
      if (dp.item.mesh) dp.item.mesh.position.y = dp.item.y;
    }

    // Fly-in part install animations
    for (let i = this.flyAnims.length - 1; i >= 0; i--) {
      const fa = this.flyAnims[i];
      fa.t += dt * 3.2;
      if (fa.t >= 1) {
        this.worldGroup.remove(fa.mesh);
        disposeObjectTree(fa.mesh);
        this.flyAnims.splice(i, 1);
      } else {
        fa.mesh.position.lerpVectors(fa.start, fa.end, fa.t);
        fa.mesh.position.y += Math.sin(fa.t * Math.PI) * 1.6;
        fa.mesh.rotation.y += dt * 10;
      }
    }

    // Dynamic Texas Sun, Sky Reflections, Clouds & Monsoon Weather
    const targetPos = this.mode === "driving" && this.activeVehicle ? this.activeVehicle : this.playerPos;
    this._thunderAudioCooldown = Math.max(0, this._thunderAudioCooldown - dt);
    this._pitStopAlertCooldown = Math.max(0, this._pitStopAlertCooldown - dt);
    if (this.skyWeather) {
      this.skyWeather.update(dt, this.camera, this.scene.fog, targetPos);
      const weatherPill = document.getElementById("weather-pill");
      if (weatherPill) {
        weatherPill.textContent = this.skyWeather.getWeatherLabel();
      }
      if (this.world && this.world.roadMat) {
        this.world.roadMat.roughness = THREE.MathUtils.lerp(0.84, 0.24, this.skyWeather.rainIntensity);
      }
      let thunderNow = false;
      if (this.skyWeather.lightningFlash > 0.88 && this._thunderAudioCooldown <= 0) {
        thunderNow = true;
        this._thunderAudioCooldown = 2.5;
      }
      this.sound.updateWeatherAudio(this.skyWeather.rainIntensity, thunderNow);
    }

    // Update Storm
    this.storm.update(dt);
    const phaseLabel = document.getElementById("storm-phase-label");
    phaseLabel.textContent = this.storm.getPhaseLabel();
    const rem = this.storm.getTimeRemaining();
    const mm = String(Math.floor(rem / 60)).padStart(2, "0");
    const ss = String(rem % 60).padStart(2, "0");
    document.getElementById("storm-timer").textContent = `${mm}:${ss}`;

    const px = this.mode === "driving" ? this.activeVehicle.x : this.playerPos.x;
    const pz = this.mode === "driving" ? this.activeVehicle.z : this.playerPos.z;
    const distIn = this.storm.distanceInside(px, pz);
    const zoneDistEl = document.getElementById("zone-dist");
    if (distIn < 0) {
      zoneDistEl.textContent = `STORM ${Math.ceil(-distIn)}m`;
      zoneDistEl.style.color = "#ef4444";
      if (this.activeVehicle) {
        this.activeVehicle.hp -= this.storm.getDps() * dt;
      }
    } else {
      zoneDistEl.textContent = `SAFE ${Math.round(distIn)}m`;
      zoneDistEl.style.color = "#10b981";
    }

    // Update Pit-Stop / Winner's Circle Waypoint Compass Pill
    const navEl = document.getElementById("nav-waypoint-pill");
    if (navEl && !navEl.classList.contains("hidden") && this.world && this.world.extractionPos) {
      const ext = this.world.extractionPos;
      const distMeters = Math.round(Math.hypot(ext.x - px, ext.z - pz));
      const worldBearing = Math.atan2(ext.x - px, ext.z - pz);
      const refYaw = this.mode === "driving" ? this.activeVehicle.yaw : this.cameraYaw + Math.PI;
      let rel = worldBearing - refYaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const arrows = ["\u2191", "\u2196", "\u2190", "\u2199", "\u2193", "\u2198", "\u2192", "\u2197"];
      const arrowIdx = Math.round(((rel + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8;
      const gapSuffix =
        this.lastStandings && this.lastStandings.rank > 1 && this.lastStandings.gapToLeader > 5
          ? ` • GAP ${Math.round(this.lastStandings.gapToLeader)}m`
          : " • LEADING";
      navEl.textContent = `${arrows[arrowIdx]} ${distMeters}m WINNER'S CIRCLE${gapSuffix}`;
      const progTrack = document.getElementById("race-progress-track");
      const progFill = document.getElementById("race-progress-fill");
      if (progTrack && progFill) {
        progTrack.classList.remove("hidden");
        const pct = THREE.MathUtils.clamp((1 - distMeters / Math.max(200, this.startDistanceToFinish)) * 100, 0, 100);
        progFill.style.width = `${pct.toFixed(1)}%`;
      }
    }

    // Drive-up Gas Station Pit-Stop Refuel & Chassis Patch (tracks pit-stops used)
    let insidePitNow = false;
    if (this.mode === "driving" && this.activeVehicle && this.world.servicePads) {
      const av = this.activeVehicle;
      if (Math.abs(av.speed) < 6.5 && (av.fuel < 99.5 || av.hp < av.maxHp - 0.5)) {
        for (let i = 0; i < this.world.servicePads.length; i++) {
          const pad = this.world.servicePads[i];
          if (Math.hypot(av.x - pad.x, av.z - pad.z) <= pad.radius) {
            insidePitNow = true;
            if (!this._inPitStopLastFrame) {
              this.pitStopsUsed++;
            }
            av.fuel = Math.min(100, av.fuel + 28 * dt);
            av.hp = Math.min(av.maxHp, av.hp + 15 * dt);
            this._pitStopAudioAccum += dt;
            if (this._pitStopAudioAccum >= 1.35) {
              this._pitStopAudioAccum = 0;
              this.sound.playPitStopService();
            }
            if (this._pitStopAlertCooldown <= 0) {
              this._pitStopAlertCooldown = 4.0;
              this._flashAlert(`PIT-STOP #${this.pitStopsUsed}: REFUELING & REPAIRING (RIVALS MOVING!)`);
            }
            break;
          }
        }
      }
    }
    this._inPitStopLastFrame = insidePitNow;

    // Update On-Foot or Driving
    if (this.mode === "on_foot") {
      this._stepOnFoot(dt);
    } else {
      this._stepDriving(dt);
    }

    // Update AI Racers, finish alerts & collisions
    this.aiManager.update(
      dt,
      this.storm,
      this.activeVehicle,
      (bot, byPlayer) => {
        if (byPlayer) this.takedowns++;
        const dropPool = ["wheels_t2", "suspension_t2", "engine_t2", "armor_t2", "fuel_t2"];
        this.world.spawnDropCrate(dropPool[Math.floor(Math.random() * dropPool.length)], bot.x, bot.z);
      },
      (bot, place) => {
        if (!this.botFinishers.includes(bot.id)) {
          this.botFinishers.push(bot.id);
        }
        if (place === 1) {
          this._flashAlert(`${bot.callsign.toUpperCase()} REACHED THE CHOPPER FIRST! PUSH FOR PODIUM!`);
        } else if (place <= 3) {
          this._flashAlert(`${bot.callsign.toUpperCase()} EXTRACTED (#${place})!`);
        }
        this.sound.playPitStopService();
      }
    );

    // Check highway checkpoint gates along FM-170
    if (this.mode === "driving" && this.activeVehicle && this.world && this.world.checkpoints) {
      const av = this.activeVehicle;
      for (let i = 0; i < this.world.checkpoints.length; i++) {
        const cp = this.world.checkpoints[i];
        if (!cp.crossed && Math.hypot(av.x - cp.x, av.z - cp.z) < cp.radius) {
          cp.crossed = true;
          this.crossedCheckpoints++;
          if (cp.glowMat) cp.glowMat.color.setHex(0x10b981);
          av.nitro = Math.min(av.maxNitro, av.nitro + 22);
          this.sound.playPitStopService();
          this._flashAlert(`${cp.label} CLEARED! +22 NITRO`);
          if (this.funnel) {
            this.funnel.checkpointReached({
              index: i,
              label: cp.label,
              crossed: this.crossedCheckpoints,
              total: this.world.checkpoints.length,
              elapsedS: this._funnelElapsed(),
              rank: Math.round(this.lastStandings?.rank || 0),
            });
          }
          this._updateOnboardingUi();
        }
      }
    }

    // Check vehicular collisions with AI bots (momentum-based impulse + sparks + shake)
    if (this.mode === "driving" && this.activeVehicle) {
      const v = this.activeVehicle;
      this.topSpeedMps = Math.max(this.topSpeedMps, Math.abs(v.speed));
      this.aiManager.bots.forEach((bot) => {
        if (!bot.alive || bot.finished) return;
        const dx = bot.x - v.x;
        const dz = bot.z - v.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 3.25 && dist > 0.01) {
          const nx = dx / dist;
          const nz = dz / dist;
          const push = (3.25 - dist) * 0.56;
          v.x -= nx * push;
          v.z -= nz * push;
          bot.x += nx * push;
          bot.z += nz * push;

          const m1 = v.rig.spec.mass || 1900;
          const m2 = bot.rig.spec.mass || 1900;
          const totalM = m1 + m2;
          const rvx = (bot.vx || 0) - v.vx;
          const rvz = (bot.vz || 0) - v.vz;
          const relNormal = rvx * nx + rvz * nz;
          const impactMag = Math.abs(relNormal) + Math.abs(v.speed - bot.speed) * 0.32;

          if (relNormal < 0) {
            const j = -1.35 * relNormal;
            v.vx -= (j * (m2 / totalM)) * nx;
            v.vz -= (j * (m2 / totalM)) * nz;
            v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
            bot.x += nx * (j * (m1 / totalM) * 0.045);
            bot.z += nz * (j * (m1 / totalM) * 0.045);
            bot.speed = Math.max(0, bot.speed - (m1 / totalM) * Math.abs(relNormal) * 0.4);
          }

          if (impactMag > 5.5) {
            const dmgToBot = impactMag * (1.25 + v.mods.ramBonus) * (m1 / 1850);
            const dmgToSelf = impactMag * Math.max(0.22, 0.65 - v.mods.ramBonus * 0.45);
            bot.hp -= dmgToBot;
            v.hp -= dmgToSelf;
            const hitX = (v.x + bot.x) * 0.5;
            const hitZ = (v.z + bot.z) * 0.5;
            this._spawnSparks(hitX, v.y, hitZ, 12);
            this.cameraShake = Math.min(1.0, this.cameraShake + Math.min(0.75, impactMag / 22));
            if (impactMag > 14) this.hitStopTimer = 0.042;
            this.sound.playImpact(Math.min(1, impactMag / 24));
            if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(45);
            if (bot.hp <= 0) {
              bot.alive = false;
              bot.rig.root.visible = false;
              this.takedowns++;
              this._spawnSparks(bot.x, bot.y, bot.z, 24);
              this._spawnDebris(bot.x, bot.y, bot.z, 14);
              this.sound.playExplosion();
              this.hitStopTimer = 0.065;
              this.cameraShake = Math.min(1.0, this.cameraShake + 0.65);
              this._flashAlert(`WRECKED ${bot.callsign.toUpperCase()}! +DROP CRATE`);
              this.world.spawnDropCrate("fuel_t2", bot.x, bot.z);
            }
          }
        }
      });

      // Player <-> Remote Human Player collisions (local bounce & juice; remote owner syncs HP)
      this.remotePlayers.forEach((rp) => {
        if (!rp.alive) return;
        const dx = rp.x - v.x;
        const dz = rp.z - v.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 3.25 && dist > 0.01) {
          const nx = dx / dist;
          const nz = dz / dist;
          const push = (3.25 - dist) * 0.65;
          v.x -= nx * push;
          v.z -= nz * push;

          const m1 = v.rig.spec.mass || 1900;
          const m2 = (rp.rig && rp.rig.spec && rp.rig.spec.mass) || 1900;
          const totalM = m1 + m2;
          const rpVx = Math.sin(rp.yaw) * (rp.speed || 0);
          const rpVz = Math.cos(rp.yaw) * (rp.speed || 0);
          const rvx = rpVx - v.vx;
          const rvz = rpVz - v.vz;
          const relNormal = rvx * nx + rvz * nz;
          const impactMag = Math.abs(relNormal) + Math.abs(v.speed - (rp.speed || 0)) * 0.28;

          if (relNormal < 0) {
            const j = -1.3 * relNormal;
            v.vx -= (j * (m2 / totalM)) * nx;
            v.vz -= (j * (m2 / totalM)) * nz;
            v.speed = v.vx * Math.sin(v.yaw) + v.vz * Math.cos(v.yaw);
          }

          if (impactMag > 5.5) {
            const dmgToSelf = impactMag * Math.max(0.2, 0.58 - v.mods.ramBonus * 0.4);
            v.hp -= dmgToSelf;
            this._spawnSparks((v.x + rp.x) * 0.5, v.y, (v.z + rp.z) * 0.5, 12);
            this.cameraShake = Math.min(1.0, this.cameraShake + Math.min(0.7, impactMag / 22));
            if (impactMag > 14) this.hitStopTimer = 0.038;
            this.sound.playImpact(Math.min(1, impactMag / 24));
            if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(45);
          }
        }
      });
    }

    // Update Remote Human Players: snapshot interpolation (~120 ms behind), dead-reckoning
    // extrapolation when updates are late, decaying error correction + snap on large error.
    const netNowMs = performance.now();
    this.remotePlayers.forEach((rp) => {
      if (!rp.alive) return;
      const sample = rp.track ? sampleAt(rp.track, netNowMs) : null;
      if (!sample) return;
      const vis = smoothVisual(rp.track, sample, dt);
      rp.x = vis.x;
      rp.y = vis.y;
      rp.z = vis.z;
      rp.yaw = vis.yaw;
      rp.speed = sample.speed;
      rp.stale = isTrackStale(rp.track, netNowMs);
      const spd = rp.speed || 0;
      rp.rig.root.position.set(rp.x, rp.y, rp.z);
      rp.rig.root.rotation.y = rp.yaw;
      if (rp.rig.wheelMeshes && rp.rig.spec) {
        rp.wheelSpin = (rp.wheelSpin || 0) + (spd / rp.rig.spec.wheelRadius) * dt;
        for (let i = 0; i < rp.rig.wheelMeshes.length; i++) {
          if (rp.rig.wheelMeshes[i]) rp.rig.wheelMeshes[i].rotation.x = rp.wheelSpin;
        }
      }
    });

    // Update Dust & Spark Particle Pools
    const dummy = new THREE.Object3D();
    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      if (!p.active) {
        dummy.position.set(0, -100, 0);
        dummy.scale.setScalar(0.01);
      } else {
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          dummy.position.set(p.x, p.y, p.z);
          dummy.scale.setScalar(1 + (0.65 - p.life) * 2.2);
        }
      }
      dummy.updateMatrix();
      this.dustInst.setMatrixAt(i, dummy.matrix);
    }
    this.dustInst.instanceMatrix.needsUpdate = true;

    if (this.sparkInst && this.sparkParticles) {
      for (let i = 0; i < this.sparkParticles.length; i++) {
        const s = this.sparkParticles[i];
        if (!s.active) {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          s.life -= dt;
          if (s.life <= 0) {
            s.active = false;
            dummy.position.set(0, -100, 0);
            dummy.scale.setScalar(0.01);
          } else {
            s.vy -= 18 * dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.z += s.vz * dt;
            dummy.position.set(s.x, s.y, s.z);
            dummy.rotation.set(s.vx * 0.1, s.vz * 0.1, 0);
            dummy.scale.setScalar(Math.max(0.25, s.life * 2.4));
          }
        }
        dummy.updateMatrix();
        this.sparkInst.setMatrixAt(i, dummy.matrix);
      }
      dummy.rotation.set(0, 0, 0);
      this.sparkInst.instanceMatrix.needsUpdate = true;
    }

    // Update Hood Damage Smoke Pool
    if (this.smokeInst && this.smokeParticles) {
      for (let i = 0; i < this.smokeParticles.length; i++) {
        const p = this.smokeParticles[i];
        if (!p.active) {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          p.life -= dt;
          if (p.life <= 0) {
            p.active = false;
            dummy.position.set(0, -100, 0);
            dummy.scale.setScalar(0.01);
          } else {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            dummy.position.set(p.x, p.y, p.z);
            dummy.scale.setScalar(0.85 + (1.15 - Math.min(1.15, p.life)) * 1.9);
          }
        }
        dummy.updateMatrix();
        this.smokeInst.setMatrixAt(i, dummy.matrix);
      }
      this.smokeInst.instanceMatrix.needsUpdate = true;
    }

    // Update Wreck Debris Pool
    if (this.debrisInst && this.debrisParticles) {
      for (let i = 0; i < this.debrisParticles.length; i++) {
        const d = this.debrisParticles[i];
        if (!d.active) {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          d.life -= dt;
          if (d.life <= 0) {
            d.active = false;
            dummy.position.set(0, -100, 0);
            dummy.scale.setScalar(0.01);
          } else {
            d.vy -= 18 * dt;
            d.x += d.vx * dt;
            d.y += d.vy * dt;
            d.z += d.vz * dt;
            if (d.y < d.groundY) {
              d.y = d.groundY;
              d.vy *= -0.35;
              d.vx *= 0.65;
              d.vz *= 0.65;
            }
            d.rx += d.vrx * dt;
            d.ry += d.vry * dt;
            dummy.position.set(d.x, d.y, d.z);
            dummy.rotation.set(d.rx, d.ry, 0);
            dummy.scale.setScalar(1);
          }
        }
        dummy.updateMatrix();
        this.debrisInst.setMatrixAt(i, dummy.matrix);
      }
      dummy.rotation.set(0, 0, 0);
      this.debrisInst.instanceMatrix.needsUpdate = true;
    }

    // Update Skid Marks / Dirt Ruts Pool
    if (this.skidInst && this.skidMarks) {
      for (let i = 0; i < this.skidMarks.length; i++) {
        const m = this.skidMarks[i];
        if (!m.active) {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          m.life -= dt;
          if (m.life <= 0) {
            m.active = false;
            dummy.position.set(0, -100, 0);
            dummy.scale.setScalar(0.01);
          } else {
            dummy.position.set(m.x, m.y, m.z);
            dummy.rotation.set(0, m.yaw, 0);
            dummy.scale.setScalar(1);
          }
        }
        dummy.updateMatrix();
        this.skidInst.setMatrixAt(i, dummy.matrix);
      }
      dummy.rotation.set(0, 0, 0);
      this.skidInst.instanceMatrix.needsUpdate = true;
    }

    // Update Off-Road Dirt Tire Ruts Pool
    if (this.rutInst && this.dirtRuts) {
      for (let i = 0; i < this.dirtRuts.length; i++) {
        const r = this.dirtRuts[i];
        if (!r.active) {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.01);
        } else {
          r.life -= dt;
          if (r.life <= 0) {
            r.active = false;
            dummy.position.set(0, -100, 0);
            dummy.scale.setScalar(0.01);
          } else {
            dummy.position.set(r.x, r.y, r.z);
            dummy.rotation.set(0, r.yaw, 0);
            dummy.scale.setScalar(1);
          }
        }
        dummy.updateMatrix();
        this.rutInst.setMatrixAt(i, dummy.matrix);
      }
      dummy.rotation.set(0, 0, 0);
      this.rutInst.instanceMatrix.needsUpdate = true;
    }

    // Record & Replay Personal Best Ghost Car
    if (this.mode === "driving" && this.activeVehicle && !this.matchEnded) {
      this._ghostRecordAccum += dt;
      if (this._ghostRecordAccum >= 0.5 && this._ghostRecord.length < 600) {
        this._ghostRecordAccum = 0;
        const av = this.activeVehicle;
        this._ghostRecord.push([
          Math.round(this.matchElapsed * 10) / 10,
          Math.round(av.x * 10) / 10,
          Math.round(av.y * 10) / 10,
          Math.round(av.z * 10) / 10,
          Math.round(av.yaw * 100) / 100,
        ]);
      }
    }
    if (this._ghostMesh && this._ghostPlayback && this._ghostPlayback.samples.length >= 2) {
      const samples = this._ghostPlayback.samples;
      const t = this.matchElapsed;
      if (this.mode === "driving" && !this.matchEnded && t <= samples[samples.length - 1][0]) {
        let idx = 0;
        while (idx < samples.length - 2 && samples[idx + 1][0] < t) idx++;
        const a = samples[idx];
        const b = samples[idx + 1];
        const span = Math.max(0.01, b[0] - a[0]);
        const f = THREE.MathUtils.clamp((t - a[0]) / span, 0, 1);
        this._ghostMesh.position.set(
          THREE.MathUtils.lerp(a[1], b[1], f),
          THREE.MathUtils.lerp(a[2], b[2], f),
          THREE.MathUtils.lerp(a[3], b[3], f)
        );
        let dYaw = b[4] - a[4];
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        this._ghostMesh.rotation.y = a[4] + dYaw * f;
        this._ghostMesh.visible = true;
      } else {
        this._ghostMesh.visible = false;
      }
    }

    // Update Diegetic 3D Guide Arrow above player car pointing to next checkpoint or Winner's Circle
    if (this.guideArrow) {
      if (this.mode === "driving" && this.activeVehicle && this.world && this.world.extractionPos) {
        let target = this.world.extractionPos;
        if (this.world.checkpoints) {
          const nextCp = this.world.checkpoints.find((c) => !c.crossed);
          if (nextCp) target = nextCp;
        }
        const av = this.activeVehicle;
        this.guideArrow.visible = true;
        this.guideArrow.position.set(av.x, av.y + 3.45 + Math.sin(elapsed * 5.0) * 0.12, av.z);
        this.guideArrow.rotation.y = Math.atan2(target.x - av.x, target.z - av.z);
      } else {
        this.guideArrow.visible = false;
      }
    }

    // Live Race Standings, Checkpoints & Win/Loss Evaluation (First to Winner's Circle wins!)
    const playerEntity = this.mode === "driving" && this.activeVehicle ? this.activeVehicle : this.playerPos;
    const standings = this.aiManager.getStandings(playerEntity);
    this.lastStandings = standings;
    const aliveBots = this.aiManager.bots.filter((b) => b.alive && !b.finished).length;
    const aliveRemotes = Array.from(this.remotePlayers.values()).filter((r) => r.alive).length;
    const totalRacing = 1 + aliveBots + aliveRemotes;

    const posEl = document.getElementById("race-pos-badge");
    if (posEl) {
      posEl.textContent = `POS ${standings.rank}/${standings.total}`;
    }
    const cpEl = document.getElementById("cp-badge");
    if (cpEl && this.world && this.world.checkpoints) {
      cpEl.textContent = `CP ${this.crossedCheckpoints}/${this.world.checkpoints.length}`;
    }
    document.getElementById("alive-counter").textContent = `${totalRacing} RACING`;

    if (this.activeVehicle && this.world && this.world.extractionPos) {
      const ext = this.world.extractionPos;
      if (Math.hypot(this.activeVehicle.x - ext.x, this.activeVehicle.z - ext.z) < ext.radius) {
        const finalPlace = this.botFinishers.length + 1;
        this._finishMatch(finalPlace === 1, finalPlace, "extracted");
        return;
      }
    }

    if (this.activeVehicle && this.activeVehicle.hp <= 0) {
      this._finishMatch(false, Math.max(this.botFinishers.length + 1, standings.rank), "wrecked");
    } else if (totalRacing <= 1 && (!this.world || !this.world.extractionPos)) {
      this._finishMatch(true, 1, "extracted");
    }

    this._renderMinimap();
    this._syncCloudState(dt);
  }

  _stepOnFoot(dt) {
    this.sound.updateEngine(false, 0, 0);
    this.sound.updateSurfaceAudio(false, 0, 0, false);

    const walkSpeed = 7.8;
    const mag = Math.hypot(this.moveVec.x, this.moveVec.y);
    if (mag > 0.08) {
      // Move relative to camera yaw
      const fwdX = -Math.sin(this.cameraYaw);
      const fwdZ = -Math.cos(this.cameraYaw);
      const rightX = Math.cos(this.cameraYaw);
      const rightZ = -Math.sin(this.cameraYaw);

      const vx = (rightX * this.moveVec.x - fwdX * this.moveVec.y) * walkSpeed;
      const vz = (rightZ * this.moveVec.x - fwdZ * this.moveVec.y) * walkSpeed;

      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x + vx * dt, -2300, 2300);
      this.playerPos.z = THREE.MathUtils.clamp(this.playerPos.z + vz * dt, -2300, 2300);
      this._resolveColliders(this.playerPos, 0.55);
      this.playerYaw = Math.atan2(vx, vz);
    }
    this.playerPos.y = getTerrainHeight(this.playerPos.x, this.playerPos.z);
    this.playerAvatar.position.set(this.playerPos.x, this.playerPos.y, this.playerPos.z);
    this.playerAvatar.rotation.y = this.playerYaw;

    // Proximity to loot crates
    let bestLoot = null;
    let bestLootDist = 3.4;
    for (let i = 0; i < this.world.lootItems.length; i++) {
      const item = this.world.lootItems[i];
      if (item.collected) continue;
      const d = Math.hypot(item.x - this.playerPos.x, item.z - this.playerPos.z);
      if (d < bestLootDist) {
        bestLootDist = d;
        bestLoot = item;
      }
    }
    this.nearbyLoot = bestLoot;

    const interactWrap = document.getElementById("interact-wrap");
    if (bestLoot && !this.carriedPartId) {
      const def = PART_CATALOG[bestLoot.partId];
      document.getElementById("interact-label").textContent = `PICK UP ${def.name.toUpperCase()}`;
      document.getElementById("interact-sub").textContent = `${def.tierLabel} • ${PART_SLOTS[def.slot]}`;
      interactWrap.classList.remove("hidden");
    } else {
      interactWrap.classList.add("hidden");
    }

    // Proximity to driveable/starter vehicles
    let nearVeh = null;
    let nearVehDist = 6.2;
    this.world.worldVehicles.forEach((v) => {
      const d = Math.hypot(v.x - this.playerPos.x, v.z - this.playerPos.z);
      if (d < nearVehDist) {
        nearVehDist = d;
        nearVeh = v;
      }
    });
    this.nearbyVehicle = nearVeh;

    const enterBtn = document.getElementById("btn-enter-car");
    const specBtn = document.getElementById("btn-inspect-car");
    if (nearVeh) {
      specBtn.classList.remove("hidden");
      if (this._isVehicleDriveable(nearVeh)) {
        enterBtn.textContent = nearVeh.id === "starter_truck_bay" ? "DRIVE TRUCK" : `DRIVE ${nearVeh.rig.spec.layoutBadge}`;
        enterBtn.classList.remove("hidden");
      } else {
        enterBtn.classList.add("hidden");
      }
    } else {
      enterBtn.classList.add("hidden");
      specBtn.classList.add("hidden");
    }

    // Smooth third-person over-shoulder camera
    const camDist = 5.4;
    const targetCamX = this.playerPos.x + Math.sin(this.cameraYaw) * camDist;
    const targetCamZ = this.playerPos.z + Math.cos(this.cameraYaw) * camDist;
    const targetCamY = this.playerPos.y + 2.2 + this.cameraPitch * 3.2;

    this.camera.position.lerp(new THREE.Vector3(targetCamX, targetCamY, targetCamZ), Math.min(1, dt * 10));
    this.camera.lookAt(this.playerPos.x, this.playerPos.y + 1.25, this.playerPos.z);
  }

  _stepDriving(dt) {
    const v = this.activeVehicle;
    const spec = v.rig.spec;
    const mods = v.mods;

    if (v.vx === undefined) v.vx = Math.sin(v.yaw) * (v.speed || 0);
    if (v.vz === undefined) v.vz = Math.cos(v.yaw) * (v.speed || 0);
    if (v.yawRate === undefined) v.yawRate = 0;

    // Forza Horizon 4 & 5 Assistance Settings
    const steerMode = this.settings.steeringMode || "normal"; // "assisted" | "normal" | "simulation"
    const absOn = this.settings.absEnabled !== false;
    const tcsOn = this.settings.tcsEnabled !== false;
    const stmOn = this.settings.stmEnabled !== false;
    const steerSens = Number(this.settings.steeringSensitivity) || 1.0;
    const assistBlend = THREE.MathUtils.clamp(Number(this.settings.steeringAssist) ?? 0.45, 0, 1);

    const throttle = (this.driveInput.gas ? 1 : 0) - (this.driveInput.brake ? 1 : 0);
    const btnSteer = (this.driveInput.left ? 1 : 0) - (this.driveInput.right ? 1 : 0);
    const rawSteer =
      this.steerModeInput === "slider"
        ? this.steerSliderValue
        : this.steerModeInput === "tilt"
        ? this.tiltSteerValue
        : btnSteer;
    const nitroDisabled = this.settings.activeDailyModifier === "no_nitro";
    this._noNitroAlertCooldown = Math.max(0, this._noNitroAlertCooldown - dt);
    if (nitroDisabled && this.driveInput.nitro && this._noNitroAlertCooldown <= 0) {
      this._noNitroAlertCooldown = 2.5;
      this._flashAlert("DAILY MODIFIER: NITRO LOCKED");
    }
    const usingNitro = !nitroDisabled && this.driveInput.nitro && v.nitro > 1 && throttle > 0;

    // Drafting / Slipstreaming behind an AI rival within 22m
    let draftingNow = false;
    if (throttle > 0 && v.speed > 10 && this.aiManager && this.aiManager.bots) {
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      for (let i = 0; i < this.aiManager.bots.length; i++) {
        const bot = this.aiManager.bots[i];
        if (!bot.alive || bot.finished) continue;
        const bx = bot.x - v.x;
        const bz = bot.z - v.z;
        const dist = Math.hypot(bx, bz);
        if (dist > 4.2 && dist < 23) {
          const dot = (bx * fx + bz * fz) / dist;
          if (dot > 0.91) {
            draftingNow = true;
            break;
          }
        }
      }
    }
    this.isDrafting = draftingNow;
    const draftBadge = document.getElementById("draft-badge");
    if (draftBadge) draftBadge.classList.toggle("hidden", !draftingNow);

    if (usingNitro) {
      v.nitro = Math.max(0, v.nitro - 24 * dt);
    } else {
      v.nitro = Math.min(v.maxNitro, v.nitro + (draftingNow ? 14 : 6) * dt);
    }

    // Surface + dynamic weather tire friction (wet Texas highway vs dry caliche dirt)
    const tune = computeTuningModifiers(this.settings.tuningPreset || "balanced");
    const onRoad = isOnRoad(v.x, v.z);
    const weatherGrip = this.skyWeather ? this.skyWeather.getRoadGripMultiplier() : 1.0;
    const baseOffroad = THREE.MathUtils.clamp(spec.offroadRetention + mods.offroadGrip + tune.offroadBonus, 0.45, 1.0);
    const surfaceGrip = onRoad
      ? 1.05 * weatherGrip
      : baseOffroad * (0.94 + weatherGrip * 0.06);

    const wheelState = v.rig.getMissingWheelTilt
      ? v.rig.getMissingWheelTilt()
      : { missingCount: 0, pitchOffset: 0, rollOffset: 0, steerPull: 0, speedMult: 1 };

    const maxSpeed =
      (spec.baseMaxSpeed + mods.maxSpeedBonus + tune.maxSpeedDelta + (usingNitro ? 10.5 : 0) + (draftingNow ? 5.2 : 0)) *
      (onRoad ? 1.0 : Math.min(1.0, baseOffroad + 0.06)) *
      wheelState.speedMult;
    const baseAccel =
      spec.baseAccel *
      tune.accelMult *
      (1 + mods.accelBonus) *
      (usingNitro ? 1.48 : 1.0) *
      (draftingNow ? 1.18 : 1.0) *
      (wheelState.missingCount > 0 ? 0.78 : 1.0);

    // Local body basis vectors (forward = (sin yaw, cos yaw), right = (cos yaw, -sin yaw))
    const fwdX = Math.sin(v.yaw);
    const fwdZ = Math.cos(v.yaw);
    const rightX = Math.cos(v.yaw);
    const rightZ = -Math.sin(v.yaw);

    let vFwd = v.vx * fwdX + v.vz * fwdZ;
    let vLat = v.vx * rightX + v.vz * rightZ;

    // 6-Speed Automatic Transmission & realistic RPM curve
    let gear = 1;
    let rpmNorm = 0.16;
    if (vFwd < -0.6 && throttle <= 0) {
      gear = "R";
      rpmNorm = THREE.MathUtils.clamp(0.2 + Math.abs(vFwd) / 14, 0.2, 0.92);
    } else {
      const ratios = [0, 0.17, 0.32, 0.49, 0.67, 0.84, 1.02];
      const spdNorm = THREE.MathUtils.clamp(Math.abs(vFwd) / Math.max(18, maxSpeed), 0, 1.05);
      for (let g = 1; g <= 6; g++) {
        if (spdNorm <= ratios[g] || g === 6) {
          gear = g;
          const prevR = ratios[g - 1];
          const span = Math.max(0.12, ratios[g] - prevR);
          rpmNorm = THREE.MathUtils.clamp(0.28 + ((spdNorm - prevR) / span) * 0.68, 0.18, 0.99);
          break;
        }
      }
    }
    const upshifted = typeof gear === "number" && typeof this.lastGear === "number" && gear > this.lastGear && throttle > 0;
    if (upshifted) {
      this.shiftFlashTimer = 0.14;
    }
    this._blowoffCooldown = Math.max(0, (this._blowoffCooldown || 0) - dt);
    if (
      ((this._wasBoosting && (!usingNitro || throttle <= 0)) || (upshifted && usingNitro)) &&
      this._blowoffCooldown <= 0
    ) {
      if (this.sound && this.sound.playTurboBlowoff) {
        this.sound.playTurboBlowoff(usingNitro ? 0.9 : 0.65);
      }
      this._blowoffCooldown = 0.75;
    }
    this._wasBoosting = usingNitro || (throttle > 0 && rpmNorm > 0.78 && mods.engineTier >= 1);
    this.lastGear = gear;
    v.gear = gear;
    v.rpm = Math.round(850 + rpmNorm * 6250);

    // Longitudinal drive/brake forces + Forza TCS & ABS
    v.absActive = false;
    v.tcsActive = false;
    v.stmActive = false;

    const slipAngle = Math.atan2(vLat, Math.max(3.5, Math.abs(vFwd)));
    const slipRatio = Math.abs(vLat) / Math.max(4.0, Math.abs(vFwd));
    let longForce = 0;

    if (v.fuel <= 0) {
      longForce = -vFwd * 1.4;
    } else if (throttle > 0) {
      const gearTorqueCurve = 1.18 - rpmNorm * 0.22;
      let driveForce = baseAccel * gearTorqueCurve * Math.min(1.08, surfaceGrip);
      // RWD / high-power wheelspin when cornering on loose dirt/wet pavement
      const driveSlipPenalty = spec.driveType === "RWD" ? 1.45 : spec.driveType === "4WD" ? 0.85 : 0.72;
      const wheelspinRisk = (Math.abs(slipAngle) > 0.16 || !onRoad || weatherGrip < 0.9) && Math.abs(vFwd) > 4;
      if (wheelspinRisk && tcsOn) {
        driveForce *= 0.82;
        v.tcsActive = true;
      } else if (wheelspinRisk && !tcsOn) {
        // Without TCS, rear kicks out slightly with wheelspin dust
        v.yawRate += rawSteer * 0.42 * driveSlipPenalty * dt;
      }
      longForce = driveForce;
      v.fuel = Math.max(0, v.fuel - (0.34 + (usingNitro ? 0.24 : 0)) * dt);
    } else if (throttle < 0) {
      if (vFwd > 1.2) {
        // Braking forward motion: ABS modulates peak braking without locking front wheels
        if (absOn) {
          longForce = -baseAccel * 1.95 * Math.min(1.06, surfaceGrip);
          if (Math.abs(rawSteer) > 0.1 && vFwd > 10) v.absActive = true;
        } else {
          // Locked brakes lose slight peak grip and induce understeer
          longForce = -baseAccel * 1.62 * Math.min(0.95, surfaceGrip);
        }
      } else {
        longForce = -baseAccel * 0.78;
      }
    } else {
      // Rolling resistance & engine braking
      longForce = -vFwd * (onRoad ? 0.34 : 0.88);
    }

    // Dynamic aerodynamic drag + top-speed cap
    const aeroDrag = (vFwd * Math.abs(vFwd)) * (baseAccel / (maxSpeed * maxSpeed));
    vFwd += (longForce - aeroDrag) * dt;
    if (throttle <= 0 && vFwd < -14) vFwd = -14;

    // Weight transfer (positive on braking loads front axle; positive throttle squats rear)
    const loadShift = THREE.MathUtils.clamp(-throttle * 0.18, -0.22, 0.24);

    // Forza Steering Mode: Assisted / Normal / Simulation countersteer + speed sensitivity
    const speedRatio = THREE.MathUtils.clamp(Math.abs(vFwd) / 36, 0, 1);
    const maxSteerAngle = THREE.MathUtils.lerp(0.54, 0.26, speedRatio * (0.55 + assistBlend * 0.35));
    let desiredSteer = rawSteer * maxSteerAngle * steerSens;

    if (steerMode === "assisted") {
      desiredSteer -= THREE.MathUtils.clamp(slipAngle * (0.65 + assistBlend * 0.3), -0.35, 0.35);
      // Slight gentle braking aid into hard slides if over-speeding off-track
      if (Math.abs(slipAngle) > 0.45 && Math.abs(vFwd) > 22) {
        vFwd *= 1 - 0.35 * dt;
      }
    } else if (steerMode === "normal") {
      desiredSteer -= THREE.MathUtils.clamp(slipAngle * (0.38 + assistBlend * 0.22), -0.25, 0.25);
    }
    // In "simulation" mode, zero hidden countersteer — pure driver reaction!

    const steerRate = steerMode === "simulation" ? 13.5 : 9.5 + assistBlend * 4.5;
    const pulledSteer = desiredSteer + wheelState.steerPull * THREE.MathUtils.clamp(Math.abs(vFwd) / 14, 0, 1);
    v.steerAngle = THREE.MathUtils.lerp(v.steerAngle, THREE.MathUtils.clamp(pulledSteer, -0.58, 0.58), Math.min(1, dt * steerRate));

    // Yaw rate & lateral cornering physics
    const lockPenalty = !absOn && throttle < 0 && vFwd > 6 ? 0.38 : 1.0;
    const frontGrip = (1.0 + loadShift * 0.55) * surfaceGrip * lockPenalty * (1 + mods.handlingBonus * 0.7);
    const targetYawRate =
      Math.abs(vFwd) > 0.4
        ? (v.steerAngle / 0.44) * spec.turnRate * frontGrip * THREE.MathUtils.clamp(Math.abs(vFwd) / 7.5, 0.25, 1.0) * (vFwd >= -0.1 ? 1 : -1)
        : 0;

    // STM (Forza Stability Management) damps excessive oversteer / tank-slappers
    const lateralGripRate = (onRoad ? 6.4 : 4.2 + mods.offroadGrip * 3.0) * surfaceGrip * (1 + mods.handlingBonus * 0.4);
    let stmYawDamp = 0;
    if (stmOn && (Math.abs(slipAngle) > 0.22 || slipRatio > 0.24) && Math.abs(vFwd) > 6) {
      stmYawDamp = -vLat * 0.16;
      v.stmActive = true;
      vLat *= Math.max(0, 1 - dt * (lateralGripRate + 3.4));
    } else {
      vLat *= Math.max(0, 1 - dt * lateralGripRate);
    }

    const yawInertia = steerMode === "simulation" ? 7.5 : 10.5;
    v.yawRate = THREE.MathUtils.lerp(v.yawRate, targetYawRate + stmYawDamp, Math.min(1, dt * yawInertia));
    v.yaw += v.yawRate * dt;

    // Reconstruct world-space velocity from updated heading & damped lateral velocity
    const newFwdX = Math.sin(v.yaw);
    const newFwdZ = Math.cos(v.yaw);
    const newRightX = Math.cos(v.yaw);
    const newRightZ = -Math.sin(v.yaw);

    v.vx = newFwdX * vFwd + newRightX * vLat;
    v.vz = newFwdZ * vFwd + newRightZ * vLat;
    v.speed = vFwd;

    v.x = THREE.MathUtils.clamp(v.x + v.vx * dt, -2300, 2300);
    v.z = THREE.MathUtils.clamp(v.z + v.vz * dt, -2300, 2300);

    const hitWall = this._resolveColliders(v, 1.75);
    if (hitWall && Math.hypot(v.vx, v.vz) > 7.5) {
      const impactSpd = Math.hypot(v.vx, v.vz);
      v.hp -= impactSpd * Math.max(0.2, 0.55 - mods.ramBonus * 0.35);
      v.vx *= -0.28;
      v.vz *= -0.28;
      v.speed *= -0.28;
      this._spawnSparks(v.x, v.y, v.z, 10);
      this.cameraShake = Math.min(1.0, this.cameraShake + Math.min(0.6, impactSpd / 28));
      this.sound.playImpact(0.55);
      if (this.settings.hapticsEnabled && navigator.vibrate) navigator.vibrate(40);
    }

    // 4-Corner Terrain Slope Alignment (FL, FR, RL, RR) for realistic West Texas hills & ditches
    const halfWB = spec.wheelbase * 0.5;
    const halfTW = spec.trackWidth * 0.5;
    const yFL = getTerrainHeight(v.x + newFwdX * halfWB - newRightX * halfTW, v.z + newFwdZ * halfWB - newRightZ * halfTW);
    const yFR = getTerrainHeight(v.x + newFwdX * halfWB + newRightX * halfTW, v.z + newFwdZ * halfWB + newRightZ * halfTW);
    const yRL = getTerrainHeight(v.x - newFwdX * halfWB - newRightX * halfTW, v.z - newFwdZ * halfWB - newRightZ * halfTW);
    const yRR = getTerrainHeight(v.x - newFwdX * halfWB + newRightX * halfTW, v.z - newFwdZ * halfWB + newRightZ * halfTW);

    const groundY = (yFL + yFR + yRL + yRR) * 0.25;
    const terrainPitch = Math.atan2((yRL + yRR) * 0.5 - (yFL + yFR) * 0.5, spec.wheelbase);
    const terrainRoll = Math.atan2((yFL + yRL) * 0.5 - (yFR + yRR) * 0.5, spec.trackWidth);

    // Dune / crest vertical launch + Airtime Nitro Refill
    if (v.vy === undefined) v.vy = 0;
    const prevGround = v.lastGroundY !== undefined ? v.lastGroundY : groundY;
    const slopeVy = (groundY - prevGround) / Math.max(0.008, dt);
    v.lastGroundY = groundY;
    if (v.y <= groundY + 0.08 && slopeVy > 2.2 && Math.abs(vFwd) > 15) {
      v.vy = Math.min(10.5, slopeVy * 0.72);
    }
    if (v.vy > 0 || v.y > groundY + 0.08) {
      v.vy -= 17.5 * dt;
      v.y += v.vy * dt;
      this.airTime += dt;
      if (v.y <= groundY) {
        v.y = groundY;
        if (this.airTime > 0.35) {
          const bonus = Math.round(THREE.MathUtils.clamp(this.airTime * 22, 16, 36));
          v.nitro = Math.min(v.maxNitro, v.nitro + bonus);
          this.sound.playAirLand(Math.min(1, this.airTime));
          this.cameraShake = Math.min(1, this.cameraShake + 0.28);
          this._flashAlert(`AIRTIME ${this.airTime.toFixed(1)}s! +${bonus} NITRO`);
        }
        v.vy = 0;
        this.airTime = 0;
      }
    } else {
      v.y = groundY;
      this.airTime = 0;
    }

    v.rig.root.position.set(v.x, v.y, v.z);
    v.rig.root.rotation.y = v.yaw;

    // Suspension squat/dive + lateral G-force body roll + missing wheel tilt
    const accelSquat = THREE.MathUtils.clamp(longForce / 28, -1, 1) * -0.042;
    const latG = THREE.MathUtils.clamp((v.yawRate * vFwd) / 26, -1.2, 1.2);
    const bodyRoll = ((latG * 0.075) / (1 + mods.handlingBonus * 0.6)) * tune.rollMult;
    v.rig.chassisGroup.rotation.x = THREE.MathUtils.lerp(
      v.rig.chassisGroup.rotation.x,
      terrainPitch + accelSquat + wheelState.pitchOffset,
      Math.min(1, dt * 9)
    );
    v.rig.chassisGroup.rotation.z = THREE.MathUtils.lerp(
      v.rig.chassisGroup.rotation.z,
      terrainRoll + bodyRoll + wheelState.rollOffset,
      Math.min(1, dt * 9)
    );

    // Wheel spin & front steering knuckle animation (skip missing wheels!)
    v.wheelSpin += (vFwd / spec.wheelRadius) * dt;
    v.rig.wheelPivots.forEach((p, idx) => {
      if (idx < 2) p.rotation.y = v.steerAngle;
      if (v.rig.wheelMeshes[idx]) v.rig.wheelMeshes[idx].rotation.x = v.wheelSpin;
    });

    // Frame-rate independent tire dust, skid marks, damage smoke & exhaust flames
    const heavySlip = Math.abs(vLat) > 3.6 || (!absOn && throttle < 0 && vFwd > 8);
    if ((!onRoad && Math.abs(vFwd) > 5) || usingNitro || heavySlip) {
      this._dustAccum += dt;
      const emitInterval = usingNitro ? 0.032 : 0.055;
      if (this._dustAccum >= emitInterval) {
        this._dustAccum = 0;
        const dustCol = usingNitro ? 0x38bdf8 : onRoad ? 0xdbe2ea : 0xd6b084;
        this._spawnDust(v.x - newFwdX * 1.8, v.y, v.z - newFwdZ * 1.8, dustCol);
      }
      if (usingNitro) {
        this.cameraShake = Math.max(this.cameraShake, 0.06);
      }
    } else {
      this._dustAccum = 0;
    }

    if (heavySlip && this.airTime <= 0.05) {
      this._skidAccum += dt;
      if (this._skidAccum >= 0.045) {
        this._skidAccum = 0;
        const rx = v.x - newFwdX * halfWB;
        const rz = v.z - newFwdZ * halfWB;
        this._spawnSkidMark(rx - newRightX * halfTW, v.y, rz - newRightZ * halfTW, v.yaw);
        this._spawnSkidMark(rx + newRightX * halfTW, v.y, rz + newRightZ * halfTW, v.yaw);
      }
    } else {
      this._skidAccum = 0;
    }

    if (!onRoad && Math.abs(vFwd) > 7.5 && this.airTime <= 0.05) {
      this._rutAccum += dt;
      if (this._rutAccum >= 0.065) {
        this._rutAccum = 0;
        const rx = v.x - newFwdX * halfWB;
        const rz = v.z - newFwdZ * halfWB;
        this._spawnDirtRut(rx - newRightX * halfTW, v.y, rz - newRightZ * halfTW, v.yaw);
        this._spawnDirtRut(rx + newRightX * halfTW, v.y, rz + newRightZ * halfTW, v.yaw);
      }
    } else {
      this._rutAccum = 0;
    }

    // Hood damage smoke based on chassis HP
    const hpRatio = v.hp / Math.max(1, v.maxHp);
    if (hpRatio < 0.65) {
      this._smokeAccum += dt;
      const smokeInterval = hpRatio < 0.35 ? 0.09 : 0.2;
      if (this._smokeAccum >= smokeInterval) {
        this._smokeAccum = 0;
        this._spawnSmoke(v.x + newFwdX * halfWB * 0.85, v.y, v.z + newFwdZ * halfWB * 0.85, hpRatio < 0.35);
      }
    } else {
      this._smokeAccum = 0;
    }

    // Twin Exhaust Flames on Nitro or gear-shift pop
    const showFlames = usingNitro || this.shiftFlashTimer > 0;
    if (this.exhaustFlameL && this.exhaustFlameR) {
      this.exhaustFlameL.visible = showFlames;
      this.exhaustFlameR.visible = showFlames;
      if (showFlames) {
        const rearLen = (spec.wheelbase * 0.5) + 0.95;
        const fScale = usingNitro ? 1.0 + Math.random() * 0.55 : 0.55;
        const fColor = usingNitro ? 0x38bdf8 : 0xf97316;
        this.exhaustFlameL.material.color.setHex(fColor);
        this.exhaustFlameR.material.color.setHex(fColor);
        this.exhaustFlameL.position.set(v.x - newFwdX * rearLen - newRightX * 0.45, v.y + 0.42, v.z - newFwdZ * rearLen - newRightZ * 0.45);
        this.exhaustFlameR.position.set(v.x - newFwdX * rearLen + newRightX * 0.45, v.y + 0.42, v.z - newFwdZ * rearLen + newRightZ * 0.45);
        this.exhaustFlameL.rotation.y = v.yaw;
        this.exhaustFlameR.rotation.y = v.yaw;
        this.exhaustFlameL.scale.set(1, 1, fScale);
        this.exhaustFlameR.scale.set(1, 1, fScale);
      }
    }

    // Engine Audio (realistic RPM curve), Lights & Battery Drain at Night
    const isBraking = throttle < 0 && vFwd > 0.4;
    const isReversing = gear === "R";
    const headlightsOn = this._areHeadlightsActive();
    if (headlightsOn && v.rig.sockets && v.rig.sockets.Socket_Battery.occupiedBy) {
      const bat = v.rig.sockets.Socket_Battery.occupiedBy;
      const isNight = Boolean(this.skyWeather && this.skyWeather.skyUniforms.uSunDir.value.y < 0.36);
      const drainRate = (isNight ? 0.52 : 0.16) / Math.max(1, bat.tier || 1);
      bat.condition = Math.max(0, bat.condition - drainRate * dt);
    }
    if (v.rig.setLights) {
      v.rig.setLights({ braking: isBraking, reversing: isReversing, headlightsOn });
    }

    if (v.rig.updateFan && v.fuel > 0) {
      v.rig.updateFan(dt, rpmNorm);
    }

    this.sound.updateEngine(v.fuel > 0, Math.min(1, Math.abs(vFwd) / 45), throttle, mods.engineTier, usingNitro, rpmNorm);
    this.sound.updateSurfaceAudio(
      v.fuel > 0 && Math.abs(vFwd) > 1.5,
      Math.min(1, Math.abs(vLat) / 9.5),
      onRoad ? 0 : Math.min(1, Math.abs(vFwd) / 28),
      !absOn && throttle < 0 && vFwd > 8
    );
    this._updateVehicleHud();

    // Speed-reactive FOV + smooth Chase Camera (+ Rear-View Glance)
    const fovOffset = THREE.MathUtils.clamp(Number(this.settings.cameraFovOffset) || 0, -6, 10);
    const targetFov =
      62 +
      fovOffset +
      THREE.MathUtils.clamp((Math.abs(vFwd) - 10) / 36, 0, 1) * 7.5 +
      (usingNitro ? 4.2 : 0) +
      (this.isDrafting ? 2.2 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.08) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 5));
      this.camera.updateProjectionMatrix();
    }

    if (!this.lookDragActive && this.settings.autoRecenterCamera && !this.lookBackActive) {
      let diff = v.yaw - this.cameraYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.cameraYaw += diff * Math.min(1, dt * 4.5);
    }
    const chaseDist = 8.4 + Math.min(2.4, Math.abs(vFwd) * 0.048);
    const shakeAmp = this.cameraShake * 0.42;
    const shakeX = shakeAmp > 0.005 ? (Math.random() - 0.5) * shakeAmp : 0;
    const shakeY = shakeAmp > 0.005 ? (Math.random() - 0.5) * shakeAmp * 0.7 : 0;
    if (this.lookBackActive) {
      const bx = v.x + newFwdX * 6.8 + shakeX;
      const bz = v.z + newFwdZ * 6.8;
      this.camera.position.set(bx, v.y + 2.75 + shakeY, bz);
      this.camera.lookAt(v.x - newFwdX * 6.0, v.y + 1.35, v.z - newFwdZ * 6.0);
    } else {
      const camX = v.x - Math.sin(this.cameraYaw) * chaseDist + shakeX;
      const camZ = v.z - Math.cos(this.cameraYaw) * chaseDist;
      const camY = v.y + 3.05 + this.cameraPitch * 3.8 + shakeY;
      this.camera.position.lerp(new THREE.Vector3(camX, camY, camZ), Math.min(1, dt * 9));
      this.camera.lookAt(v.x + newFwdX * 3.2, v.y + 1.35 + shakeY * 0.5, v.z + newFwdZ * 3.2);
    }
  }

  _renderMinimap() {
    const ctx = this.miniCtx;
    const w = this.minimap.width;
    const h = this.minimap.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scale = 0.026;

    const px = this.mode === "driving" ? this.activeVehicle.x : this.playerPos.x;
    const pz = this.mode === "driving" ? this.activeVehicle.z : this.playerPos.z;
    const pyaw = this.mode === "driving" ? this.activeVehicle.yaw : this.playerYaw;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#191511";
    ctx.fillRect(0, 0, w, h);

    // Long curved Texas 2-lane highways (FM-170 E/W + US-385 N/S)
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let x = -2120; x <= 2120; x += 120) {
      const mx = cx + (x - px) * scale;
      const my = cy + (getMainHighwayZ(x) - pz) * scale;
      if (x === -2120) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    ctx.beginPath();
    for (let z = -1980; z <= 1980; z += 120) {
      const mx = cx + (getSpurHighwayX(z) - px) * scale;
      const my = cy + (z - pz) * scale;
      if (z === -1980) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    // Storm ring
    ctx.strokeStyle = "#a855f7";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(
      cx + (this.storm.center.x - px) * scale,
      cy + (this.storm.center.z - pz) * scale,
      this.storm.radius * scale,
      0,
      Math.PI * 2
    );
    ctx.stroke();

    // POIs & Winner's Circle Extraction Helipad
    POI_LIST.forEach((poi) => {
      const mx = cx + (poi.x - px) * scale;
      const my = cy + (poi.z - pz) * scale;
      ctx.fillStyle = poi.heroVehicle ? "#fbbf24" : "#94a3b8";
      ctx.fillRect(mx - 2.5, my - 2.5, 5, 5);
    });

    if (this.world && this.world.checkpoints) {
      this.world.checkpoints.forEach((cp) => {
        const mx = cx + (cp.x - px) * scale;
        const my = cy + (cp.z - pz) * scale;
        ctx.fillStyle = cp.crossed ? "#34d399" : "#fbbf24";
        ctx.fillRect(mx - 2, my - 4, 4, 8);
      });
    }

    if (this.world && this.world.extractionPos) {
      const ext = this.world.extractionPos;
      const mx = cx + (ext.x - px) * scale;
      const my = cy + (ext.z - pz) * scale;
      ctx.fillStyle = "#10b981";
      ctx.beginPath();
      ctx.arc(mx, my, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // AI Racers & Remote Humans (highlight current leader)
    const leaderId = this.lastStandings && this.lastStandings.leader ? this.lastStandings.leader.id : null;
    this.aiManager.bots.forEach((b) => {
      if (!b.alive || b.finished) return;
      const mx = cx + (b.x - px) * scale;
      const my = cy + (b.z - pz) * scale;
      ctx.fillStyle = b.id === leaderId ? "#facc15" : "#ef4444";
      ctx.beginPath();
      ctx.arc(mx, my, b.id === leaderId ? 3.4 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = "#38bdf8";
    this.remotePlayers.forEach((r) => {
      if (!r.alive) return;
      const mx = cx + (r.x - px) * scale;
      const my = cy + (r.z - pz) * scale;
      ctx.beginPath();
      ctx.arc(mx, my, 2.8, 0, Math.PI * 2);
      ctx.fill();
    });

    // Center Player Triangle
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-pyaw + Math.PI);
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  onRemoteWinner(winnerId, winnerCallsign) {
    if (!winnerId || winnerId === this.matchConfig.playerUid) return;
    const finisherKey = `human_${winnerId}`;
    if (!this.botFinishers.includes(finisherKey)) {
      this.botFinishers.push(finisherKey);
      this.remoteWinner = { id: winnerId, callsign: winnerCallsign || "Rival" };
      if (!this.matchEnded) {
        this._flashAlert(`${(winnerCallsign || "RIVAL").toUpperCase()} REACHED THE CHOPPER FIRST! PUSH FOR PODIUM!`);
        this.sound.playPitStopService();
      }
    }
  }

  _syncCloudState(dt) {
    // Adaptive send policy (netSync.js): 0.15 s when fast & near a rival human, up to 1.0 s
    // when idle / in the garage / nobody near; skips sends while receivers' dead reckoning is
    // still accurate, with 1 s (moving) / 3 s (idle) keepalives. Payload is quantized.
    if (!window.AndroidBridge || !window.AndroidBridge.sendPlayerState) return;
    const v = this.activeVehicle || this.playerOwnedVehicle;
    if (!v) return;
    const driving = this.mode === "driving";
    const px = driving ? v.x : this.playerPos.x;
    const pz = driving ? v.z : this.playerPos.z;
    const speed = driving ? v.speed : 0;

    let nearestRivalDist = Infinity;
    this.remotePlayers.forEach((rp) => {
      if (!rp.alive || rp.stale) return;
      const d = Math.hypot(rp.x - px, rp.z - pz);
      if (d < nearestRivalDist) nearestRivalDist = d;
    });
    const rank = Math.round(this.lastStandings?.rank || 0);
    const inGarage =
      Math.abs(speed) < 1 && Math.hypot(px - STARTER_GARAGE_POS.x, pz - STARTER_GARAGE_POS.z) < 25;

    if (!this._netSendGate) this._netSendGate = createSendGate();
    const payload = stepSendGate(
      this._netSendGate,
      dt,
      {
        x: px,
        y: driving ? v.y : this.playerPos.y,
        z: pz,
        yaw: driving ? v.yaw : this.playerYaw,
        speed,
        health: Math.max(0, Math.min(100, Math.round((v.hp / v.maxHp) * 100))),
        chassisType: v.type,
        partsLevel: this.partsInstalledCount,
        stormPhase: this.storm.phaseIndex,
        checkpointsCrossed: Math.min(4, Math.max(0, this.crossedCheckpoints || 0)),
        placement: Math.max(0, Math.min(25, rank)),
        alive: !this.matchEnded,
      },
      {
        speed,
        nearestRivalDist,
        mode: this.mode,
        inGarage,
        matchEnded: this.matchEnded,
        closeRace: rank > 0 && rank <= 3 && nearestRivalDist < 250,
      }
    );
    if (payload) window.AndroidBridge.sendPlayerState(JSON.stringify(payload));
  }

  _finishMatch(victory, placement, reason = "extracted") {
    if (this.matchEnded) return;
    this.matchEnded = true;
    this.sound.updateEngine(false, 0, 0);
    this.sound.updateSurfaceAudio(false, 0, 0, false);
    this.sound.updateWeatherAudio(0, false);
    if (this.sound.updateChopperAudio) this.sound.updateChopperAudio(false, 9999);
    this._reportDiagnostics("match_summary", reason);
    if (this.funnel) {
      this.funnel.matchFinished({
        victory,
        placement,
        reason,
        elapsed_s: Math.round(this.matchElapsed),
        checkpoints: this.crossedCheckpoints,
        parts_installed: this.partsInstalledCount,
        takedowns: this.takedowns,
        top_speed_mph: Math.round(this.topSpeedMps * 2.237),
        pit_stops: this.pitStopsUsed,
      });
    }
    if (this.perf) this.perf.sendSummary("match_end");

    const mm = String(Math.floor(this.matchElapsed / 60)).padStart(2, "0");
    const ss = String(Math.floor(this.matchElapsed % 60)).padStart(2, "0");
    const mphTop = Math.round(this.topSpeedMps * 2.237);
    const totalCps = this.world && this.world.checkpoints ? this.world.checkpoints.length : 4;
    if (reason === "extracted" && this.matchElapsed > 0) {
      this._saveGhostIfBest(this.settings.selectedTrack || "highway_sprint", Math.round(this.matchElapsed));
    }

    if (reason === "extracted" && victory) {
      document.getElementById("end-badge").textContent = "EXTRACTION SECURED";
      document.getElementById("end-title").textContent = "WINNER'S CIRCLE!";
      document.getElementById("end-subtitle").textContent =
        "You beat every rival to the rescue chopper and escaped the magneto-storm.";
    } else if (reason === "extracted") {
      document.getElementById("end-badge").textContent = "RACE COMPLETE";
      document.getElementById("end-title").textContent = `EXTRACTED (#${placement})`;
      document.getElementById("end-subtitle").textContent =
        placement <= 3
          ? "You made the rescue manifest right behind the leader!"
          : "You reached the Winner's Circle helipad after the front pack.";
    } else {
      document.getElementById("end-badge").textContent = "CHASSIS WRECKED";
      document.getElementById("end-title").textContent = `STRANDED (#${placement})`;
      document.getElementById("end-subtitle").textContent =
        "Your rig failed before reaching the Winner's Circle extraction pad.";
    }

    document.getElementById("end-rank").textContent = `#${placement}`;
    document.getElementById("end-parts").textContent = String(this.partsInstalledCount);
    document.getElementById("end-kills").textContent = String(this.takedowns);
    const metaEl = document.getElementById("end-race-meta");
    if (metaEl) {
      const unitLabel = this.settings.speedUnit === "KMH" ? "KM/H" : "MPH";
      const spdDisp = this.settings.speedUnit === "KMH" ? Math.round(mphTop * 1.60934) : mphTop;
      metaEl.textContent = `TIME ${mm}:${ss} • TOP ${spdDisp} ${unitLabel} • CP ${this.crossedCheckpoints}/${totalCps} • PITS ${this.pitStopsUsed}`;
    }
    document.getElementById("btn-rematch")?.classList.toggle("hidden", (this.matchConfig.humanCount || 1) > 1);
    document.getElementById("end-modal").classList.remove("hidden");

    if (window.AndroidBridge && window.AndroidBridge.onMatchEnded) {
      window.AndroidBridge.onMatchEnded(
        JSON.stringify({
          victory,
          placement,
          reason,
          elapsedSeconds: Math.round(this.matchElapsed),
          topSpeedMph: mphTop,
          checkpoints: this.crossedCheckpoints,
          partsInstalled: this.partsInstalledCount,
          takedowns: this.takedowns,
        })
      );
    }
  }
}

const engine = new RustbeltGame();
window.RustbeltEngine = engine;
setTimeout(() => {
  if (window.AndroidBridge && window.AndroidBridge.onEngineReady) {
    window.AndroidBridge.onEngineReady();
  }
}, 80);
