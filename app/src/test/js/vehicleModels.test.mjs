import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// GLB contract checks (docs/ART-PIPELINE.md): reads only the glTF JSON chunk, no decoding needed.
const here = path.dirname(fileURLToPath(import.meta.url));
const modelsDir = path.resolve(here, "../../main/assets/game/models");
const TYPES = [
  "starter_truck",
  "ranger_raptor",
  "bronco_raptor",
  "wrx_rally",
  "challenger_widebody",
  "dakar_coupe",
  "cargo_van",
  "desert_buggy",
];
const CHASSIS_SOCKETS = {
  Socket_Battery: "U-02_Battery",
  Socket_Engine: "U-03_Engine",
  Socket_FuelTank: "U-05_FuelTank",
  Socket_Headlight_L: "U-04_Headlight",
  Socket_Headlight_R: "U-04_Headlight",
  Socket_RoofRack: "U-07_RoofRack",
  Socket_BullBar: "U-08_BullBar",
  Socket_Wheel_FL: "U-01_Wheel",
  Socket_Wheel_FR: "U-01_Wheel",
  Socket_Wheel_RL: "U-01_Wheel",
  Socket_Wheel_RR: "U-01_Wheel",
  Socket_Armor_Door_L: "U-06_ArmorPanel",
  Socket_Armor_Door_R: "U-06_ArmorPanel",
};

function readGlbJson(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, "glTF magic");
  const len = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, "first chunk is JSON");
  return JSON.parse(buf.subarray(20, 20 + len).toString("utf8"));
}

for (const type of TYPES) {
  test(`${type}.glb follows the vehicle node contract`, () => {
    const file = path.join(modelsDir, `${type}.glb`);
    assert.ok(fs.existsSync(file), `${file} exists`);
    assert.ok(fs.statSync(file).size < 400 * 1024, "under 400 KB");
    const gltf = readGlbJson(file);
    const nodes = gltf.nodes || [];
    const byName = Object.fromEntries(nodes.map((n) => [n.name, n]));
    assert.ok(byName[`VehicleRoot_${type}`], "root node");
    for (const n of ["Body", "Body_LOD1", "Hood_Pivot", "DoorL_Pivot", "DoorR_Pivot", "Trunk_Pivot", "wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR", "wheel_LOD1"]) {
      assert.ok(byName[n], `node ${n}`);
    }
    if (type === "cargo_van") {
      assert.ok(byName.VanDoorL_Pivot && byName.VanDoorR_Pivot, "van barn-door pivots");
    }
    for (const [sid, st] of Object.entries(CHASSIS_SOCKETS)) {
      assert.ok(byName[sid], `socket ${sid}`);
      assert.equal(byName[sid].extras && byName[sid].extras.socketType, st, `${sid} socketType`);
    }
    const matNames = (gltf.materials || []).map((m) => m.name);
    assert.ok(matNames.includes("DD_Body") && matNames.includes("DD_Rim"), "DD_ materials");
    assert.ok(!(gltf.images && gltf.images.length), "no embedded images (shared atlas)");
    assert.ok((gltf.extensionsUsed || []).includes("EXT_meshopt_compression"), "meshopt compressed");
    const extras = byName[`VehicleRoot_${type}`].extras || {};
    assert.ok(extras.tris_lod0 >= 3000 && extras.tris_lod0 <= 8000, `lod0 tris in budget (${extras.tris_lod0})`);
    assert.ok(extras.tris_lod1 <= extras.tris_lod0 * 0.3, `lod1 <= 30% (${extras.tris_lod1})`);
  });
}
