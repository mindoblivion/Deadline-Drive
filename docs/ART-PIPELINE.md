# Vehicle art pipeline (Season 01: Dustfall)

Stylised low-poly GLB vehicles that drop into the existing modular rig in `src/vehicles.js`.
Everything is reproducible from scripts; nothing is hand-edited in a DCC.

```
tools/blender/
  make_atlas.py        shared 1024² RGBA atlas (albedo + paint mask) -> models/vehicle_atlas.webp
  atlas_regions.json   atlas region rects (written by make_atlas.py, read by the generator)
  export_specs.mjs     snapshots VEHICLE_SPECS dims -> vehicle_specs.json
  dd_geo.py            bmesh helpers (three.js coordinates in, per-face atlas UVs out)
  build_vehicles.py    builds, AO-bakes, exports and renders each chassis type
  compress.mjs         gltf-transform: dedup + prune(keep leaves) + meshopt -> app/.../game/models/
  build_all.sh         all of the above
tools/validate/headless.mjs   Playwright + SwiftShader smoke test (showroom, garage, driving)
app/src/main/assets/game/
  models/<type>.glb, models/vehicle_atlas.webp
  src/modelLoader.js   preload + cache + templates + paint material
  src/vfx.js           dust plumes, tyre-track ribbons, collision sparks
  vendor/addons/       GLTFLoader, BufferGeometryUtils, meshopt decoder (three r170, imports rewritten)
docs/art/              Blender previews (front 3/4 + chase cam), runtime/ = headless screenshots
```

## Regenerate

Requirements: Blender 4.2+ (`blender -b` headless works; Debian/Ubuntu arm64: `apt install blender python3-numpy`,
plus `libegl1 libegl-mesa0 libgl1-mesa-dri` so it starts without a GPU — rendering uses Cycles CPU),
python3 with numpy + Pillow, node 18+.

```bash
tools/blender/build_all.sh                 # everything (≈1 min per vehicle incl. preview render)
NO_RENDER=1 tools/blender/build_all.sh     # models only (~5 s per vehicle)
blender -b --factory-startup --python tools/blender/build_vehicles.py -- desert_buggy --samples 24
node tools/blender/compress.mjs            # after any Blender export (npm i --prefix tools/blender first)
node --test app/src/test/js/*.mjs          # includes the GLB contract test
node tools/validate/headless.mjs out/      # needs `npm i playwright && npx playwright install chromium`
```

Uncompressed GLBs + preview PNGs land in `tools/blender/build/` (git-ignored). Copy the previews you want
to keep into `docs/art/`.

`vehicle_specs.json` is a snapshot of wheelbase / track / wheel radius & width / ride height / colours.
If physics tuning changes those numbers, re-run `export_specs.mjs` and rebuild — at runtime the wheel
pivots always come from `VEHICLE_SPECS` (physics truth), so a stale body only looks slightly off, it never
breaks wheel placement.

## Budgets

| | target | current (LOD0 / LOD1 tris) |
|---|---|---|
| Rattler Hauler `starter_truck` | 3–8k tris | 5,484 / 958 |
| Sidewinder `ranger_raptor` | | 5,580 / 986 |
| Boulderback `bronco_raptor` | | 5,408 / 936 |
| Dust Devil `wrx_rally` | | 5,084 / 838 |
| Thunderhead `challenger_widebody` | | 4,916 / 788 |
| Dune Coupe `dakar_coupe` | | 4,916 / 788 |
| Packmule `cargo_van` | | 4,888 / 780 |
| Skeeter `desert_buggy` | | 4,864 / 772 |

* LOD0 3–8k tris including 4 wheels; LOD1 ≤ 30 % (Blender Decimate 0.3 of the closed body + an 8-segment wheel).
* GLB ≤ 400 KB after meshopt (currently 137–166 KB each, ≈1.2 MB for all 8). No textures inside GLBs.
* One shared 1024² atlas (`vehicle_atlas.webp`, ≈180 KB). GPU: ~5.3 MB with mips, loaded once.
* Per-vehicle draw calls: body (3 primitives: paint / glass / tail), hood, 2 doors, trunk (or 2 van doors),
  4 × (tyre + rim) — ≈ 15 + attached parts. Measured 27–31 meshes per fully-built rig vs 40–45 for the
  procedural rig. LOD1 (beyond 42 m, back at 36 m) draws body 3 + wheels 8 and hides hood/doors and the
  under-hood parts.
* VFX: 3 draw calls total for all vehicles (dust, sparks, tracks); 384 dust / 192 spark / 1,400 track-segment
  ring buffers simulated in the vertex shader.

## Node contract (what the runtime reads)

All transforms in the **vehicle root frame**: ground at y = 0, +Z = front, X = track (FL is −X), metres.

| node | notes |
|---|---|
| `VehicleRoot_<type>` | extras: `dd_type`, `dd_version`, `tris_lod0`, `tris_lod1` |
| `Body` | static shell. Materials `DD_Body`, `DD_Glass`, `DD_Taillight` |
| `Hood_Pivot` › `Hood` | pivot on the hinge edge (rear edge of the hood). Opens −70° about X |
| `DoorL_Pivot` › `DoorL` (+ `Socket_Armor_Door_L`) | pivot on the A-pillar hinge, door extends to −Z |
| `DoorR_Pivot` › `DoorR` (+ `Socket_Armor_Door_R`) | |
| `Trunk_Pivot` › `Trunk` | tailgate (bottom hinge, −90°), boot lid / engine lid (front hinge, +80°) or SUV hatch (top hinge) |
| `VanDoorL_Pivot` / `VanDoorR_Pivot` | vans only (outer vertical hinges, ±110°) |
| `wheel_FL/FR/RL/RR` | origin at hub centre, axle = X. Left wheels have the hub face on −X. `DD_Body` tyre + `DD_Rim` rim |
| `Socket_*` empties | extras `socketType`: `Socket_Wheel_FL..RR` U-01, `Socket_Battery` U-02, `Socket_Engine` U-03, `Socket_Headlight_L/R` U-04, `Socket_FuelTank` U-05, `Socket_Armor_Door_L/R` U-06 (children of the door pivots), `Socket_RoofRack` U-07, `Socket_BullBar` U-08 |
| `Body_LOD1`, `wheel_LOD1` | optional. `wheel_LOD1` is the left-side wheel; it is mirrored for the right |

Pivot open angles/axes stay in code (`vehicles.js`), so models only define where the hinge is.
Pivot and socket positions from the GLB override the procedural formulas; wheel pivots do not (physics).
Any node missing → that piece falls back to the procedural default. A GLB that fails to load → the
whole procedural rig (`createVehicleMesh(type, { procedural: true })` forces it; `?models=off` or
`localStorage.dd_models = "off"` disables GLBs globally for debugging/budget phones).

## Materials & atlas

| GLB material | runtime material |
|---|---|
| `DD_Body` | per-rig paint material (`createPaintMaterial`): atlas RGB × tint × vertex-colour AO |
| `DD_Glass` | shared `MAT_GLASS` |
| `DD_Taillight` | per-rig taillight material (brake / reverse states) |
| `DD_Rim` | per-wheel rim material, tinted by tier / rim style (`isRim`) |
| anything else | kept as authored (shared between instances) |

Atlas alpha is a **paint mask**: 1.0 = body colour (`VEHICLE_SPECS.bodyColor`), 0.5 = accent colour, 0 = untinted
(rust, steel, rubber, decals, grille…). `rig.bodyMat.color` remains the livery tint and only affects paint,
so the showroom livery picker works unchanged. Regions (px, top-left origin) are in `atlas_regions.json`:
paint, paintworn, accent, rust, steel, iron, chrome, rubber, tread, grille, bedliner, hazard, decal, lamp, canvas.

AO is baked per vehicle with Cycles into a per-corner vertex colour layer `Col` (plus a slight height gradient),
exported as `COLOR_0`, so the atlas stays shared.

## Naming conventions

* Files: `models/<VEHICLE_SPECS key>.glb` (`starter_truck.glb`, …), lower snake case.
* Nodes/materials exactly as in the tables above (case-sensitive). Extra helper nodes are fine and ignored.
* Socket empties start with `Socket_`; pivots end with `_Pivot`; LOD nodes end with `_LOD1`.

## Dropping in commissioned `.glb` files

1. Model in metres, Y-up glTF (Blender: Z-up scene, the exporter converts), +Z forward, ground at 0,
   wheels at `±trackWidth/2`, `±wheelbase/2`, `y = wheelRadius` from `VEHICLE_SPECS`.
2. Follow the node contract. Either use the `DD_*` material names + the shared atlas UV regions (cheapest:
   recolourable, shares one texture) or ship your own materials/textures (embedded; they are kept, shared between
   instances, and not livery-tinted — set `bodyMat`-style tinting only via `DD_Body`).
3. Keep ≤ 8k tris LOD0, add `Body_LOD1` (+ `wheel_LOD1`) at ~25 %.
4. Compress: `node tools/blender/compress.mjs path/to/vehicle.glb` (meshopt; quantised positions are fine — the
   loader dequantises and bakes node transforms).
5. Copy to `app/src/main/assets/game/models/<type>.glb`, run `node --test app/src/test/js/*.mjs`
   (contract test) and `node tools/validate/headless.mjs` and look at the screenshots.

## Runtime notes

* `game.js` awaits `preloadVehicleModels({ timeoutMs: 3500 })` (module top-level await) before constructing
  the engine. Loading is local (`https://appassets.androidplatform.net/assets/game/models/…`), ~130–180 ms for all
  8 on desktop SwiftShader. Anything slower than the timeout is used by vehicles created later.
* Template geometry and the atlas are pinned: `disposeObjectTree()` cannot free them (their `dispose` is a no-op).
* VFX infer motion from each rig's root transform (speed, surface via `isOnRoad`, collisions from sudden
  horizontal Δv) and tick from `scene.onBeforeRender`; quality follows Settings › particle quality
  (`off` disables, `low` halves emission and track life). Gameplay code can call `emitSparks()` / `emitDust()`
  from `vfx.js` directly.
* Colour grade: ACES filmic (already in `game.js`) + a "Dustfall" haze in `skyWeather.js` (horizon/fog lerp toward
  warm dust, fades out in rain).
