#!/usr/bin/env bash
# Rebuild every vehicle GLB + preview. Needs Blender 4.2+ on PATH (headless OK), python3 with numpy+Pillow, node 18+.
set -euo pipefail
cd "$(dirname "$0")"
node export_specs.mjs ../../app/src/main/assets/game/src/vehicles.js > vehicle_specs.json   # snapshot VEHICLE_SPECS dims
python3 make_atlas.py                                                                        # atlas + regions
for t in $(python3 -c "import json;print(' '.join(json.load(open('vehicle_specs.json'))))"); do
  blender -b --factory-startup --python build_vehicles.py -- "$t" ${SAMPLES:+--samples $SAMPLES} ${NO_RENDER:+--no-render}
done
npm install --no-audit --no-fund >/dev/null
node compress.mjs
