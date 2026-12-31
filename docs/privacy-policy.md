# Deadline Drive — Privacy Policy

> **DRAFT — fill every `[[PLACEHOLDER]]` before publishing.** Hosted copy: `docs/privacy/index.html`.
> This text was written against the code on `main` @ `5289b75` (Dec 30, 2026). If the code changes
> (e.g. Analytics/Crashlytics ship, leaderboards go live), update this file, the HTML copy, and
> `play/DATA-SAFETY.md` together.

**Last updated:** [[EFFECTIVE_DATE — e.g. 2027-01-15]]\
**Developer:** [[DEVELOPER_NAME — must match the developer name on the Google Play listing]]\
**Contact:** [[CONTACT_EMAIL — e.g. deadlinedrive.support@…]]

Deadline Drive ("the game", "we", "us") is a vehicle scavenging and extraction racing game for Android. This policy explains what information the game handles, why, where it is stored, how long we keep it, and how you can delete it.

## 1. Summary

| | |
|---|---|
| Account required? | **No.** *Quick Race* (solo vs. AI) works without signing in. Online lobbies, cloud profile and match stats require **Sign in with Google**. |
| Do we sell your data? | **No.** |
| Ads / advertising ID? | **No ads, no advertising ID.** |
| Location / contacts / camera / microphone / files? | **Not accessed.** The app requests only Internet, network-state and vibration permissions. |
| Where is data stored? | Google Firebase (Authentication + Cloud Firestore), operated by Google LLC as our service provider, and locally on your device. |
| How to delete | In the app: **Settings → Account & Data Deletion → Delete Account**. Or on the web: see [Section 8](#delete-your-account). |

## 2. Information we collect

### 2.1 When you sign in with Google (optional)
Sign-in uses Android Credential Manager and Firebase Authentication. Google shares with us:

- **Google account email address** and **display name** (and a profile photo URL, which the game does not use or display).
- A **Firebase user ID (UID)** — a random identifier that represents your account in our database.

Firebase Authentication also processes your **IP address** and device user-agent strings to secure sign-in and prevent abuse (see Google's Firebase privacy information).

We never see or store your Google password.

### 2.2 Your driver profile (cloud save, signed-in players only)
Stored in Cloud Firestore at `users/{your UID}`:

- **Callsign** — your in-game name, 2–24 characters. **By default it is a generated handle such as "Dust-0412"; your Google display name is never used as your callsign.** You can change it in the lobby. (Profiles from early test builds that still used the display name are switched to a generated handle at your next sign-in.)
- Preferred vehicle, cosmetic choices (livery, rims, decal), tuning preset, unlocked vehicles, scrap credits.
- **Match statistics**: matches played, wins, best placement, parts installed.
- Created/updated timestamps.

### 2.3 Online match (lobby) data
When you create or join an online lobby, Firestore stores:

- Lobby: lobby name you type, host UID and host callsign, player list (UIDs), match status, storm phase, winner UID/callsign, timestamps.
- Your in-match state, updated several times per second while racing: callsign, vehicle type, **in-game** position/heading/speed (game-world coordinates — not your real-world location), vehicle health, upgrade level, checkpoints, placement.

**Other players can see** your callsign, vehicle and in-game state while you share a lobby, and any signed-in player can see the host callsign and lobby name of lobbies that are open for joining.

### 2.4 Stored only on your device
Settings (controls, graphics, audio), garage progress for guest play, best times, daily-challenge status, onboarding flags and local "ghost" replay lines are stored on your device (Android DataStore and the game's WebView local storage). They are not sent to us. Android may include app settings in your own Google device backup if you have device backup enabled.

### 2.5 Analytics and crash reporting — planned
The current version **does not** include analytics or crash-reporting SDKs. We plan to add **Google Analytics for Firebase** (gameplay events such as race started/finished, garage actions, session length, device model/OS) and **Firebase Crashlytics** (crash stack traces, device state at crash, an installation ID). When we do, we will update this policy before that version ships, and these will be used only to fix bugs and improve game balance — not for advertising.
[[EDIT THIS PARAGRAPH WHEN ANALYTICS/CRASHLYTICS SHIP — list the exact events and any opt-out toggle.]]

### 2.6 Leaderboards — planned
Match statistics are currently visible only to you. If we add public leaderboards, your **callsign and stats** (never your email) will be shown to other players, and we will update this policy first.

## 3. How we use information

- Provide sign-in, cloud save and online multiplayer.
- Show your callsign to players in the same lobby.
- Keep stats and progression in sync across devices.
- Security and abuse prevention (Firebase Authentication).
- (When enabled) fix crashes and tune game balance.

We do **not** use your data for advertising, profiling, or selling, and we do not share it with third parties except our service provider (Google Firebase) acting on our instructions, or when required by law.

## 4. Service providers

| Provider | Purpose | Data |
|---|---|---|
| Google Firebase Authentication | Sign-in | Email, display name, UID, IP address, user agent |
| Google Cloud Firestore | Cloud save, lobbies, match stats | Profile, lobby and match data described above |
| Google Credential Manager / Google Identity Services | Sign in with Google on device | Google account selection |
| *(planned)* Google Analytics for Firebase, Firebase Crashlytics | Analytics, crash reports | See 2.5 |

Google's processing is described at <https://firebase.google.com/support/privacy>.

## 5. Security

All traffic between the app and Firebase is encrypted in transit (TLS). Firestore security rules restrict each player's profile to that player; lobby data is readable only by signed-in players who are members of the lobby (or, for open lobbies, the lobby name/host callsign). The game's 3D engine runs from files bundled in the app and loads no remote web content.

## 6. Data retention

- **Profile and stats**: kept until you delete your account.
- **Lobby and match records**: [[CHOOSE AND CONFIGURE — recommended: automatically deleted 30 days after the match's last update via a Firestore TTL policy on `lobbies.updatedAt` and `players.updatedAt`.]]
- **Authentication records**: deleted when you delete your account.
- **Sign-in security logs (Firebase/Google)**: retained by Google per its own retention schedule.
- **Crash/analytics data (when enabled)**: [[e.g. Crashlytics 90 days; Analytics retention set to 2 months]].
- **On-device data**: removed when you uninstall the app or clear its storage.

## 7. Children

Deadline Drive is **not directed at children under 13** (or the minimum age of digital consent in your country), and we do not knowingly collect personal information from them. The Google Play target audience is set to 13+ [[confirm in Play Console]]. If you believe a child under 13 has created an account, contact [[CONTACT_EMAIL]] and we will delete it.

## 8. Delete your account and data <a id="delete-your-account"></a>

**In the app:** open **Settings → Account & Data Deletion → Delete Account** and confirm. This deletes your Firebase sign-in account and your cloud profile (`users/{UID}`). If the app asks you to sign in again first, sign out, sign back in, and retry (Google requires a recent sign-in for account deletion).

**Without the app (web request):** email **[[CONTACT_EMAIL]]** from the Google address you used in the game, subject **"Deadline Drive – delete my account"**. We will confirm and complete the deletion within **[[30]] days**.

**What gets deleted:** your sign-in account, email, display name, UID record, callsign, profile, progression and match statistics, and your entries in lobby records (the app leaves every lobby you are in and deletes your player entries before removing your account; your saved local data and the game's web storage on this device are cleared too). [[A finished match may still list you as winner until server-side cleanup removes it — see play/DATA-SAFETY.md §Gap 1.]]
**What may be kept:** nothing, except data Google retains for security under its own policies, and data we must keep to comply with law.
**On-device data:** uninstall the app or use Android **Settings → Apps → Deadline Drive → Storage → Clear storage**.

## 9. Your rights

Depending on where you live (e.g. EEA/UK GDPR, California CCPA/CPRA), you may have rights to access, correct, export or delete your data, and to object to processing. Contact [[CONTACT_EMAIL]]; we respond within 30 days. Our legal bases (GDPR): performance of a contract (providing the game features you request) and legitimate interests (security, bug fixing).

## 10. Changes

We will post changes here and update the "Last updated" date. Material changes will be announced in the app.

## 11. Contact

[[DEVELOPER_NAME]] — [[CONTACT_EMAIL]] [[optional: postal address / country]]
