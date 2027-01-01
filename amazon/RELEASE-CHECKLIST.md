# Amazon Appstore Release Checklist — Deadline Drive

This project uses a **single Android codebase** (no product flavors, same output paths) that supports both **Amazon Appstore (Fire OS / no Google Play Services)** and **Google Play Store**.

## 1. Build Commands

- **Amazon Appstore Release APK (upload to Amazon Developer Console):**
  ```bash
  ./gradlew assembleRelease -PstoreTarget=amazon
  ```
  Output: `app/build/outputs/apk/release/app-release.apk`
  (Amazon Appstore takes an **APK**, not an `.aab`.)

- **Amazon Appstore Debug APK (fast local / Fire tablet QA):**
  ```bash
  ./gradlew assembleDebug -PstoreTarget=amazon
  ```
  Output: `app/build/outputs/apk/debug/app-debug.apk`

- **Google Play Release APK / AAB:**
  ```bash
  ./gradlew bundleRelease -PstoreTarget=google
  ```
  (Default `-PstoreTarget=auto` also detects Amazon Appstore installer `com.amazon.venezuela`, Amazon Fire devices without GMS, and Google Play automatically at runtime.)

## 2. How Amazon vs Google Mode Works

| Feature | Amazon Appstore (`-PstoreTarget=amazon` or Fire OS) | Google Play (`-PstoreTarget=google` or GMS device) |
| --- | --- | --- |
| Entry Screen | Goes straight to **Title Screen** (no Google login wall) | Google Sign-In screen (plus Quick Race & Offline Garage) |
| Racing (up to 25 drivers) | Full solo vs 24 AI drivers | Full solo vs AI + online cloud lobbies |
| Daily Time Trials | Full support + local scrap rewards | Full support + local & cloud sync |
| 3D Garage Showroom | Full support (8 rigs, liveries, rims, decals, tuning) | Full support + cloud sync |
| Progress Storage | Local `DataStore` (`rustbelt_settings`) | Local `DataStore` + Firestore cloud sync |
| Settings & Diagnostics | Full controls, video, audio, HUD, **Reset Local Data** | Full controls + **Delete Account** |
| Google Play Services | Not required; Sign-In / Credential Manager skipped | Used for Google Sign-In & Firestore lobbies |
| Cloud Lobbies Button | Hidden (zero dead-end buttons) | Shown when signed in |

Diagnostics copied from **Settings → Video → Copy Diagnostics** include:
`store=<AMAZON|GOOGLE_PLAY|OTHER> build_target=<auto|amazon|google> has_gms=<true|false> installer=<pkg>`

## 3. Signing & Package ID Notes

1. **Signing**: Export `KEYSTORE_PATH`, `STORE_PASSWORD`, and `KEY_PASSWORD` before running `assembleRelease -PstoreTarget=amazon` (key alias `upload`). Back up your keystore — never commit `*.jks` files.
2. **Package ID**: Verify `applicationId` in `app/build.gradle.kts` (`com.aistudio.rustbeltrun.kmvxqp`) before your **first** upload to Amazon Appstore or Google Play — changing it later creates a separate app listing.
3. **CI Artifacts**: GitHub Actions (`.github/workflows/android-ci.yml`) now builds and uploads both Google Play (`app-release-signed`) and Amazon (`app-amazon-release-signed`) artifacts.

## 4. Amazon Developer Console Submission Checklist

- [ ] Upload `app/build/outputs/apk/release/app-release.apk` built with `-PstoreTarget=amazon`.
- [ ] App title: **Deadline Drive** (under 30 chars, no buzzwords).
- [ ] Permissions check: Only `INTERNET`, `ACCESS_NETWORK_STATE`, and `VIBRATE` are declared — no prohibited or GMS-only permissions.
- [ ] Privacy Policy URL live (draft available at `docs/privacy/index.html`; offline summary is built into **Settings → HUD → Privacy Policy**).
- [ ] Paste listing copy & feature bullets from `amazon/STORE-LISTING.md` (zero third-party vehicle trademarks).
- [ ] Content Rating completed (racing/arcade action, no real-money gambling, no ads — answers ready in `amazon/STORE-LISTING.md`).
- [ ] Device Targeting: Select compatible **Fire Tablets / Android phones & tablets** with touchscreen and WebGL2-capable WebView.
- [ ] QA smoke test on a **Fire tablet or non-GMS Android device**:
  - Launch straight to Title Screen poster (no Google Sign-In prompt).
  - Open **Garage**, inspect vehicles, change livery/rims/preferred rig, save, relaunch to verify persistence.
  - Play **Quick Race** (25-driver AI race) and verify finish reward adds Scrap credits.
  - Play **Daily Trial** and verify track/modifier launches cleanly.
  - Open **Settings → Video → Copy Diagnostics** and confirm `store=AMAZON`.
  - Confirm **Settings → HUD → Privacy Policy** opens cleanly offline and **Reset Local Data** shows confirmation dialog cleanly.
- [ ] Submit store listing screenshots & icons (`114×114` + `512×512` PNG) matching the build.
