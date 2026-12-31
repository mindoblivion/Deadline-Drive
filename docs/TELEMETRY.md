# Telemetry, performance monitoring & crash reporting

Roadmap items #1 (stress profiling tooling) and #4 (telemetry / crash reporting).

## Architecture

```
game.js (small hook points)
  ├─ bootTelemetry.js   → installs window.onerror + unhandledrejection forwarding (imported first)
  ├─ telemetry.js       → FunnelTracker, logEvent(), reportJsError() (dedupe + rate limit), sanitizers
  ├─ perfMonitor.js     → PerfMonitor: frame stats, renderer.info, heap, overlay, summaries, adaptive quality
  └─ perfMath.js        → pure math: fpsBucket, percentile, FrameHistogram, quality ladder, AdaptiveQualityController
        │
        │  AndroidBridge.logEvent(name, jsonParams)      ← the ONLY analytics entry point
        │  AndroidBridge.reportJsError(message, stack, source)
        │  AndroidBridge.reportDiagnostics(json)         ← pre-existing, now also a breadcrumb
        ▼
ui/GameWebViewScreen.kt (RustbeltJsBridge)  — native rate limit (40/s), 8 KB param cap, JSON → Map
        ▼
telemetry/Telemetry.kt
  ├─ Telemetry (interface): logEvent / recordError / breadcrumb / setCustomKey
  ├─ LogcatTelemetry  → Logcat tag `DDTelemetry` + TelemetryRingBuffer (last 500 records)
  ├─ CompositeTelemetry (fan-out, a failing sink never throws)
  └─ TelemetryHub (process singleton; install(extraSinks) to add Firebase)
telemetry/DiagnosticsExport.kt → Settings ▸ VIDEO ▸ "Copy diagnostics" (device header + ring buffer → clipboard)
telemetry/FirebaseTelemetry.kt → commented out, ready to enable (below)
```

Native signals also logged: `render_process_gone` (+ non-fatal error), `trim_memory {level}`, `low_memory`,
lifecycle pause/resume and WebView (re)creation breadcrumbs.

Logcat: `adb logcat -s DDTelemetry RustbeltDiag RustbeltWebGL`

## Event schema

All names/params are sanitized in JS to Firebase limits (name ≤ 40 chars `[A-Za-z0-9_]`, ≤ 25 params,
string values ≤ 100 chars, booleans → 0/1). Funnel events carry common params
`track`, `humans`, `prior_finishes` (matches finished earlier in this WebView session).

| Event | When | Params |
|---|---|---|
| `starter_part_installed` | First install of each starter slot on the starter truck (once per slot per match) | `part_id`, `slot` (battery/ignition/wheels/fuel), `starter_done`, `starter_total`, `complete`, `elapsed_s` |
| `first_drive_started` | First time the player enters a vehicle in a match | `vehicle`, `elapsed_s` |
| `checkpoint_reached` | Each checkpoint gate, once per match | `cp_index`, `cp_label`, `crossed`, `total`, `elapsed_s`, `rank` |
| `match_finished` | `_finishMatch` | `victory`, `placement`, `reason` (extracted/wrecked), `elapsed_s`, `checkpoints`, `parts_installed`, `takedowns`, `top_speed_mph`, `pit_stops` |
| `abandon_stage` | LOBBY button (`leave_button`), end-screen RETURN (`return_lobby`, only if not finished), Android back → exit dialog (`exit_dialog`), app backgrounded mid-match (`app_background`). Once per trigger per match; never after `match_finished`. | `stage` (garage_empty / assembling / ready_not_driving / driving_pre_cp1 / racing_cpN), `trigger`, `elapsed_s`, `starter_done`, `checkpoints` |
| `device_fps_bucket` | First 30 s window of the session (`scope=first_window`) and every match end (`scope=match`) | `bucket` (`<20`, `20-29`, `30-44`, `45-59`, `60+`), `fps_p50`, `scope`, `quality_level` |
| `perf_summary` | Every 30 s of rendered frames, at match end, on leave, on background | `reason`, `window_s`, `fps`, `fps_avg`, `fps_p50`, `frame_p50_ms`, `frame_p95_ms`, `frame_p99_ms`, `frame_max_ms`, `long_frames` (>50 ms), `frames`, `vehicles`, `quality_level`, `fps_bucket`, `heap_used_mb`, `heap_limit_mb`, `draw_calls`, `triangles`, `geometries`, `textures`, `programs`, `pixel_ratio`, `mode`, `track`, `humans`, `elapsed_s`; at match end also `match_frames`, `match_fps_p50`, `match_frame_p95_ms`, `match_frame_p99_ms`, `match_long_frames`, `match_s` |
| `quality_step_down` | Adaptive fallback stepped down | `from_level`, `to_level`, `step`, `fps` |
| `resume_latency` | First rendered frame after `setPaused(false)` | `resume_ms` |
| `render_process_gone` | Native: WebView renderer died | `did_crash`, `priority_at_exit`, `recoveries` |
| `trim_memory` / `low_memory` | Native ComponentCallbacks2 | `level` |

Abandonment analysis: a match is abandoned when it has `abandon_stage` and no later `match_finished`
(an `app_background` abandon followed by a finish is a recovered background, not an abandon).

## Performance monitor

* Frame time = interval between **rendered** frames (respects the 30 FPS cap). Gaps across pause, context
  loss, world rebuild or any > 2 s gap are discarded, so backgrounding never pollutes p99.
* Window stats (30 s) use exact nearest-rank percentiles; whole-match stats use a 1 ms-bin histogram (fixed memory).
* JS heap via `performance.memory` (Chromium WebView only; absent elsewhere → fields omitted).
* renderer.info is the last frame's numbers (Three auto-resets per render).
* Active vehicles = player's vehicle + alive, unfinished AI bots + remote players.

### Dev overlay
Bottom-left monospace panel. Toggle: Settings ▸ VIDEO ▸ **Dev Performance Overlay** (`perfOverlay`,
persisted in DataStore), or **tap the race status pill (storm timer / POS / CP) 5× within 2.5 s**
(persisted in WebView localStorage `dd_perf_overlay`).

### Adaptive quality fallback
If the rolling 1 s FPS stays < 28 for 10 s (streak reset by pause/resume/context loss), step one level down,
then require another 10 s before the next step. Never steps back up within a session (no oscillation).
It clamps the **effective** settings only; the user's saved settings are untouched and every Kotlin settings
push is re-clamped. Disable with JS setting `adaptiveQuality: false` (no Kotlin toggle yet).

| Level | particles | pixel ratio cap | draw distance |
|---|---|---|---|
| 0 | user | user | user |
| 1 | low | user | user |
| 2 | low | 1.0 | user |
| 3 | low | 1.0 | standard |
| 4 | off | 0.9 | standard |
| 5 | off | 0.8 | near |

There are no shadow maps in the renderer (vehicles use contact-shadow planes, `castShadow` is off), so shadows
aren't a lever. Each value is `min(user, level)`.

## Pause / resume

Kotlin `ON_PAUSE` → `RustbeltEngine.setPaused(true)` + `WebView.onPause()`. `setPaused` now also suspends the
WebAudio `AudioContext` (previously only gains were zeroed) and the rAF loop already skips stepping/rendering
while paused. `ON_RESUME` resumes both and `resume_latency` measures time to the first rendered frame.

## WebView renderer death

`WebViewClient.onRenderProcessGone` (API 26+) logs a non-fatal + `render_process_gone`, detaches the dead
WebView, and bumps a generation key so Compose builds a new WebView (which reloads and re-runs `initMatch`;
match progress is lost locally — multiplayer state re-syncs from Firestore). After 2 recoveries in one screen
it returns to the lobby instead of looping.

## Enabling Firebase Crashlytics + Analytics (TODO — blocked on files owned elsewhere)

`google-services.json` is not in the repo and `app/build.gradle.kts` / `gradle/libs.versions.toml` belong to the
build/CI agent, so this is prepared but disabled.

1. **Firebase console**: add an Android app with package `com.mindoblivion.deadlinedrive`, enable Crashlytics
   and Analytics, download `google-services.json` → `app/google-services.json` (keep out of public git if
   preferred; CI can write it from a secret).
2. **gradle/libs.versions.toml**:
   ```toml
   [versions]
   firebaseBom = "<latest>"          # e.g. 34.x
   crashlyticsPlugin = "<latest>"    # e.g. 3.0.x
   [libraries]
   firebase-bom = { group = "com.google.firebase", name = "firebase-bom", version.ref = "firebaseBom" }
   firebase-crashlytics = { group = "com.google.firebase", name = "firebase-crashlytics" }
   firebase-analytics = { group = "com.google.firebase", name = "firebase-analytics" }
   [plugins]
   firebase-crashlytics = { id = "com.google.firebase.crashlytics", version.ref = "crashlyticsPlugin" }
   ```
3. **Root build.gradle.kts**: `alias(libs.plugins.firebase.crashlytics) apply false`.
4. **app/build.gradle.kts**: add `alias(libs.plugins.firebase.crashlytics)` to `plugins {}` (google-services is
   already applied) and
   ```kotlin
   implementation(platform(libs.firebase.bom))
   implementation(libs.firebase.crashlytics)
   implementation(libs.firebase.analytics)
   ```
   If R8 is enabled later, Crashlytics needs mapping upload (automatic with the plugin) — keep
   `-keepattributes SourceFile,LineNumberTable` in proguard-rules.pro.
5. **NDK Crashlytics is NOT needed**: there is no app-owned native code (game runs in WebView/Three.js; WebView
   renderer crashes surface via `onRenderProcessGone`, which we report as non-fatals).
6. Uncomment `app/src/main/java/com/mindoblivion/deadlinedrive/telemetry/FirebaseTelemetry.kt` and call
   `TelemetryHub.install(FirebaseTelemetry())` at the top of `MainActivity.onCreate` (before `setContent`).
   `perf_summary` is routed to Crashlytics logs (not Analytics) to stay inside Analytics quotas;
   `device_fps_bucket` also sets the `device_fps_bucket` user property — register it in the console.
7. Register custom definitions in Analytics for the params you want in reports (e.g. `stage`, `trigger`,
   `bucket`, `slot`, `cp_index`, `placement`, `reason`).
8. Verify: `adb shell setprop debug.firebase.analytics.app com.mindoblivion.deadlinedrive` → DebugView; force a
   test crash in a debug build; check a JS error appears as a non-fatal grouped by JS frame (`JsException`).
9. Privacy: no user IDs, callsigns or lobby IDs are sent as event params. The lobby id does appear in
   breadcrumbs, which become Crashlytics logs once enabled — drop it from the `webview_create` breadcrumb if
   that's not acceptable. Update the Play Data safety form (crash logs, diagnostics, app interactions) before release.
