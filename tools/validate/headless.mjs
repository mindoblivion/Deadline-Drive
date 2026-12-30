// Headless WebGL smoke test for the WebView game (SwiftShader). Not shipped.
// Usage: node tools/validate/headless.mjs [outDir] [--only showroom|garage|drive] [--procedural]
// Needs: npm i playwright && npx playwright install chromium (+ install-deps on Linux).
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../app/src/main/assets/game");
const args = process.argv.slice(2);
const outDir = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(here, "out"));
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const extraQuery = args.includes("--procedural") ? "&models=off" : "";
fs.mkdirSync(outDir, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".glb": "model/gltf-binary", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": MIME[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const report = { errors: [], warnings: [], requestsFailed: [], shots: [], stats: {} };

async function openPage(query) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    const log = (n) => (...a) => (window.__bridge = window.__bridge || []).push([n, ...a]);
    window.AndroidBridge = new Proxy({}, { get: (_t, k) => log(String(k)) });
    try {
      localStorage.setItem("rustbelt_onboarding_done", "1");
    } catch {}
  });
  page.on("console", (m) => {
    if (m.type() === "error") report.errors.push(`[${query}] ${m.text()}`);
    if (m.type() === "warning") report.warnings.push(`[${query}] ${m.text()}`);
  });
  page.on("pageerror", (e) => report.errors.push(`[${query}] pageerror ${e.message}`));
  page.on("requestfailed", (r) => report.requestsFailed.push(r.url()));
  page.on("response", (r) => r.status() >= 400 && report.requestsFailed.push(`${r.status()} ${r.url()}`));
  await page.goto(`${base}?${query}${extraQuery}`, { waitUntil: "load" });
  await page.waitForFunction(() => window.RustbeltEngine, null, { timeout: 60000 });
  return page;
}

async function stats(page, key) {
  report.stats[key] = await page.evaluate(async () => {
    const ml = await import("./src/modelLoader.js");
    const e = window.RustbeltEngine;
    return {
      models: { ...ml.modelStats, failures: ml.getModelFailures() },
      calls: e.renderer.info.render.calls,
      triangles: e.renderer.info.render.triangles,
      programs: e.renderer.info.programs ? e.renderer.info.programs.length : null,
      geometries: e.renderer.info.memory.geometries,
      textures: e.renderer.info.memory.textures,
      glbRigs: (() => {
        let n = 0;
        let t = 0;
        e.scene.traverse((o) => {
          if (o.name === "BodyGLB") n++;
          if (o.name && o.name.startsWith("VehicleRoot_")) t++;
        });
        return { glb: n, total: t };
      })(),
    };
  });
}

async function shot(page, name) {
  const p = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: p });
  report.shots.push(p);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

if (!only || only === "showroom") {
  for (const [veh, build] of [["starter_truck", "stock"], ["ranger_raptor", "upgraded"], ["desert_buggy", "stock"], ["cargo_van", "stock"]]) {
    const page = await openPage(`mode=showroom&vehicle=${veh}&build=${build}`);
    await wait(2500);
    await shot(page, `showroom_${veh}_${build}`);
    if (veh === "starter_truck") {
      await page.evaluate(() => window.RustbeltEngine.showroomVehicleRig.setAllPanelsOpen(true));
      await wait(1500);
      await shot(page, `showroom_${veh}_open`);
    }
    await stats(page, `showroom_${veh}`);
    await page.close();
  }
}

if (!only || only === "garage" || only === "drive") {
  const page = await openPage("seed=424242");
  await wait(3000);
  await shot(page, "garage_onfoot");
  await stats(page, "garage");
  if (!only || only === "drive") {
    const info = await page.evaluate(() => {
      const e = window.RustbeltEngine;
      const v = e.world.worldVehicles.find((w) => w.type === "ranger_raptor") || e.world.worldVehicles[0];
      e._enterVehicle(v);
      e.driveInput.gas = true;
      return { type: v.type, x: v.x, z: v.z };
    });
    report.stats.driveVehicle = info;
    await wait(2500);
    await page.evaluate(() => (window.RustbeltEngine.driveInput.left = true));
    await wait(1500);
    await shot(page, "drive_1");
    await page.evaluate(() => {
      window.RustbeltEngine.driveInput.left = false;
      window.RustbeltEngine.driveInput.right = true;
    });
    await wait(2500);
    await shot(page, "drive_2");
    await page.evaluate(() => (window.RustbeltEngine.driveInput.right = false));
    await wait(3000);
    await shot(page, "drive_3");
    await stats(page, "drive");
    report.stats.driveAfter = await page.evaluate(() => {
      const v = window.RustbeltEngine.activeVehicle;
      return { speed: v.speed, x: v.x, z: v.z, mode: window.RustbeltEngine.mode };
    });
  }
  await page.close();
}

await browser.close();
server.close();
fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ errors: report.errors.slice(0, 20), requestsFailed: report.requestsFailed, stats: report.stats }, null, 1));
