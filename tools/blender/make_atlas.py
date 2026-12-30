#!/usr/bin/env python3
"""Generate the shared Deadline Drive vehicle atlas (1024x1024, RGBA).

RGB  = albedo ("Season 01: Dustfall": sun-bleached paint, rust, worn steel, rubber).
A    = paint mask read by the runtime shader (src/modelLoader.js):
         1.0  -> tinted by the vehicle body colour (and livery tint)
         0.5  -> tinted by the vehicle accent colour
         0.0  -> untinted (rust, steel, rubber, decals, grille ...)
Regions are listed in atlas_regions.json, which build_vehicles.py reads for UV layout.

Usage:  python3 tools/blender/make_atlas.py  [out_dir]
Writes: atlas_regions.json (next to this script), vehicle_atlas.png (out_dir, Blender source)
        and app/src/main/assets/game/models/vehicle_atlas.webp (runtime copy).
Deterministic (fixed seed). Needs numpy + Pillow.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "build")
RUNTIME_DIR = os.path.join(REPO, "app", "src", "main", "assets", "game", "models")
S = 1024
rng = np.random.default_rng(1701)

# name: (x, y, w, h) in pixels, origin top-left
REGIONS = {
    "paint":   (0, 0, 512, 512),
    "accent":  (512, 0, 256, 256),
    "rust":    (768, 0, 256, 256),
    "steel":   (512, 256, 256, 256),
    "iron":    (768, 256, 256, 256),
    "rubber":  (0, 512, 256, 256),
    "tread":   (256, 512, 256, 256),
    "grille":  (512, 512, 256, 256),
    "bedliner": (768, 512, 256, 256),
    "hazard":  (0, 768, 256, 128),
    "decal":   (256, 768, 256, 256),
    "lamp":    (0, 896, 128, 128),
    "chrome":  (128, 896, 128, 128),
    "paintworn": (512, 768, 256, 256),
    "canvas":  (768, 768, 256, 256),
}
MASK = {"paint": 1.0, "paintworn": 1.0, "accent": 0.5}


def fbm(w, h, octaves=5, base=4):
    out = np.zeros((h, w), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        n = base * (2 ** o)
        g = rng.random((n + 1, n + 1)).astype(np.float32)
        img = Image.fromarray((g * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
        out += amp * (np.asarray(img, np.float32) / 255.0)
        tot += amp
        amp *= 0.5
    return out / tot


def speckle(w, h, density, size=1):
    m = (rng.random((h, w)) < density).astype(np.float32)
    if size > 1:
        m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(size)), np.float32) / 255
    return m


def scratches(w, h, n, length=(10, 60), seedw=1):
    im = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(im)
    for _ in range(n):
        x, y = rng.random() * w, rng.random() * h
        a = rng.random() * np.pi
        L = rng.uniform(*length)
        d.line([(x, y), (x + np.cos(a) * L, y + np.sin(a) * L)], fill=int(rng.uniform(120, 255)), width=seedw)
    return np.asarray(im, np.float32) / 255


def col(hexs):
    h = hexs.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def mix(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return a * (1 - t) + b * t


def rust_layer(w, h):
    n = fbm(w, h, 6, 3)
    n2 = fbm(w, h, 4, 12)
    c1, c2, c3 = col("#5a2a12"), col("#9a4a1c"), col("#c27a3a")
    rgb = mix(np.broadcast_to(c1, (h, w, 3)), np.broadcast_to(c2, (h, w, 3)), n)
    rgb = mix(rgb, np.broadcast_to(c3, (h, w, 3)), np.clip((n2 - 0.55) * 3, 0, 1))
    rgb *= (0.8 + 0.35 * speckle(w, h, 0.08))[..., None]
    return np.clip(rgb, 0, 1)


def paint_region(w, h, wear):
    """Neutral, sun-bleached paint (tinted at runtime) with chips revealing rust."""
    base = 0.86 + 0.08 * (fbm(w, h, 5, 4) - 0.5)
    streak = fbm(w, h // 8, 3, 6)
    streak = np.asarray(Image.fromarray((streak * 255).astype(np.uint8)).resize((w, h)), np.float32) / 255
    base -= 0.06 * (streak - 0.5)
    sc = scratches(w, h, 90 + int(wear * 200), (8, 50))
    base = base + 0.10 * sc  # bright scratches (primer)
    rgb = np.stack([base] * 3, -1)
    # dust film (warm, slightly lightening)
    dust = np.clip((fbm(w, h, 4, 5) - 0.35) * 1.6, 0, 1) * 0.35
    rgb = mix(rgb, np.broadcast_to(col("#e3d0ae"), (h, w, 3)), dust * 0.5)
    alpha = np.ones((h, w), np.float32)
    # rust chips: untinted
    chip_n = fbm(w, h, 6, 6)
    chips = np.clip((chip_n - (0.74 - 0.18 * wear)) * 12, 0, 1)
    spk = speckle(w, h, 0.0003 + 0.0012 * wear, 3)
    spk = np.asarray(Image.fromarray((spk * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.0)), np.float32) / 255
    chips = np.maximum(chips, np.clip(spk * 2.2, 0, 1))
    r = rust_layer(w, h)
    rgb = mix(rgb, r, chips)
    alpha = alpha * (1 - chips)
    # thin dark rim round each chip
    edge = np.asarray(Image.fromarray((chips * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)), np.float32) / 255 - chips
    rgb *= (1 - 0.35 * np.clip(edge, 0, 1))[..., None]
    return np.clip(rgb, 0, 1), alpha


def steel_region(w, h, tone, rough=0.5):
    n = fbm(w, h, 5, 4)
    brushed = np.asarray(Image.fromarray((rng.random((h, 1)) * 255).astype(np.uint8)).resize((w, h)), np.float32) / 255
    v = tone + 0.10 * (n - 0.5) + 0.05 * (brushed - 0.5)
    v += 0.12 * scratches(w, h, 120, (5, 30))
    rgb = np.stack([v, v * 0.99, v * 0.96], -1)
    rr = rust_layer(w, h)
    t = np.clip((fbm(w, h, 5, 5) - 0.68) * 5, 0, 1) * rough
    return np.clip(mix(rgb, rr, t), 0, 1)


def build():
    img = np.zeros((S, S, 3), np.float32)
    alpha = np.zeros((S, S), np.float32)

    def put(name, rgb, a=None):
        x, y, w, h = REGIONS[name]
        img[y:y + h, x:x + w] = rgb
        alpha[y:y + h, x:x + w] = MASK.get(name, 0.0) if a is None else a

    p, a = paint_region(512, 512, 0.25)
    put("paint", p, a)
    p, a = paint_region(256, 256, 0.9)
    put("paintworn", p, a)
    p, a = paint_region(256, 256, 0.15)
    put("accent", p, a * 0.5)
    put("rust", rust_layer(256, 256))
    put("steel", steel_region(256, 256, 0.62, 0.4))
    put("iron", steel_region(256, 256, 0.16, 0.7))
    put("chrome", steel_region(128, 128, 0.82, 0.1))

    # rubber sidewall: dark, dusty with faint ring text
    w, h = 256, 256
    v = 0.09 + 0.03 * fbm(w, h, 5, 6)
    dust = np.clip(fbm(w, h, 4, 3) - 0.4, 0, 1) * 0.35
    rgb = mix(np.stack([v] * 3, -1), np.broadcast_to(col("#a08a6a"), (h, w, 3)), dust)
    put("rubber", rgb)

    # tread: chunky blocks (u around circumference, v across width)
    im = Image.new("L", (256, 256), 30)
    d = ImageDraw.Draw(im)
    for i in range(8):
        y0 = i * 32
        off = 0 if i % 2 == 0 else 24
        d.rectangle([off + 8, y0 + 4, off + 100, y0 + 26], fill=70)
        d.rectangle([off + 130, y0 + 4, off + 220, y0 + 26], fill=70)
    t = np.asarray(im.filter(ImageFilter.GaussianBlur(1.2)), np.float32) / 255
    t = t + 0.04 * fbm(256, 256, 4, 8)
    rgb = mix(np.stack([t] * 3, -1), np.broadcast_to(col("#9b8466"), (256, 256, 3)), np.clip(fbm(256, 256, 3, 4) - 0.45, 0, 1) * 0.6)
    put("tread", rgb)

    # grille: dark mesh with steel bars
    im = Image.new("L", (256, 256), 18)
    d = ImageDraw.Draw(im)
    for i in range(0, 256, 16):
        d.line([(0, i), (256, i)], fill=95, width=4)
    for i in range(0, 256, 64):
        d.line([(i, 0), (i, 256)], fill=70, width=6)
    g = np.asarray(im, np.float32) / 255
    put("grille", np.stack([g, g * 0.98, g * 0.95], -1))

    # bedliner: speckled dark grey
    v = 0.18 + 0.06 * fbm(256, 256, 5, 16) + 0.08 * speckle(256, 256, 0.05)
    rgb = mix(np.stack([v] * 3, -1), np.broadcast_to(col("#b09a76"), (256, 256, 3)), np.clip(fbm(256, 256, 3, 3) - 0.5, 0, 1))
    put("bedliner", rgb)

    # hazard chevrons, weathered
    im = Image.new("RGB", (256, 128), (24, 22, 20))
    d = ImageDraw.Draw(im)
    for i in range(-128, 384, 64):
        d.polygon([(i, 0), (i + 32, 0), (i + 32 + 128, 128), (i + 128, 128)], fill=(222, 160, 28))
    hz = np.asarray(im, np.float32) / 255
    hz = mix(hz, rust_layer(256, 128), np.clip((fbm(256, 128, 5, 6) - 0.66) * 5, 0, 1))
    put("hazard", hz)

    # decal sheet: race roundel + stencil text "DUSTFALL 01" on bleached plate
    im = Image.new("RGB", (256, 256), (214, 204, 182))
    d = ImageDraw.Draw(im)
    d.ellipse([28, 20, 228, 220], fill=(236, 232, 220), outline=(30, 28, 26), width=10)
    try:
        f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 120)
        f2 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 22)
    except Exception:
        f = f2 = ImageFont.load_default()
    d.text((128, 118), "01", fill=(30, 28, 26), font=f, anchor="mm")
    d.rectangle([0, 228, 256, 256], fill=(30, 28, 26))
    d.text((128, 242), "DUSTFALL", fill=(222, 160, 28), font=f2, anchor="mm")
    dc = np.asarray(im, np.float32) / 255
    dc = dc * (0.85 + 0.2 * fbm(256, 256, 5, 8))[..., None]
    put("decal", np.clip(dc, 0, 1))

    # amber lamp lens
    yy, xx = np.mgrid[0:128, 0:128] / 127.0
    glow = 1 - np.clip(np.hypot(xx - 0.5, yy - 0.5) * 1.6, 0, 1)
    lamp = mix(np.broadcast_to(col("#8a4a0a"), (128, 128, 3)), np.broadcast_to(col("#ffd27a"), (128, 128, 3)), glow)
    put("lamp", lamp)

    # canvas / tarp (accent-free khaki)
    n = fbm(256, 256, 5, 8)
    weave = (np.sin(np.arange(256) * 1.6)[None, :] * np.sin(np.arange(256) * 1.6)[:, None]) * 0.03
    v = 0.5 + 0.12 * (n - 0.5) + weave
    put("canvas", np.clip(np.stack([v * 1.05, v * 0.95, v * 0.72], -1), 0, 1))

    rgba = np.concatenate([img, alpha[..., None]], -1)
    return Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), "RGBA")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(RUNTIME_DIR, exist_ok=True)
    im = build()
    im.save(os.path.join(OUT_DIR, "vehicle_atlas.png"))
    im.save(os.path.join(RUNTIME_DIR, "vehicle_atlas.webp"), "WEBP", quality=88, method=6, exact=True)
    # UV regions normalised with glTF/three UV convention (v from top) -> Blender flips later
    reg = {k: {"px": v, "uv": [v[0] / S, v[1] / S, v[2] / S, v[3] / S]} for k, v in REGIONS.items()}
    with open(os.path.join(HERE, "atlas_regions.json"), "w") as f:
        json.dump({"size": S, "regions": reg, "mask": MASK}, f, indent=1)
    print("atlas written", OUT_DIR, RUNTIME_DIR)


if __name__ == "__main__":
    main()
