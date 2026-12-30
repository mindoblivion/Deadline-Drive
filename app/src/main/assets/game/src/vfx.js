import * as THREE from "../vendor/three.module.min.js";
import { getTerrainHeight, isOnRoad } from "./world.js";

/**
 * Vehicle VFX ("Season 01: Dustfall"): wheel dust plumes, tyre-track ribbons and collision sparks.
 *
 * Self-driving and cheap:
 *  - 3 draw calls total for every vehicle in the match (dust, sparks, tracks), all pooled ring buffers.
 *  - Particles are simulated in the vertex shader from (birth, origin, velocity); the CPU only writes
 *    newly spawned slots (partial buffer uploads), never iterates live particles.
 *  - Vehicles register themselves from createVehicleMesh(); motion, surface and impacts are inferred from
 *    each rig's root transform each frame, so no physics/game.js hooks are needed.
 *  - Ticks from scene.onBeforeRender (installed the first time a vehicle is drawn).
 *  - Quality follows the game's particleQuality ("off" | "low" | "high") via setVfxQuality(),
 *    which skyWeather.setConfig() forwards.
 * Public API for gameplay code that knows better (optional): emitSparks(), emitDust().
 */

const DUST_MAX = 384;
const SPARK_MAX = 192;
const TRACK_SEGS = 1400;
const TRACK_LIFE = 14; // seconds
const DUST_LIFE = 1.6;
const SPARK_LIFE = 0.55;

let quality = "high";
const rigs = new Set();
let manager = null;

export function setVfxQuality(q) {
  quality = q === "off" || q === "low" ? q : "high";
  if (manager) manager.applyQuality();
}

export function getVfxQuality() {
  return quality;
}

export function registerVehicleVfx(rig) {
  if (!rig || !rig.root) return;
  const state = {
    rig,
    prev: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    has: false,
    dustAcc: 0,
    sparkCooldown: 0,
    detachedFrames: 0,
    tracks: [null, null], // last edge per rear wheel {l, r, dist}
  };
  rigs.add(state);
  // Hook the first-drawn vehicle mesh (contact shadow is a direct child of the root).
  const hookMesh = rig.root.children.find((c) => c.isMesh);
  if (hookMesh) {
    const prevHook = hookMesh.onBeforeRender;
    hookMesh.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
      if (prevHook) prevHook.call(this, renderer, scene, camera, geometry, material, group);
      ensureManager(scene);
    };
  }
}

function ensureManager(scene) {
  if (!scene || !scene.isScene) return;
  if (manager && manager.scene === scene) return;
  if (manager) manager.detach();
  manager = new VfxManager(scene);
}

// ------------------------------------------------------------------ shaders
function softSpriteTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.55)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  // a little breakup so plumes do not look like discs
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`;
    g.beginPath();
    g.arc(Math.random() * 64, Math.random() * 64, 2 + Math.random() * 6, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PARTICLE_VS = /* glsl */ `
  attribute vec4 aOrigin;   // xyz origin, w birth time
  attribute vec4 aVel;      // xyz velocity, w size
  attribute vec2 aSeed;     // rotation seed, life
  uniform float uTime;
  uniform float uGravity;
  uniform float uDrag;
  uniform float uGrow;
  uniform float uStretch;
  varying vec2 vUv;
  varying float vFade;
  #include <fog_pars_vertex>
  void main() {
    float age = uTime - aOrigin.w;
    float life = aSeed.y;
    float t = clamp(age / life, 0.0, 1.0);
    float alive = step(0.0, age) * step(age, life);
    // drag-damped motion: x(t) = v * (1 - e^-kt)/k
    float k = max(uDrag, 0.0001);
    float travel = (1.0 - exp(-k * age)) / k;
    vec3 p = aOrigin.xyz + aVel.xyz * travel + vec3(0.0, -0.5 * uGravity * age * age, 0.0);
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float size = aVel.w * (1.0 + uGrow * t) * alive;
    vec2 corner = position.xy;
    if (uStretch > 0.0) {
      // streak along the view-space velocity (sparks)
      vec3 v = aVel.xyz + vec3(0.0, -uGravity * age, 0.0);
      vec2 dir = (modelViewMatrix * vec4(v, 0.0)).xy;
      float len = length(dir);
      dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
      vec2 nrm = vec2(-dir.y, dir.x);
      mvPosition.xy += dir * corner.x * size * (1.0 + uStretch * min(len, 12.0) * 0.1) + nrm * corner.y * size * 0.35;
    } else {
      float a = aSeed.x * 6.2831 + age * 0.6;
      mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
      mvPosition.xy += (r * corner) * size;
    }
    gl_Position = projectionMatrix * mvPosition;
    vUv = uv;
    vFade = alive * (1.0 - t) * smoothstep(0.0, 0.08, t);
    #include <fog_vertex>
  }
`;

const PARTICLE_FS = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vFade;
  #include <fog_pars_fragment>
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float a = tex.a * vFade * uOpacity;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor * tex.rgb, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

class GpuParticles {
  constructor({ max, color, opacity, gravity, drag, grow, stretch, blending, map }) {
    this.max = max;
    this.cursor = 0;
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("uv", quad.getAttribute("uv"));
    this.origin = new THREE.InstancedBufferAttribute(new Float32Array(max * 4).fill(-1e4), 4);
    this.vel = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.seed = new THREE.InstancedBufferAttribute(new Float32Array(max * 2).fill(1), 2);
    [this.origin, this.vel, this.seed].forEach((a) => a.setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aOrigin", this.origin);
    g.setAttribute("aVel", this.vel);
    g.setAttribute("aSeed", this.seed);
    g.instanceCount = max;
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uGravity: { value: gravity },
        uDrag: { value: drag },
        uGrow: { value: grow },
        uStretch: { value: stretch },
        uMap: { value: map },
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: opacity },
      },
    ]);
    this.uniforms.uMap.value = map;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: PARTICLE_VS,
      fragmentShader: PARTICLE_FS,
      transparent: true,
      depthWrite: false,
      blending,
      fog: true,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.name = "VfxParticles";
    this.mesh.userData.vfx = true;
  }

  spawn(time, x, y, z, vx, vy, vz, size, life) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.origin.array.set([x, y, z, time], i * 4);
    this.vel.array.set([vx, vy, vz, size], i * 4);
    this.seed.array.set([Math.random(), life], i * 2);
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i);
  }

  flush(time) {
    this.uniforms.uTime.value = time;
    if (this.dirtyTo < 0) return;
    const from = this.dirtyFrom;
    const count = this.dirtyTo - this.dirtyFrom + 1;
    [
      [this.origin, 4],
      [this.vel, 4],
      [this.seed, 2],
    ].forEach(([a, n]) => {
      a.clearUpdateRanges();
      a.addUpdateRange(from * n, count * n);
      a.needsUpdate = true;
    });
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }
}

// Tyre tracks: one ring-buffer ribbon for all wheels; fade computed in-shader from per-vertex birth.
class TrackRibbons {
  constructor() {
    const n = TRACK_SEGS;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 4 * 3).fill(-1e4), 3);
    this.birth = new THREE.BufferAttribute(new Float32Array(n * 4).fill(-1e4), 1);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.birth.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.pos);
    g.setAttribute("aBirth", this.birth);
    const idx = new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) {
      const v = i * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.uTime = { value: 0 };
    this.uLife = { value: TRACK_LIFE };
    const mat = new THREE.MeshBasicMaterial({
      color: 0x4a3524,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uLife = this.uLife;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aBirth;\nuniform float uTime;\nuniform float uLife;\nvarying float vTrackFade;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTrackFade = clamp(1.0 - (uTime - aBirth) / uLife, 0.0, 1.0);");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vTrackFade;")
        .replace("#include <alphatest_fragment>", "diffuseColor.a *= vTrackFade * vTrackFade;\n#include <alphatest_fragment>");
    };
    mat.customProgramCacheKey = () => "dd_tracks_v1";
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = "VfxTracks";
    this.mesh.userData.vfx = true;
    this.cursor = 0;
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }

  addSegment(time, a, b) {
    // a, b: {l:[x,y,z], r:[x,y,z]} previous and current edges
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % TRACK_SEGS;
    this.pos.array.set([...a.l, ...a.r, ...b.l, ...b.r], i * 12);
    this.birth.array.set([time, time, time, time], i * 4);
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i);
  }

  flush(time) {
    this.uTime.value = time;
    if (this.dirtyTo < 0) return;
    const from = this.dirtyFrom;
    const count = this.dirtyTo - from + 1;
    this.pos.clearUpdateRanges();
    this.pos.addUpdateRange(from * 12, count * 12);
    this.pos.needsUpdate = true;
    this.birth.clearUpdateRanges();
    this.birth.addUpdateRange(from * 4, count * 4);
    this.birth.needsUpdate = true;
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }
}

// ------------------------------------------------------------------ manager
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();
const _right = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _q = new THREE.Quaternion();

function isShown(obj) {
  for (let o = obj; o; o = o.parent) {
    if (!o.visible) return false;
    if (o.isScene) return true;
  }
  return false;
}

class VfxManager {
  constructor(scene) {
    this.scene = scene;
    this.time = 0;
    this.last = performance.now();
    this.camera = null;
    const map = softSpriteTexture();
    this.dust = new GpuParticles({
      max: DUST_MAX,
      color: 0xd9bf94,
      opacity: 0.75,
      gravity: -0.35, // slow rise
      drag: 1.6,
      grow: 3.2,
      stretch: 0,
      blending: THREE.NormalBlending,
      map,
    });
    this.sparks = new GpuParticles({
      max: SPARK_MAX,
      color: 0xffc15a,
      opacity: 1.0,
      gravity: 14,
      drag: 0.6,
      grow: -0.6,
      stretch: 2.2,
      blending: THREE.AdditiveBlending,
      map,
    });
    this.tracks = new TrackRibbons();
    this.group = new THREE.Group();
    this.group.name = "VehicleVfx";
    this.group.add(this.tracks.mesh, this.dust.mesh, this.sparks.mesh);
    scene.add(this.group);
    this.prevHook = scene.onBeforeRender;
    const self = this;
    scene.onBeforeRender = function (renderer, sc, camera, target) {
      if (self.prevHook) self.prevHook.call(this, renderer, sc, camera, target);
      self.camera = camera;
      self.update();
    };
    this.applyQuality();
  }

  detach() {
    this.scene.remove(this.group);
    this.scene.onBeforeRender = this.prevHook || function () {};
  }

  applyQuality() {
    const on = quality !== "off";
    this.group.visible = on;
    this.tracks.uLife.value = quality === "low" ? TRACK_LIFE * 0.5 : TRACK_LIFE;
  }

  emitSparks(x, y, z, count = 14, dirX = 0, dirZ = 0) {
    if (quality === "off") return;
    const n = quality === "low" ? Math.ceil(count * 0.5) : count;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 7;
      this.sparks.spawn(
        this.time,
        x + (Math.random() - 0.5) * 0.3,
        y + Math.random() * 0.4,
        z + (Math.random() - 0.5) * 0.3,
        Math.cos(a) * sp + dirX * 4,
        2 + Math.random() * 5,
        Math.sin(a) * sp + dirZ * 4,
        0.05 + Math.random() * 0.04,
        SPARK_LIFE * (0.6 + Math.random() * 0.8)
      );
    }
  }

  emitDust(x, y, z, vx, vy, vz, size = 0.6) {
    if (quality === "off") return;
    this.dust.spawn(this.time, x, y, z, vx, vy, vz, size, DUST_LIFE * (0.7 + Math.random() * 0.6));
  }

  update() {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;
    if (quality !== "off" && dt > 0) {
      if (this.camera) this.camera.getWorldPosition(_cam);
      rigs.forEach((st) => this.updateRig(st, dt));
    }
    this.dust.flush(this.time);
    this.sparks.flush(this.time);
    this.tracks.flush(this.time);
  }

  updateRig(st, dt) {
    const rig = st.rig;
    const root = rig.root;
    if (!root.parent) {
      // never attached / removed from the world: forget after a while
      if (st.has || ++st.detachedFrames > 600) rigs.delete(st);
      st.has = false;
      return;
    }
    if (!isShown(root)) {
      st.has = false;
      st.tracks[0] = st.tracks[1] = null;
      return;
    }
    root.getWorldPosition(_p);
    if (!st.has) {
      st.prev.copy(_p);
      st.vel.set(0, 0, 0);
      st.has = true;
      return;
    }
    const dx = _p.x - st.prev.x;
    const dz = _p.z - st.prev.z;
    const moved = Math.hypot(dx, dz);
    if (moved > 15) {
      // teleport / respawn
      st.prev.copy(_p);
      st.vel.set(0, 0, 0);
      st.tracks[0] = st.tracks[1] = null;
      return;
    }
    const nvx = dx / dt;
    const nvz = dz / dt;
    const prevSpeed = Math.hypot(st.vel.x, st.vel.z);
    const dv = Math.hypot(nvx - st.vel.x, nvz - st.vel.z);
    st.vel.set(nvx, (_p.y - st.prev.y) / dt, nvz);
    st.prev.copy(_p);
    const speed = Math.hypot(nvx, nvz);
    st.sparkCooldown -= dt;

    const camDist = this.camera ? _cam.distanceTo(_p) : 0;
    if (camDist > 140) {
      st.tracks[0] = st.tracks[1] = null;
      return;
    }

    // collision: sharp horizontal velocity change while moving
    if (prevSpeed > 6 && dv > Math.max(7, prevSpeed * 0.45) && st.sparkCooldown <= 0) {
      st.sparkCooldown = 0.35;
      const nx = st.vel.x / Math.max(speed, 1e-3);
      const nz = st.vel.z / Math.max(speed, 1e-3);
      const fwdX = prevSpeed > 0 ? -dx / Math.max(moved, 1e-3) : 0;
      this.emitSparks(_p.x - fwdX * 1.6, _p.y + 0.6, _p.z, Math.round(10 + Math.min(20, dv)), nx, nz);
    }

    const ground = getTerrainHeight(_p.x, _p.z);
    const airborne = _p.y - ground > 0.7;
    const onRoad = isOnRoad(_p.x, _p.z);
    root.getWorldQuaternion(_q);
    _right.set(1, 0, 0).applyQuaternion(_q);

    // ---- dust plumes from the rear wheels
    if (!airborne && speed > 3.5) {
      const rate = (onRoad ? 4 : 22) * Math.min(1, (speed - 3.5) / 22) * (quality === "low" ? 0.5 : 1);
      st.dustAcc += rate * dt;
      const pivots = rig.wheelPivots || [];
      while (st.dustAcc >= 1) {
        st.dustAcc -= 1;
        const w = pivots[2 + (Math.random() < 0.5 ? 0 : 1)] || pivots[0];
        if (!w) break;
        w.getWorldPosition(_w);
        const back = 0.25 + Math.random() * 0.3;
        this.emitDust(
          _w.x - nvx * 0.02 * back + (Math.random() - 0.5) * 0.4,
          ground + 0.15 + Math.random() * 0.15,
          _w.z - nvz * 0.02 * back + (Math.random() - 0.5) * 0.4,
          -nvx * 0.12 + (Math.random() - 0.5) * 1.2,
          0.6 + Math.random() * 0.9,
          -nvz * 0.12 + (Math.random() - 0.5) * 1.2,
          ((onRoad ? 0.5 : 0.75) + Math.random() * 0.45) * (1 + Math.min(1, speed / 35))
        );
      }
    } else {
      st.dustAcc = 0;
    }

    // ---- tyre-track ribbons (dirt only, rear wheels)
    const pivots = rig.wheelPivots || [];
    const half = ((rig.spec && rig.spec.wheelWidth) || 0.28) * 0.5;
    for (let k = 0; k < 2; k++) {
      const w = pivots[2 + k];
      if (!w || airborne || onRoad || speed < 1 || camDist > 90) {
        st.tracks[k] = null;
        continue;
      }
      w.getWorldPosition(_w);
      const gy = getTerrainHeight(_w.x, _w.z) + 0.03;
      const edge = {
        l: [_w.x - _right.x * half, gy, _w.z - _right.z * half],
        r: [_w.x + _right.x * half, gy, _w.z + _right.z * half],
        c: [_w.x, _w.z],
      };
      const last = st.tracks[k];
      if (!last) {
        st.tracks[k] = edge;
        continue;
      }
      const seg = Math.hypot(edge.c[0] - last.c[0], edge.c[1] - last.c[1]);
      if (seg > 4) {
        st.tracks[k] = edge;
      } else if (seg > 0.45) {
        this.tracks.addSegment(this.time, last, edge);
        st.tracks[k] = edge;
      }
    }
  }
}

/** Optional explicit hooks for gameplay code (world-space). */
export function emitSparks(x, y, z, count = 14) {
  if (manager) manager.emitSparks(x, y, z, count);
}

export function emitDust(x, y, z, size = 0.7) {
  if (manager) manager.emitDust(x, y, z, (Math.random() - 0.5), 0.8, (Math.random() - 0.5), size);
}
