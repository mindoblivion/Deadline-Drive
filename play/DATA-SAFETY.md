# Play Console — Data Safety form answers

Grounded in `main` @ `5289b75`. Play Console path: **App content → Data safety**.
Policy refs: Data safety field guide <https://support.google.com/googleplay/android-developer/answer/10787469>,
Firebase SDK disclosures <https://firebase.google.com/docs/android/play-data-disclosure>,
Account deletion requirement <https://support.google.com/googleplay/android-developer/answer/13327111>.

> Re-check this file whenever a dependency is added to `app/build.gradle.kts` (esp. Analytics/Crashlytics) — Play counts SDK collection as yours.

## 0. Evidence: what the code actually does

| Data | Where in code | Leaves device? | Notes |
|---|---|---|---|
| Google email, display name, photo URL, Firebase UID | `auth/GoogleAuthHelper.kt` (`signInWithCredential` lines 71, 112) | **Yes** → Firebase Auth | Sign-in is optional: `AuthScreen.kt:267-274` "QUICK RACE (25 DRIVERS • AI)" plays without an account (`MainActivity.kt:145-170`). |
| IP address, user agent | Firebase Auth SDK (automatic) | Yes | Per Firebase disclosure page: used for security/abuse prevention. |
| Callsign (defaults to a **generated handle** `Word-0000`, `data/Callsigns.kt`; never the Google name) | `MainActivity.kt` `Callsigns.forSeed(uid)`→`LobbyViewModel` `ensureUserProfile(defaultCallsign, legacyDisplayName)` (migrates old display-name callsigns) | Yes → Firestore `users/{uid}` | Also written to `lobbies/{id}.hostCallsign`, `winnerCallsign`, `players/{uid}.callsign` — **visible to other players**. |
| Profile/progression: chassis, cosmetics, scrapCredits, unlocked vehicles | `RustbeltRepository.kt:114-164` | Yes | |
| Match stats: matchesPlayed, wins, bestPlacement, partsInstalled | `RustbeltRepository.kt:166-200` | Yes | Not shown to others today (no leaderboard code exists — grep "leaderboard" = 0 hits). |
| Lobby + live in-match state (game-world x/y/z, yaw, speed, health, placement, checkpoints) | `RustbeltRepository.kt:287-557` | Yes | Game coordinates, **not** device location. |
| Settings, guest progress, best times, ghost lines, onboarding flag | `data/GameSettings.kt` (DataStore), `game.js:171,875,2086-2105` (localStorage) | **No** | Device-only. `allowBackup=true` → user's own Android backup (not "collection"). |
| Diagnostics from WebView | `GameWebViewScreen.kt:115` `reportDiagnostics` → `Log.w` only | **No** | Logcat only. |
| Location, contacts, photos, files, mic, camera, ad ID | Manifest: INTERNET, ACCESS_NETWORK_STATE, VIBRATE only | — | Tilt steering uses DeviceOrientation in WebView (`game.js:1136-1158`), never transmitted. |
| Analytics / Crashlytics | **Not present** in `build.gradle.kts` | — | Planned → see §4. |
| Gemini / AI | `metadata.json` lists `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API`, but `firebase-ai` is commented out and `GEMINI_API_KEY` is commented in `.env.example` | — | No AI data flow today. |

WebView loads only bundled assets via `WebViewAssetLoader` (`GameWebViewScreen.kt:187`, `MIXED_CONTENT_NEVER_ALLOW` line 205) → no open-web browsing to declare.

## 1. Data collection and security (overview page)

| Question | Answer | Why |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** | Firebase Auth + Firestore transmit user data. |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | Firebase Auth/Firestore SDKs use TLS only; no plain-HTTP endpoints; WebView mixed content blocked. |
| Which account creation methods does your app support? | **OAuth → "Sign in with Google"** (no username/password, no other) | `GoogleAuthHelper.kt` |
| Do you provide a way for users to request that their data is deleted? | **Yes** | In-app: Settings → Account & Data Deletion (`SettingsScreen.kt:519-541` → `GoogleAuthHelper.kt:148-185`). |
| Delete account URL (required because app creates accounts) | `https://mindoblivion.github.io/Deadline-Drive/delete-account/` *(after enabling GitHub Pages on `/docs`)* — or host in a separate `deadline-drive-privacy` Pages repo like `scrapyard-privacy` | Page draft: `docs/delete-account/index.html`. **Must be live before submission.** |
| Data deletion (non-account data without deleting account) | **No** (optional question) | No partial-delete path exists. |

## 2. Data types — declare these (current build)

Legend: Collected ✓ / Shared ✗ (Firebase = service provider → not "sharing"; display to lobby-mates = user-initiated → not "sharing").
Ephemeral: **No** for all (stored in Firestore/Auth).

| Category → Type | Collected | Shared | Required or optional | Purposes |
|---|---|---|---|---|
| **Personal info → Name** (Google display name is received by Firebase Auth at sign-in; it is no longer used as the callsign) | ✓ | ✗ | **Optional** (only if user signs in; Quick Race works without) | App functionality, Account management |
| **Personal info → Email address** | ✓ | ✗ | Optional | Account management |
| **Personal info → User IDs** (Firebase UID) | ✓ | ✗ | Optional | App functionality, Account management, Fraud prevention/security |
| **App activity → Other actions** (gameplay: matches, wins, placement, parts installed, in-match state, lobbies) | ✓ | ✗ | Optional | App functionality |
| **App activity → Other user-generated content** (lobby name, custom callsign text) | ✓ | ✗ | Optional | App functionality |
| **Device or other IDs** | ✗ today | — | — | Firebase Auth/Firestore don't collect device IDs. (Becomes ✓ with Crashlytics/Analytics → see §4) |
| **Location → Approximate** | ✗ | — | — | Firebase Auth uses IP for security only, no location derived. Re-check if GA4 is added. |
| App info & performance → Crash logs / Diagnostics | ✗ today | — | — | Logcat only. **Flip to ✓ when Crashlytics ships.** |

*Optional vs required:* "Optional" is defensible because every type is tied to the optional sign-in. If a reviewer pushes back, switching to "Required" is the conservative fallback (no downside except listing optics).

## 3. Data-type detail screens (copy/paste)

For each type above, Play asks:
1. *Is this data collected, shared, or both?* → **Collected**
2. *Is this data processed ephemerally?* → **No**
3. *Is this data required for your app, or can users choose whether it's collected?* → **Users can choose** (sign-in optional)
4. *Why is this user data collected?* → per table above. Never tick Analytics, Advertising/marketing, Personalization, or Developer communications for the current build.

## 4. When analytics & crash reporting ship (planned) — add these

| Type | Collected | Purpose |
|---|---|---|
| App info & performance → **Crash logs** | ✓ | Analytics (app stability) |
| App info & performance → **Diagnostics** (FPS, load time) | ✓ | Analytics |
| App activity → **App interactions** (screens/events) | ✓ | Analytics |
| **Device or other IDs** (Firebase installation ID / Crashlytics installation UUID; GA app-instance ID) | ✓ | Analytics |
| Location → Approximate | Check GA4 settings: if granular location/device data collection is on, GA derives coarse geo from IP → declare ✓ or disable it | Analytics |

Also: update privacy policy §2.5, add an opt-out toggle (recommended), and if the Advertising ID is ever pulled in transitively by GA, add `<uses-permission android:name="com.google.android.gms.permission.AD_ID" tools:node="remove"/>` and answer the Advertising ID declaration "No".

## 5. Gaps that must be closed before submission

### Gap 1 — In-app deletion exists but is **incomplete** (blocker for an honest "Yes, we delete")

> **Status (feat/identity-compliance):** items 2–4 fixed in app and most of item 1: deletion now leaves every lobby the player is in (deletes `players/{uid}`, hands off host or deletes the lobby), deletes `users/{uid}`, aborts if that fails, checks for a recent sign-in *before* deleting anything, then clears DataStore and WebView storage. Still open: `winnerId`/`winnerCallsign` in *finished* lobbies (immutable under the rules) → needs the server-side cleanup / TTL below.

`deleteCurrentAccount` (`GoogleAuthHelper.kt:148-185`) deletes `users/{uid}` and the Auth user, but:
1. **Lobby data is left behind**: `lobbies/*/players/{uid}` docs (callsign + UID) and `lobbies/{id}.hostId/hostCallsign/memberUids/winnerId/winnerCallsign` remain. Firestore rules forbid client deletes of non-waiting lobbies (`firestore.rules` lobby `allow delete` requires `status == 'waiting'`).
2. Profile delete failure is **swallowed** (`runCatching { … }.onFailure { Log.w }`, line 162-167) and Auth deletion proceeds → orphaned profile the user can no longer reach.
3. `FirebaseAuthRecentLoginRequiredException` is surfaced as a raw message; no re-auth flow.
4. Local DataStore / WebView localStorage are not cleared.

**Build:**
- A **Cloud Function** (`functions.auth.user().onDelete` / v2 `beforeUserDeleted` or Identity Platform blocking-less `onUserDeleted`) — or the official **"Delete User Data" Firebase Extension** (`firebase/delete-user-data`) — that deletes `users/{uid}`, every `lobbies/*/players/{uid}` (collection-group query on `userId`), and scrubs/anonymises `hostCallsign`/`winnerCallsign`/`memberUids` in lobbies (or deletes lobbies hosted by the uid).
- In app: if profile delete fails → abort (don't delete Auth); on `RecentLoginRequired` → re-run `onGoogleSignInClicked` then `user.reauthenticate(credential)` and retry; after success clear DataStore (`rustbelt_settings`) and `WebStorage.getInstance().deleteAllData()`.
- Add a **Firestore TTL policy** on `lobbies.updatedAt` and `players.updatedAt` (e.g. 30 days) so match data has a real retention period (privacy policy §6 placeholder).

### Gap 2 — **Web deletion URL** does not exist yet
Required in addition to the in-app path. Publish `docs/delete-account/` (draft in this PR) and put the URL in the form. The page must name the app/developer as on the Play listing and allow requesting deletion without reinstalling the app (email form is acceptable).

### Gap 3 — **No privacy policy link inside the app**

> **Status:** Settings now has a Privacy row opening `LegalLinks.PRIVACY_POLICY_URL` (GitHub Pages, `docs/privacy/`). Enable Pages (main, /docs) before release; AuthScreen link still to do.

Play's User Data policy requires the privacy policy both in the Console field **and within the app**. grep for "privacy" in `app/src/main` = 0 hits. **Build:** a "Privacy Policy" row in `SettingsScreen.kt` (next to Account & Data Deletion) and a link on `AuthScreen.kt` near the Sign-in button, opening the hosted URL via `CustomTabsIntent`/`ACTION_VIEW`.

### Gap 4 — Real name exposed to other players by default (privacy + UGC)

> **Status:** fixed — callsign defaults to a generated handle (`data/Callsigns.kt`); existing profiles whose callsign equals the Google display name are migrated at sign-in. Profanity filter / Report player still open.

Callsign defaults to the Google display name (`MainActivity.kt:182`) and is visible in open lobby lists to any signed-in user. **Build:** on first sign-in, prompt "Choose a callsign" pre-filled with a random handle (e.g. `Driver-4821`) rather than the real name; add a simple profanity filter on callsign/lobby name (both are user-generated text shown to others — Play UGC policy expects a way to report objectionable content; add "Report player" in lobby or restrict to preset lobby names).

### Gap 5 — Minor
- `metadata.json` advertises a server-side Gemini capability that isn't used; remove to avoid confusing future disclosures.
- `backup_rules.xml` / `data_extraction_rules.xml` are the scaffold samples; explicitly exclude nothing sensitive is stored there today, but define rules before adding tokens/IDs.
