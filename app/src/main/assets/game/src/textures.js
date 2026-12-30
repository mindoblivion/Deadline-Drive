import * as THREE from "../vendor/three.module.min.js";

function pseudoNoise(x, y, seed = 1337) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
  return n - Math.floor(n);
}

export function createTexasAsphaltTextures(maxAniso = 4) {
  const w = 512;
  const h = 512;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const ctx = colorCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext("2d");

  // Outer caliche/gravel shoulders
  ctx.fillStyle = "#8a6d4f";
  ctx.fillRect(0, 0, w, h);
  rCtx.fillStyle = "#f2f2f2";
  rCtx.fillRect(0, 0, w, h);

  // Main weathered Texas 2-lane asphalt slab (center 78%)
  const roadLeft = Math.round(w * 0.11);
  const roadW = Math.round(w * 0.78);
  ctx.fillStyle = "#36383e";
  ctx.fillRect(roadLeft, 0, roadW, h);
  rCtx.fillStyle = "#c8c8c8";
  rCtx.fillRect(roadLeft, 0, roadW, h);

  // Tire-worn darker polished tracks in both lanes
  const drawLaneWear = (cx) => {
    const grad = ctx.createLinearGradient(cx - 28, 0, cx + 28, 0);
    grad.addColorStop(0, "rgba(20, 22, 26, 0)");
    grad.addColorStop(0.5, "rgba(20, 22, 26, 0.34)");
    grad.addColorStop(1, "rgba(20, 22, 26, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 28, 0, 56, h);

    // Slightly smoother tire tracks for subtle wet-road sheen
    const rGrad = rCtx.createLinearGradient(cx - 24, 0, cx + 24, 0);
    rGrad.addColorStop(0, "rgba(115, 115, 115, 0)");
    rGrad.addColorStop(0.5, "rgba(115, 115, 115, 0.65)");
    rGrad.addColorStop(1, "rgba(115, 115, 115, 0)");
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(cx - 24, 0, 48, h);
  };
  drawLaneWear(Math.round(w * 0.31));
  drawLaneWear(Math.round(w * 0.39));
  drawLaneWear(Math.round(w * 0.61));
  drawLaneWear(Math.round(w * 0.69));

  // Fine chip-seal stone aggregate speckles + gravel shoulder pebbles
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(pseudoNoise(i, 1.3) * w);
    const y = Math.floor(pseudoNoise(i, 7.9) * h);
    const v = pseudoNoise(i, 19.1);
    const onRoad = x > roadLeft + 4 && x < roadLeft + roadW - 4;
    if (onRoad) {
      const shade = v > 0.55 ? 84 : 38;
      ctx.fillStyle = `rgba(${shade}, ${shade + 2}, ${shade + 5}, 0.38)`;
      ctx.fillRect(x, y, 2, 2);
    } else {
      const r = v > 0.5 ? 164 : 108;
      ctx.fillStyle = `rgba(${r}, ${r - 28}, ${r - 52}, 0.45)`;
      ctx.fillRect(x, y, 3, 2);
    }
  }

  // Tar crack repair snakes across aged Texas asphalt
  ctx.strokeStyle = "rgba(18, 19, 22, 0.55)";
  ctx.lineWidth = 2;
  for (let c = 0; c < 7; c++) {
    let cx = roadLeft + 24 + pseudoNoise(c, 3.1) * (roadW - 48);
    let cy = pseudoNoise(c, 8.4) * h;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (pseudoNoise(c * 10 + s, 2.2) - 0.5) * 42;
      cy += 18 + pseudoNoise(c * 10 + s, 5.7) * 26;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Solid crisp white outer edge fog lines
  ctx.fillStyle = "#e8e3d9";
  ctx.fillRect(roadLeft + 14, 0, 7, h);
  ctx.fillRect(roadLeft + roadW - 21, 0, 7, h);

  // Classic Texas FM dashed yellow centerline (2 dashes per repeat tile)
  ctx.fillStyle = "#f2b705";
  const midX = Math.round(w * 0.5) - 4;
  ctx.fillRect(midX, 24, 8, 96);
  ctx.fillRect(midX, 280, 8, 96);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = Math.min(4, maxAniso);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = Math.min(4, maxAniso);

  return { map, roughnessMap };
}

export function createDesertTerrainTexture(maxAniso = 4) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#d9c6b0";
  ctx.fillRect(0, 0, size, size);

  // Multi-scale wind-rippled sand & caliche grit
  for (let y = 0; y < size; y += 4) {
    const wave = Math.sin(y * 0.09) * 8;
    ctx.fillStyle = wave > 0 ? "rgba(255,255,255,0.06)" : "rgba(92,58,34,0.07)";
    ctx.fillRect(0, y, size, 3);
  }

  for (let i = 0; i < 8500; i++) {
    const x = Math.floor(pseudoNoise(i, 4.1) * size);
    const y = Math.floor(pseudoNoise(i, 9.7) * size);
    const v = pseudoNoise(i, 14.3);
    if (v > 0.78) {
      ctx.fillStyle = "rgba(116, 78, 48, 0.28)";
      ctx.fillRect(x, y, 3, 2);
    } else if (v < 0.22) {
      ctx.fillStyle = "rgba(248, 232, 210, 0.25)";
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(96, 96);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, maxAniso);
  return tex;
}

export function createConcreteSlabTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#666b73";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 2400; i++) {
    const x = Math.floor(pseudoNoise(i, 2.1) * size);
    const y = Math.floor(pseudoNoise(i, 6.3) * size);
    const v = pseudoNoise(i, 11.7);
    ctx.fillStyle = v > 0.5 ? "rgba(255,255,255,0.08)" : "rgba(20,24,30,0.12)";
    ctx.fillRect(x, y, 2, 2);
  }

  // Oil stain patches + expansion joints
  const oil = ctx.createRadialGradient(128, 128, 6, 128, 128, 52);
  oil.addColorStop(0, "rgba(18, 16, 14, 0.52)");
  oil.addColorStop(1, "rgba(18, 16, 14, 0)");
  ctx.fillStyle = oil;
  ctx.fillRect(60, 60, 140, 140);

  ctx.strokeStyle = "rgba(24, 28, 34, 0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.lineTo(size, 128);
  ctx.moveTo(128, 0);
  ctx.lineTo(128, size);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a single 512x512 procedural texture atlas per vehicle shared across
 * body shell, hood, trunk/tailgate/barn doors, side doors, and detachable parts.
 */
export function createVehicleAtlasTexture(bodyColorHex = 0xea580c, accentColorHex = 0x1e293b) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  const hexToCss = (hex) => `#${(hex & 0xffffff).toString(16).padStart(6, "0")}`;

  // Primary paint zone (full base)
  ctx.fillStyle = hexToCss(bodyColorHex);
  ctx.fillRect(0, 0, size, size);

  // Subtle automotive clearcoat flake & desert dust grain
  for (let i = 0; i < 4200; i++) {
    const x = Math.floor(pseudoNoise(i, 3.7, bodyColorHex & 0xff) * size);
    const y = Math.floor(pseudoNoise(i, 9.1, accentColorHex & 0xff) * size);
    const v = pseudoNoise(i, 17.3);
    ctx.fillStyle = v > 0.5 ? "rgba(255,255,255,0.055)" : "rgba(0,0,0,0.065)";
    ctx.fillRect(x, y, 2, 2);
  }

  // Lower rocker/dust gradient for grounded silhouette depth
  const grad = ctx.createLinearGradient(0, size * 0.68, 0, size);
  grad.addColorStop(0, "rgba(180, 145, 105, 0)");
  grad.addColorStop(1, "rgba(130, 96, 62, 0.28)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, size * 0.68, size, size * 0.32);

  // Crisp subtle panel seam grid
  ctx.strokeStyle = "rgba(10, 14, 20, 0.18)";
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, size - 8, size - 8);
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(size, 256);
  ctx.moveTo(256, 0);
  ctx.lineTo(256, size);
  ctx.stroke();

  // Accent livery stripe along top edge for trim UV band
  ctx.fillStyle = hexToCss(accentColorHex);
  ctx.fillRect(0, 0, size, 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

