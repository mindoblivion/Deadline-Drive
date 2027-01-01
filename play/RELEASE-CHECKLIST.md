# Release checklist — Deadline Drive (first Google Play upload)

Grounded in `main` @ `5289b75`. Requirements verified Dec 30, 2026 against the cited pages.

## 0. 🚨 Decide the package name BEFORE the first upload

Current (`app/build.gradle.kts`):
```kotlin
namespace = "com.example"
applicationId = "com.aistudio.rustbeltrun.kmvxqp"   // AI Studio scaffold, old title "Rustbelt Run"
```

**WARNING: the `applicationId` becomes permanent the moment any APK/AAB is uploaded to Play Console (any track, including internal testing). It can never be changed or reused**, and the Firebase Android app, Google Sign-In OAuth client (SHA-1/SHA-256) and `google-services.json` are all keyed to it.

Recommendation: **`com.mindoblivion.deadlinedrive`** (matches GitHub owner, reverse-DNS, no stale "rustbelt", no random suffix).

Steps (single PR, code owners only — not part of this docs PR):
- [x] `applicationId = "com.mindoblivion.deadlinedrive"` (feat/identity-compliance)
- [x] `namespace = "com.mindoblivion.deadlinedrive"` and move sources `com/example/**` → `com/mindoblivion/deadlinedrive/**` (package declarations, imports, `R`/`BuildConfig` imports, test packages in `app/src/test` + `androidTest`, `robolectric.properties` if it names the package). `MainActivity` is referenced relatively (`.MainActivity`) in the manifest so it follows the namespace.
- [ ] `namespace` ≠ `applicationId` is allowed, but keep them equal to avoid confusion.
- [ ] Firebase console: **add a new Android app** with the new package, add debug + upload + **Play App Signing** SHA-1/SHA-256, download new `google-services.json`; confirm `default_web_client_id` still resolves (Credential Manager sign-in fails silently otherwise — `GoogleAuthHelper.kt` returns `onUnauthenticated`).
- [ ] Note `firebase_applet_config.xml` points at Firestore database `ai-studio-android-rustbelt-…`; renaming the DB is optional (not user-visible) but decide now if you want a clean prod project, since moving user data later is painful.
- [ ] Rename leftovers that users or reviewers can see: launcher icon/logo `ic_rustbelt_logo`, DataStore name `rustbelt_settings` (changing it **resets local settings** — do it before launch or migrate), log tags `Rustbelt*` (harmless).
- [ ] `metadata.json` → remove unused `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`.

## 1. Signing — Play App Signing + upload key

- [ ] New apps must publish as **Android App Bundle (.aab)**; Play App Signing is mandatory for AAB. Let Google generate and hold the **app signing key**.
- [ ] Create a separate **upload key** (`keytool -genkeypair -v -keystore deadline-drive-upload.jks -keyalg RSA -keysize 4096 -validity 10000 -alias upload`). Existing gradle expects `KEYSTORE_PATH` (default `my-upload-key.jks`), alias `upload`, `STORE_PASSWORD`, `KEY_PASSWORD` env vars — keep that contract.
- [ ] Back up the upload keystore + passwords in two places (password manager + offline). Never commit it — **`.gitignore` currently ignores only `debug.keystore`, not `*.jks`**, and gradle's default path is `${rootDir}/my-upload-key.jks` (repo root). Add `*.jks` to `.gitignore` before generating the key.
- [ ] After first upload: copy **App signing key SHA-1/SHA-256** from Play Console → *Test and release → App integrity* into Firebase → otherwise Google Sign-In breaks for Play-installed builds only.
- [ ] Lost upload key → request reset in Play Console (possible because Google holds the app signing key).

## 2. Build config

- [ ] `targetSdk = 37`, `compileSdk 37` ✅ — exceeds Play's rule: **from Aug 31, 2026 new apps and updates must target API 36+** (source: <https://developer.android.com/google/play/requirements/target-sdk>, updated 2026-12-24). Re-check each August.
- [ ] `minSdk = 24` — fine; confirm WebGL2/Three.js perf on API 24-26 devices in pre-launch report, or raise to 26.
- [ ] `versionCode` must increase on every upload (start 1; suggest `yyMMddNN` or simple increments); `versionName` "1.0.0-dustfall".
- [ ] Release: consider `isMinifyEnabled = true` + `isShrinkResources = true` (keep rules for Firebase `@Keep` models already present; WebView JS bridge class needs `-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }`). Test thoroughly — WebView bridge breaks silently if stripped.
- [ ] `isCrunchPngs = false` (AI Studio) — fine.
- [ ] Remove `Deadline_x5f_Drive_x5f_All_x5f_Images_x5f_Bundle.zip` (24 MB) from the repo root if not needed (it's not in the AAB, but bloats clones).
- [ ] AAB size: check under 200 MB base (Three.js + assets is small; fonts/images OK).

## 3. Policy / App content (Play Console → Policy → App content)

- [ ] Privacy policy URL live (draft `docs/privacy/index.html`) **and linked inside the app** — currently missing (see `play/DATA-SAFETY.md` Gap 3).
- [ ] Data safety form per `play/DATA-SAFETY.md`, incl. **delete-account URL** (draft `docs/delete-account/index.html`).
- [ ] Account deletion: in-app path exists (Settings → Account & Data Deletion) but finish server-side cleanup (DATA-SAFETY Gap 1). Requirement source: <https://support.google.com/googleplay/android-developer/answer/13327111>.
- [ ] App access: Online features need Google sign-in → provide reviewer instructions ("Tap QUICK RACE for full gameplay without an account; online lobbies require any Google account") — Play asks for test credentials if features are behind login.
- [ ] Ads: **No**. Advertising ID declaration: **No** (no ad SDK; re-check after Analytics).
- [ ] Content rating: IARC questionnaire (STORE-LISTING §5).
- [ ] Target audience: 13+ only.
- [ ] News app: No. Government app: No. Financial features: None. Health: No.
- [ ] Store listing per `play/STORE-LISTING.md`, no real car brands.

## 4. Closed testing requirement (new personal developer account)

Verified at <https://support.google.com/googleplay/android-developer/answer/14151465> (fetched Dec 30, 2026):
- Personal accounts created **after Nov 13, 2023** must run a **closed test with ≥12 testers opted in continuously for ≥14 days** before **Production** (and pre-registration / open testing) unlock.
- A tester who opts out and back in restarts their 14-day clock.
- Then Dashboard → **Apply for production**: three sections (closed test, about your game, production readiness). Review usually ≤7 days. Rejection reasons include <12 testers or low engagement.
- Same page lists "Device verification requirements for new developer accounts" — complete if prompted.

Plan:
- [ ] Week 0: Internal testing track (up to 100 testers, instant) — smoke test signing, sign-in, Firestore rules on Play-installed build.
- [ ] Recruit **15–20** closed testers (buffer over 12). Use a Google Group as the tester list (easier opt-in management). Tell them: *stay opted in 14 days, don't uninstall-and-leave*.
- [ ] Days 1–14: ship ≥2 closed-track updates driven by feedback (playtest findings from `PLAYTEST-PROTOCOL.md`) — the production application asks what changed.
- [ ] Track opt-in count daily in Console; keep a feedback log (Console → Testing feedback + your own form).
- [ ] Day 15+: apply for production with a written summary.

## 5. Pre-launch report

- [ ] Enabled automatically for closed/open tracks (Console → *Test and release → Pre-launch report*; <https://support.google.com/googleplay/android-developer/answer/9842757>).
- [ ] Provide a **test Google account** for robo crawler? The crawler can't complete Google Sign-In reliably — make sure Quick Race path is reachable from the title screen so it exercises gameplay.
- [ ] Review: crashes/ANRs, WebView/WebGL failures on low-end GPUs, accessibility warnings (touch target sizes, contrast on HUD), security warnings (WebView `addJavascriptInterface` is flagged on API < 17 only — minSdk 24 OK).
- [ ] Fix every crash before production.

## 6. Production rollout & rollback

Staged rollout docs: <https://support.google.com/googleplay/android-developer/answer/6346149>.

- [ ] 1.0 launch: production at **10% → 25% → 50% → 100%**, ≥48 h per step.
- [ ] Gate each step on: crash-free users ≥ 99.5% (Android vitals; Crashlytics once added), ANR rate < 0.47% and user-perceived crash rate < 1.09% (Android vitals bad-behavior thresholds), no Firestore permission-denied spike (`FirestoreErrorHandler` logs), sign-in success rate.
- [ ] **Halt** rollout from Console if a gate fails (users already updated keep that version).
- [ ] **Rollback** = there is no downgrade on Play: fix forward by uploading a new AAB with a **higher versionCode** built from the last good commit (tag every release: `v1.0.0`, keep the signed AAB artifacts). Keep Firestore rules backwards-compatible for one version (old clients still write the same fields).
- [ ] Server-side kill switches (recommended before launch): Remote Config or a Firestore `config/flags` doc to disable online lobbies if multiplayer misbehaves, leaving Quick Race playable.
- [ ] Firestore: deploy `firestore.rules` from repo, run `firestore.test.js` emulator tests in CI before each release; set budget alerts on the Firebase project (25-car lobbies write player state several times/sec → cost).

## 7. Final pre-submit sweep

- [ ] Fresh install from Play internal track on a physical device: title → Quick Race → finish; Sign in → create lobby → join from 2nd device → finish → stats updated → Settings → Delete Account → re-sign-in creates a new empty profile.
- [ ] Privacy policy + delete-account URLs open without login on mobile.
- [ ] Listing screenshots match the build.
- [ ] Release notes (≤500 chars per language).
