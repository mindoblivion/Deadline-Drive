# Real-device release QA protocol

Run before every release candidate. Goal: prove the 25-car WebView/Three.js race is stable, fast enough and
recovers from interruptions on budget, mid and flagship Android hardware.

## 1. Device tiers (minimum one device per tier; two for budget)

| Tier | Profile | Example devices | Expectation |
|---|---|---|---|
| Budget | 3–4 GB RAM, Helio G/Unisoc/SD 4-series, Mali-G52/Adreno 610-class | Galaxy A14/A15, Redmi 12/13C, Moto G Play/G24 | Playable ≥ 30 FPS p50 after adaptive quality; no crashes |
| Mid | 6–8 GB, SD 7-series / Dimensity 7xxx | Pixel 7a/8a, Galaxy A54/A55, Nothing Phone (2a) | ≥ 45 FPS p50 at default settings |
| Flagship | 8–12 GB, SD 8 Gen 2+/Tensor G3+ | Galaxy S24, Pixel 8/9 Pro | ≥ 58 FPS p50 at max settings, no adaptive steps |

Record for each device: model, Android version, WebView version (Settings ▸ VIDEO ▸ Copy diagnostics header),
RAM, battery % at start, ambient temp (room), screen refresh rate.

## 2. Setup

1. Install the release-candidate build (`adb install -r app-release.apk`). Same build on every device.
2. Settings: defaults, except **Dev Performance Overlay ON** (or 5-tap the race status pill in-game).
3. Brightness 50 %, Wi-Fi on, Bluetooth on, battery saver OFF, unplugged (for battery runs).
4. Reset stats before each session:
   ```
   adb shell dumpsys gfxinfo com.aistudio.rustbeltrun.kmvxqp reset
   adb shell dumpsys batterystats --reset
   adb logcat -c
   adb logcat -s DDTelemetry RustbeltDiag RustbeltWebGL > logcat_<device>_<session>.txt &
   ```
   Note: the game renders inside the WebView, so `gfxinfo` measures the app's UI thread/compositor — use it for
   jank in Compose screens and as a sanity check; the overlay / `perf_summary` events are the authoritative
   game frame times.

## 3. Sessions

Each tier runs all sessions. Session length 15–30 min of continuous play (repeat matches/rematch).

| # | Session | Duration | What it stresses |
|---|---|---|---|
| S1 | Solo, default settings, normal play | 15 min | Baseline FPS, memory growth across rematches |
| S2 | **25-car pileup** (below) | 15 min | Draw calls, particles, physics, worst-case frame times |
| S3 | Endurance: back-to-back matches, max settings | 30 min | Thermals, leaks (heap, geometries, textures), battery |
| S4 | Multiplayer lobby (2+ phones) | 15 min | Remote players + Firestore sync alongside rendering |
| S5 | Interruptions (section 5) | ~15 min | Lifecycle, audio, context loss, recovery |

### 25-car pileup scenario
1. Start a solo match on `highway_sprint`; assemble the starter truck quickly (< 60 s) so the AI pack is still
   bunched near the garage/FM-170 merge.
2. Drive into the densest cluster of bots and stop broadside across the highway; use nitro into the pack to
   trigger chain collisions (sparks, smoke, debris, skid marks).
3. Hold in the pile for 60 s while the overlay shows `vehicles` ≥ 20; rotate the camera through 360°.
4. Repeat with weather `rain` (Settings ▸ VIDEO) — rain particles + collisions is the worst case.
5. Note the overlay's worst `frame p99`, `draws`, `tris`, `heap` during the pileup.

## 4. What to record

Every 5 min and at the pileup peak, screenshot the overlay. At session end:

| Item | How |
|---|---|
| FPS p50 / p95 & p99 frame time / long frames | Overlay + `perf_summary` (`match_fps_p50`, `match_frame_p95_ms`, `match_frame_p99_ms`, `match_long_frames`) in logcat or "Copy diagnostics" |
| Draw calls / triangles / geometries / textures | Overlay; geometries/textures must not climb across rematches (leak) |
| JS heap | Overlay `heap` (Chromium WebView); should plateau, not grow per match |
| Adaptive quality steps | `quality_step_down` events, overlay `quality L#` |
| UI jank | `adb shell dumpsys gfxinfo com.aistudio.rustbeltrun.kmvxqp` (Janky frames %, 90th/95th/99th percentile) |
| Memory | `adb shell dumpsys meminfo com.aistudio.rustbeltrun.kmvxqp` (TOTAL PSS, Graphics, GL mtrack) at 0/15/30 min; also the WebView renderer: `adb shell dumpsys meminfo | grep -i sandboxed_process` |
| Battery | `adb shell dumpsys batterystats com.aistudio.rustbeltrun.kmvxqp > bs.txt` + % drop per 30 min; optional Battery Historian |
| Thermal | `adb shell dumpsys thermalservice` (Thermal Status 0–6 at start/end), skin temp if exposed; note throttling = FPS drop after 10+ min |
| Crashes / errors | logcat `DDTelemetry` `[error]` lines, `render_process_gone`, ANR dialogs; `adb shell dumpsys dropbox --print data_app_crash` |
| Diagnostics dump | Settings ▸ VIDEO ▸ **Copy diagnostics** → paste into the results doc |

## 5. Interruption tests (during a race, mid-pileup where possible)

For each: game must resume to a rendering frame in **< 2 s** (`resume_latency.resume_ms`), audio must stop while
away and resume after, controls must not be stuck (gas/steer released), no crash.

| # | Test | Steps | Extra checks |
|---|---|---|---|
| I1 | Incoming call | Call the device from another phone; answer 20 s; hang up | Audio silent during call (audio focus loss), engine audio returns |
| I2 | App switch | Home → open Chrome 30 s → back via recents | `abandon_stage trigger=app_background` logged once; race continues |
| I3 | Long background | Home, lock screen 5 min, return | WebView not killed; if renderer was killed → `render_process_gone` + clean reload, no crash |
| I4 | Bluetooth audio switch | Connect/disconnect BT headphones mid-race | Audio follows route, no stall/crackle loop |
| I5 | Rotate | Rotate 180° (landscape ↔ reverse landscape); try portrait (should stay locked) | No reload, canvas resizes, HUD correct |
| I6 | Low memory | `adb shell am send-trim-memory com.aistudio.rustbeltrun.kmvxqp RUNNING_CRITICAL` then `... COMPLETE` (while backgrounded) | `trim_memory` logged; app survives or reloads cleanly |
| I7 | Notification shade / PiP-style overlays | Pull shade, open quick settings, dismiss | No pause bugs |
| I8 | Network drop (multiplayer) | Airplane mode 15 s mid-race, then off | Game keeps rendering; remote players resync |
| I9 | Kill renderer | `adb shell ps -A | grep sandboxed_process` → `adb shell kill <pid>` (root/emulator) or Chrome `chrome://crash` equivalent via debug build | WebView recreated (max 2×, then back to lobby); `render_process_gone` logged |

### WebView WebGL context loss
1. Debug build, attach `chrome://inspect` → console:
   ```js
   const ext = document.getElementById('gl-canvas').getContext('webgl2').getExtension('WEBGL_lose_context');
   ext.loseContext(); setTimeout(() => ext.restoreContext(), 3000);
   ```
2. Expect "GRAPHICS PAUSED" overlay, audio silenced, then scene restored within ~2 s of restore,
   `webgl_context_lost` / `webgl_context_restored` diagnostics in logcat, no stuck inputs, FPS back to baseline.
3. Repeat 3× in one match (leak check: geometries/textures/heap don't jump).

## 6. Pass / fail gates

| Gate | Budget | Mid | Flagship |
|---|---|---|---|
| FPS p50 over the session (`match_fps_p50`) | ≥ 30 | ≥ 45 | ≥ 58 |
| FPS p50 during 25-car pileup | ≥ 25 | ≥ 40 | ≥ 55 |
| p99 frame time (match) | ≤ 100 ms | ≤ 50 ms | ≤ 33 ms |
| Crashes / ANRs / `render_process_gone` | 0 | 0 | 0 |
| Unhandled JS errors | 0 new | 0 new | 0 new |
| Resume to first frame (all interruptions) | < 2 s | < 2 s | < 2 s |
| Memory growth over 30 min (PSS) | < 15 % | < 15 % | < 15 % |
| Battery drain | ≤ 15 %/30 min | ≤ 12 %/30 min | ≤ 10 %/30 min |
| Thermal status at 30 min | ≤ 3 (SEVERE fails) | ≤ 2 | ≤ 2 |
| Adaptive quality steps | allowed | ≤ 1 | 0 |

Any FAIL blocks release unless the owner signs off with a tracked issue.

## 7. Results template

Copy one block per device per release candidate.

```
Build: <versionName (versionCode)>   Date: <YYYY-MM-DD>   Tester: <name>
Device: <model>  Tier: <budget|mid|flagship>  Android: <ver>  WebView: <ver>  RAM: <GB>  Refresh: <Hz>
```

| Session | Duration | FPS p50 | p95 ms | p99 ms | Long frames | Max draws | Max tris | Heap start→end MB | PSS start→end MB | Battery Δ% | Thermal start→end | Quality steps | Crashes/errors | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| S1 Baseline | | | | | | | | | | | | | | |
| S2 Pileup | | | | | | | | | | | | | | |
| S3 Endurance | | | | | | | | | | | | | | |
| S4 Multiplayer | | | | | | | | | | | | | | |

| Interruption | resume_ms | Audio OK | Inputs OK | Crash | Result | Notes |
|---|---|---|---|---|---|---|
| I1 Call | | | | | | |
| I2 App switch | | | | | | |
| I3 Long background | | | | | | |
| I4 BT switch | | | | | | |
| I5 Rotate | | | | | | |
| I6 Trim memory | | | | | | |
| I7 Shade | | | | | | |
| I8 Network drop | | | | | | |
| I9 Kill renderer | | | | | | |
| Context loss ×3 | | | | | | |

Attach: overlay screenshots, logcat file, "Copy diagnostics" text, gfxinfo/meminfo/batterystats dumps.
