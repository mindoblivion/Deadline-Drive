// Compress Blender GLBs (tools/blender/build/*.glb) into the runtime folder with meshopt.
// Usage: npm i --prefix tools/blender && node tools/blender/compress.mjs [file.glb ...]
// Keeps every node (incl. empty socket/pivot nodes) and node names; drops nothing the runtime reads.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptDecoder } from "meshoptimizer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "build");
const dst = path.resolve(here, "../../app/src/main/assets/game/models");
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs.readdirSync(src).filter((f) => f.endsWith(".glb")).map((f) => path.join(src, f));
fs.mkdirSync(dst, { recursive: true });
const report = {};
for (const f of files) {
  const doc = await io.read(f);
  // No textures are embedded (the shared atlas is loaded once at runtime).
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true, keepAttributes: true, keepExtras: true }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" })
  );
  const out = path.join(dst, path.basename(f));
  await io.write(out, doc);
  const tris = {};
  for (const mesh of doc.getRoot().listMeshes()) {
    let t = 0;
    for (const p of mesh.listPrimitives()) t += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute("POSITION").getCount()) / 3;
    tris[mesh.getName()] = t;
  }
  report[path.basename(f, ".glb")] = { in: fs.statSync(f).size, out: fs.statSync(out).size, tris };
  console.log(path.basename(out), (fs.statSync(f).size / 1024).toFixed(0) + "KB ->", (fs.statSync(out).size / 1024).toFixed(1) + "KB");
}
fs.writeFileSync(path.join(src, "compress-report.json"), JSON.stringify(report, null, 1));
