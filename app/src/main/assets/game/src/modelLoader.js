import * as THREE from "../vendor/three.module.min.js";
import { GLTFLoader } from "../vendor/addons/GLTFLoader.js";
import { MeshoptDecoder } from "../vendor/addons/meshopt_decoder.module.js";

/**
 * GLB vehicle model loader / cache (art pipeline: tools/blender, docs/ART-PIPELINE.md).
 *
 * - preloadVehicleModels() fetches models/<type>.glb (meshopt-compressed) + the shared atlas once.
 * - Each GLB is turned into a *template*: plain BufferGeometries baked into the frame the rig needs
 *   (Body in vehicle-root frame, hood/door/trunk parts in their pivot's frame, wheels hub-centred),
 *   plus pivot + socket positions. Templates are shared by every vehicle; rigs only add Meshes.
 * - Materials named DD_* are swapped for Hark-runtime materials (paint shader on the shared atlas);
 *   any other material in a commissioned GLB is kept as-is and shared.
 * - Shared geometry/textures ignore dispose() from disposeObjectTree() (they are owned here).
 * Everything degrades gracefully: when a model is missing or fails, getVehicleTemplate() returns null
 * and vehicles.js builds the procedural rig.
 */

export const MODEL_TYPES = [
  "starter_truck",
  "ranger_raptor",
  "bronco_raptor",
  "wrx_rally",
  "challenger_widebody",
  "dakar_coupe",
  "cargo_van",
  "desert_buggy",
];

const MODEL_BASE = new URL("../models/", import.meta.url).href;
const templates = new Map();
const failures = new Map();
let atlasTexture = null;
let preloadPromise = null;
const NOOP = () => {};

export const modelStats = { loaded: 0, failed: 0, ms: 0, disabled: false };

function modelsDisabled() {
  try {
    const q = new URLSearchParams(window.location.search).get("models");
    if (q === "off" || q === "procedural") return true;
    if (localStorage.getItem("dd_models") === "off") return true;
  } catch {
    // ignore
  }
  return false;
}

/** Mark a resource as owned by the model cache: game-side disposeObjectTree() calls become no-ops. */
function pin(res) {
  if (!res) return res;
  res.userData = res.userData || {};
  res.userData.shared = true;
  res.userData.ddPinned = true;
  res._ddDispose = res.dispose.bind(res);
  res.dispose = NOOP;
  return res;
}

export function getVehicleAtlas() {
  if (!atlasTexture) {
    atlasTexture = new THREE.TextureLoader().load(MODEL_BASE + "vehicle_atlas.webp");
    atlasTexture.colorSpace = THREE.SRGBColorSpace;
    atlasTexture.flipY = false; // glTF UV convention
    atlasTexture.anisotropy = 4;
    atlasTexture.generateMipmaps = true;
    pin(atlasTexture);
  }
  return atlasTexture;
}

// ---------------------------------------------------------------- materials
const PAINT_CACHE_KEY = "dd_paint_v1";

/**
 * Paint material for DD_Body: atlas RGB * (body/accent tint where atlas alpha marks paint) * vertex AO.
 * `material.color` acts as the livery tint and only affects painted texels (same contract as the
 * procedural rig's bodyMat.color).
 */
export function createPaintMaterial(bodyColor, accentColor, { vertexColors = true } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: getVehicleAtlas(),
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.18,
    vertexColors,
  });
  const uPaint = { value: new THREE.Color(bodyColor) };
  const uAccent = { value: new THREE.Color(accentColor) };
  mat.userData.uPaint = uPaint;
  mat.userData.uAccent = uAccent;
  mat.userData.ddPaint = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaint = uPaint;
    shader.uniforms.uAccent = uAccent;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uPaint;\nuniform vec3 uAccent;")
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
  vec4 ddTexel = texture2D( map, vMapUv );
  float ddMask = ddTexel.a;
  vec3 ddTint = mix( vec3( 1.0 ), uAccent, smoothstep( 0.2, 0.45, ddMask ) );
  ddTint = mix( ddTint, uPaint * diffuse, smoothstep( 0.6, 0.85, ddMask ) );
  diffuseColor = vec4( ddTexel.rgb * ddTint, opacity );
#endif`
      );
  };
  mat.customProgramCacheKey = () => PAINT_CACHE_KEY;
  return mat;
}

export function createRimMaterial(color) {
  return new THREE.MeshStandardMaterial({
    map: getVehicleAtlas(),
    color,
    roughness: 0.4,
    metalness: 0.72,
    vertexColors: true,
  });
}

// ---------------------------------------------------------------- template building
function dequantize(geometry) {
  // meshopt/quantize stores normalized int attributes; bake to float so we can transform them.
  ["position", "normal", "uv"].forEach((name) => {
    const a = geometry.getAttribute(name);
    if (!a || (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute)) return;
    const out = new Float32Array(a.count * a.itemSize);
    const get = [a.getX, a.getY, a.getZ, a.getW];
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = get[k].call(a, i);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  });
  return geometry;
}

function matKey(material) {
  const n = (material && material.name) || "";
  if (/^DD_Body/.test(n)) return "body";
  if (/^DD_Glass/.test(n)) return "glass";
  if (/^DD_Tail/.test(n)) return "tail";
  if (/^DD_Rim/.test(n)) return "rim";
  return null;
}

/** Collect meshes under `node` as [{geometry, key, material}] baked into `frameInv * matrixWorld`. */
function bakeParts(node, frameInv, extraOffset = null) {
  const parts = [];
  node.updateWorldMatrix(true, true);
  node.traverse((o) => {
    if (!o.isMesh) return;
    if (o !== node && /_LOD1$|^Socket_/.test(o.name)) return;
    const g = dequantize(o.geometry.clone());
    const m = new THREE.Matrix4().multiplyMatrices(frameInv, o.matrixWorld);
    if (extraOffset) m.premultiply(new THREE.Matrix4().makeTranslation(-extraOffset.x, -extraOffset.y, -extraOffset.z));
    g.applyMatrix4(m);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const key = matKey(o.material);
    const material = key ? null : pin(o.material);
    pin(g);
    parts.push({ geometry: g, key, material, vertexColors: Boolean(g.getAttribute("color")) });
  });
  return parts;
}

function partsBox(parts) {
  const box = new THREE.Box3();
  parts.forEach((p) => box.union(p.geometry.boundingBox));
  return box;
}

const PIVOT_NAMES = ["Hood_Pivot", "DoorL_Pivot", "DoorR_Pivot", "Trunk_Pivot", "VanDoorL_Pivot", "VanDoorR_Pivot"];
const WHEEL_IDS = ["FL", "FR", "RL", "RR"];

function buildTemplate(type, gltf) {
  const scene = gltf.scene;
  const root = scene.getObjectByName(`VehicleRoot_${type}`) || scene.children[0] || scene;
  scene.updateWorldMatrix(true, true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const tmpV = new THREE.Vector3();
  const posInRoot = (o) => o.getWorldPosition(tmpV).clone().applyMatrix4(rootInv);

  const tpl = {
    type,
    extras: root.userData || {},
    body: [],
    bodyLod: [],
    pivots: {},
    sockets: {},
    wheels: {},
    wheelLod: null,
    tris: { lod0: 0, lod1: 0 },
  };

  const body = root.getObjectByName("Body");
  if (!body) throw new Error(`${type}: missing Body node`);
  tpl.body = bakeParts(body, rootInv);
  const lod = root.getObjectByName("Body_LOD1");
  if (lod) tpl.bodyLod = bakeParts(lod, rootInv);

  PIVOT_NAMES.forEach((name) => {
    const piv = root.getObjectByName(name);
    if (!piv) return;
    const inv = new THREE.Matrix4().copy(piv.matrixWorld).invert();
    const parts = [];
    const sockets = {};
    piv.children.forEach((ch) => {
      if (/^Socket_/.test(ch.name)) {
        sockets[ch.name] = { pos: ch.position.clone(), socketType: ch.userData.socketType };
      } else {
        parts.push(...bakeParts(ch, inv));
      }
    });
    tpl.pivots[name] = { pos: posInRoot(piv), parts, box: parts.length ? partsBox(parts) : null, sockets };
  });

  root.traverse((o) => {
    if (/^Socket_/.test(o.name) && !PIVOT_NAMES.includes(o.parent && o.parent.name)) {
      tpl.sockets[o.name] = { pos: posInRoot(o), socketType: o.userData.socketType };
    }
  });

  WHEEL_IDS.forEach((id) => {
    const w = root.getObjectByName(`wheel_${id}`);
    if (!w) return;
    const hub = tpl.sockets[`Socket_Wheel_${id}`] ? tpl.sockets[`Socket_Wheel_${id}`].pos : posInRoot(w);
    const parts = bakeParts(w, rootInv, hub);
    tpl.wheels[id] = { parts, radius: partsBox(parts).max.y };
  });
  const wl = root.getObjectByName("wheel_LOD1");
  if (wl) {
    const fl = tpl.sockets.Socket_Wheel_FL ? tpl.sockets.Socket_Wheel_FL.pos : posInRoot(wl);
    tpl.wheelLod = bakeParts(wl, rootInv, fl);
  }
  if (!tpl.wheels.FL || !tpl.wheels.FR) throw new Error(`${type}: missing wheel_FL/wheel_FR`);
  // A model with only one side authored reuses it mirrored by the rig's left/right choice.
  tpl.wheels.RL = tpl.wheels.RL || tpl.wheels.FL;
  tpl.wheels.RR = tpl.wheels.RR || tpl.wheels.FR;

  const tri = (parts) =>
    parts.reduce((s, p) => s + (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3, 0);
  tpl.tris.lod0 =
    tri(tpl.body) +
    Object.values(tpl.pivots).reduce((s, p) => s + tri(p.parts), 0) +
    WHEEL_IDS.reduce((s, id) => s + tri(tpl.wheels[id].parts), 0);
  tpl.tris.lod1 = tri(tpl.bodyLod) + (tpl.wheelLod ? tri(tpl.wheelLod) * 4 : 0);
  return tpl;
}

// ---------------------------------------------------------------- public API
let loader = null;
function getLoader() {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

export function loadVehicleModel(type) {
  if (templates.has(type)) return Promise.resolve(templates.get(type));
  return new Promise((resolve) => {
    getLoader().load(
      `${MODEL_BASE}${type}.glb`,
      (gltf) => {
        try {
          const tpl = buildTemplate(type, gltf);
          templates.set(type, tpl);
          modelStats.loaded++;
          resolve(tpl);
        } catch (err) {
          failures.set(type, String(err && err.message ? err.message : err));
          modelStats.failed++;
          console.warn("[models] template failed", type, err);
          resolve(null);
        }
      },
      undefined,
      (err) => {
        failures.set(type, String(err && err.message ? err.message : err));
        modelStats.failed++;
        console.warn("[models] load failed", type, err && err.message ? err.message : err);
        resolve(null);
      }
    );
  });
}

/**
 * Preload all vehicle GLBs. Resolves (never rejects) when done or after `timeoutMs`;
 * whatever has not finished by then keeps loading and is used by vehicles created later.
 */
export function preloadVehicleModels({ types = MODEL_TYPES, timeoutMs = 4000 } = {}) {
  if (modelsDisabled()) {
    modelStats.disabled = true;
    return Promise.resolve(modelStats);
  }
  if (!preloadPromise) {
    const t0 = performance.now();
    getVehicleAtlas();
    preloadPromise = MeshoptDecoder.ready
      .then(() => Promise.all(types.map(loadVehicleModel)))
      .then(() => {
        modelStats.ms = Math.round(performance.now() - t0);
        return modelStats;
      })
      .catch((err) => {
        console.warn("[models] preload failed", err);
        return modelStats;
      });
  }
  return Promise.race([preloadPromise, new Promise((r) => setTimeout(() => r(modelStats), timeoutMs))]);
}

export function getVehicleTemplate(type) {
  if (modelStats.disabled) return null;
  return templates.get(type) || null;
}

export function getModelFailures() {
  return Object.fromEntries(failures);
}
