# First-time player playtest protocol (5–10 players)

Purpose: find where brand-new players stall in **Starter Garage #01**, whether the race feels fair, and which constants to tune — before (and during) the 14-day Play closed test.
Code refs are `file:line` on `main` @ `5289b75` (paths relative to `app/src/main/assets/game/src/` unless noted). Line numbers drift — search the quoted identifier if they move.

## 1. Setup

| Item | Detail |
|---|---|
| Players | 5–10, never seen the game. Mix: 3+ who play mobile racers weekly, 2+ casual (no racing games), at least 1 left-handed. Age 13+. |
| Device | Mid-range Android (e.g. Galaxy A-series) **and** one flagship; landscape. Charge >80%, DND on, brightness 80%, volume 60%. |
| Build | Internal-track build (same signing as Play). Clear app storage before every session (`Settings → Apps → Deadline Drive → Clear storage`) so onboarding (`localStorage rustbelt_onboarding_done`, `game.js:171`) and DataStore reset. |
| Mode | Session A: **Quick Race** (no sign-in; `AuthScreen.kt:274`). Session B (if time): signed-in online lobby with the facilitator as 2nd human. |
| Capture | Screen record (Android built-in recorder with touches shown: *Developer options → Show taps*), plus a phone on a tripod filming hands + face (consent). Settings: `showFpsCounter` on for session B only. |
| Consent | Written consent for recording; data kept ≤90 days, then deleted. Minors: guardian consent. |
| Roles | Facilitator (reads script, stays silent), note-taker (fills the log sheet live with timestamps). |

## 2. Silent observation script (read verbatim)

> "Thanks for helping. We're testing the game, not you — there are no wrong moves. Please think out loud: say what you're looking at, what you expect, and anything confusing or fun. I'm going to stay quiet and won't help, because I need to see what happens when you're on your own. If you're totally stuck for two minutes I'll give you a hint. You can stop at any time. Ready? Open Deadline Drive and play however you'd like."

Rules for the facilitator:
- No pointing, no "try the…", no reacting to mistakes. Neutral prompts only: *"What are you thinking right now?"*, *"What do you expect that to do?"*
- **Stuck rule:** 120 s with no progress on the current objective → hint level 1 ("What does the message at the top say?"), +60 s → level 2 (name the UI element). Log every hint with timestamp.
- Never explain mechanics before the questionnaire.

## 3. Tasks (unprompted unless noted)

| # | Task | Success criterion | Observe |
|---|---|---|---|
| T1 | Reach the game from launch | In Starter Garage #01 on foot | Did they choose Quick Race or try to sign in first? |
| T2 | Get the starter truck running | All 4 starter parts installed: battery U-02, engine U-03, wheels U-01, fuel tank U-05 (`game.js:894-903` checklist pill "STEP 1/3") | Do they read the onboarding pill? Order of installs? Mis-taps on wrong sockets? |
| T3 | **Discover hood/tailgate sockets** | Taps the hood or tailgate/trunk to open/close it (tap-to-toggle pivots, `game.js:1448-1452`; starter rig spawns with Hood + Trunk open, `game.js:318-319`) | Do they notice sockets under the hood / in the bed without prompting? Any attempt to tap closed panels on other rigs? |
| T4 | Drive out of the garage | Enters truck (`_enterVehicle`, `game.js:1775`; `mode = "driving"` `game.js:1803`) and survives the 3.2 s launch countdown (`game.js:1813-1820`) | Steering method chosen (buttons/slider/tilt toggle `game.js:1130-1200`) |
| T5 | Finish one Quick Race | Extracted at the helipad or wrecked/storm-killed | Placement, cause of end |
| T6 *(prompted)* | "Try one more race with a different setup in the garage/settings." | Starts race 2 | Do they find tuning presets / steering assist settings? |
| T7 *(prompted, session B)* | "Sign in and join the lobby I made." | In lobby with facilitator | Sign-in friction, callsign reaction (it shows their Google name by default) |

## 4. Metrics (note-taker logs with video timestamps)

| Metric | Definition | Target (initial guess, revise after 5 players) |
|---|---|---|
| **TTFD — time to first drive** | App launch (title visible) → `mode = "driving"` in starter truck | Median **≤ 150 s**; nobody > 300 s |
| Time in garage per part | First touch → installed, for each of U-02/U-03/U-01/U-05 | No single part > 60 s median |
| Wrong-socket attempts | Taps/drags onto an incompatible socket | ≤ 2 per player |
| **Hood/tailgate discovery** | Unprompted interaction with a hood/tailgate pivot during T2–T3 (Y/N + time) | ≥ 70% Y |
| Hints given | Count + which task | ≤ 1 per player |
| Race start gap | Seconds behind the AI vanguard when player leaves garage (vanguard prep 12–23 s, `storm.js:172-177`) | Player sees ≥ 3 AI cars ahead on first highway stretch |
| **Overtakes** | Count of passes made by the player (video review) | ≥ 5 per race |
| **Frustrating wrecks** | Wrecks/heavy hits the player vocalises as unfair ("what?!", "that's cheap") or that end the race within 10 s of a collision | ≤ 1 per race |
| Storm deaths | Race ended by storm damage | ≤ 30% of races |
| Pit-stop use | `pitStopsUsed` shown on end card (`game.js:3599`) | ≥ 1 in ≥ 50% of races |
| Placement | End-card placement | Spread: first-timers mostly 6–15th; nobody 1st on race 1 *and* nobody last every time |
| Steering mode switches | Number of SLIDER/TILT toggles | Note only |
| Crashes / freezes / FPS dips | Count, with timestamp | 0 crashes |

## 5. Post-session questionnaire (5–8 min)

Scale items: 1 = strongly disagree … 5 = strongly agree.

1. I understood what to do in the garage. (1–5)
2. Installing parts felt satisfying. (1–5)
3. I knew when my truck was ready to drive. (1–5)
4. Steering felt under my control. (1–5)
5. The AI drivers felt fair. (1–5)
6. Wrecks were my own fault, not the game's. (1–5)
7. The storm created tension without feeling cheap. (1–5)
8. Pit stops were worth the time they cost. (1–5)
9. I want to play another race right now. (1–5)
10. How likely are you to recommend Deadline Drive to a friend? (0–10, NPS)
11. Open: What was the most confusing moment?
12. Open: What was the most fun moment?
13. Open: Was there a moment you almost quit? What happened?
14. Open: Describe the game in one sentence to a friend.
15. (If session B) How did you feel about your Google name being shown as your callsign? (privacy signal for `MainActivity.kt:182`)
16. What games do you play most on your phone?

## 6. Tuning sheet — findings → constants

| Finding (symptom) | Constant(s) | Location | Current value | Direction to tune |
|---|---|---|---|---|
| Player leaves garage to an **empty highway** (AI already gone) or into a **traffic jam** | AI **3-wave launch timers** `prepTimer`: vanguard `i<6`, mid-pack `i<16`, scavengers rest | `storm.js:172-177` | Vanguard `12 + (i%3)*3 + rand*5` s (12–23); mid `18 + (i%4)*4 + rand*7` s (18–37); scavengers `24 + (i%4)*4 + rand*8` s (24–44) | If median TTFD ≫ 45 s, scale all three by TTFD-aware offset (e.g. start timers when player installs part 3/4) or add +TTFD/2 |
| AI too fast / too slow overall | Wave `paceFactor` | `storm.js:178-183` | Vanguard 0.78–0.94, mid 0.74–0.90, scavengers 0.71–0.87 | ±0.03 steps |
| Too few overtakes / runaway leaders | **Rubber-banding** thresholds & multipliers | `storm.js:387-391` | AI ahead by >420 m → ×0.80; AI behind by >520 m → ×1.12 | Lower 420→300 or 0.80→0.75 for more catch-up; raise 1.12 if back-markers vanish |
| AI cornering feels robotic / slow | AI target speed: straight ×0.84, turn-brake ×0.56 when heading error > 0.65 rad | `storm.js:393-395` | 0.84 / 0.56 / 0.65 | Raise 0.56→0.62 for pushier AI |
| AI detours make pack thin | Pit/loot detour strategy (every `i%3==1` bot), detour 15–26 s | `storm.js:167-169`, `205-207` | ~1/3 of bots | Reduce share or detour time |
| **Storm deaths** too common / storm toothless | **Storm DPS** per phase + phase durations/radii `STORM_PHASES` | `raceMath.js:5-11` | PREPARE 75 s/0 DPS; S1 68 s/4.0; S2 62 s/7.5; S3 56 s/12.0; FINAL 50 s/17.5 | Change DPS ±20% or PREPARE duration ±15 s first; keep `raceMath.test.mjs` passing |
| Player storm damage | applied at full DPS × dt | `game.js:2349` | 1.0× | Add a multiplier (e.g. 0.8×) for first-race players |
| AI ignore storm | AI storm damage factor | `storm.js:369` | DPS × **0.45** | Raise toward 0.7 if AI survive implausibly |
| **Pit stops** ignored / too strong | Pit service: entry speed, refuel & repair rates | `game.js:2386`, `2394-2395` | speed < 6.5; fuel +28/s; HP +15/s | Raise repair to 20/s if unused; lower if pit = invincibility |
| Pit-stop **reward** (scrap economy) feels flat | Match scrap: base 60 + place bonus (1st 200 / 2nd 130 / 3rd 90 / else 40) + 20 per part + 35 per takedown | `app/src/main/java/com/mindoblivion/deadlinedrive/MainActivity.kt:96-102` | as listed | No pit-specific reward exists, and `pitStopsUsed` is **not** in the match-end JSON (`game.js:3606-3615`: victory, placement, reason, elapsedSeconds, topSpeedMph, checkpoints, partsInstalled, takedowns). To reward pits: add `pitStopsUsed` to that payload and a term to `earned` |
| **Frustrating wrecks** from AI contact | Ram damage to self (AI collision) / to bot | `game.js:2496-2497` | self `impactMag × max(0.22, 0.65 − ramBonus×0.45)`; bot `impactMag × (1.25+ramBonus) × mass/1850`; threshold `impactMag > 5.5` (`game.js:2495`) | Raise threshold 5.5→7 or lower 0.65→0.5 for first-timers |
| Wrecks from remote players | Ram damage to self (human contact) | `game.js:2553-2554` | `max(0.2, 0.58 − ramBonus×0.4)` | same |
| Wrecks from walls/buildings | `game.js:3187-3188` | `impactSpd × max(0.2, 0.55 − ramBonus×0.35)` | Lower 0.55 if most wrecks are scenery |
| **Steering** twitchy at speed / can't turn | Steering assist curve: `maxSteerAngle = lerp(0.54, 0.26, speedRatio × (0.55 + assist×0.35))`, speedRatio = abs(speed)/36 | `game.js:3130-3131` | 0.54 rad low-speed → 0.26 rad high-speed | Lower 0.26→0.22 if twitchy; raise if understeer complaints |
| Slides / spin-outs | Countersteer assist: Assisted `slip × (0.65 + assist×0.3)` clamp ±0.35; Normal `slip × (0.38 + assist×0.22)` clamp ±0.25 | `game.js:3134-3142` | as listed | +0.05 steps |
| Steering lag | `steerRate` = 13.5 (simulation) / `9.5 + assist×4.5` | `game.js:3145` | 9.5–14 | ±1.5 |
| Default assist level | `steeringAssist` default | `game.js:25` & `app/src/main/java/com/mindoblivion/deadlinedrive/data/GameSettings.kt:24` | 0.45 (mode "normal") | Consider default `"assisted"` + 0.6 for first race |
| Tilt steering too sensitive | Tilt deadzone & full-lock angle | `game.js:1149-1154` | 2.5° deadzone, full lock at 24.5° | Widen to 3.5° / 28° |
| Race too empty/too crowded | Grid fill `computeScaledGridConfig` (min 4 bots, total 25) | `raceMath.js:63-72`, called `game.js:301` | 24 bots in Quick Race | Keep 25 for marketing; reduce only for low-end FPS |

## 7. Synthesis (after each batch of 5)

1. Fill one row per player in a sheet: TTFD, discovery Y/N, hints, overtakes, frustrating wrecks, storm death Y/N, pit uses, placement, Q1–Q10.
2. Flag any metric missing its target in ≥ 40% of players.
3. For each flag pick **one** constant from §6, change it in a branch, note old→new value + reason in the PR, and re-test with the next batch (never tune more than 3 constants between batches).
4. Feed the summary into the Play production-access application ("changes made based on closed test").
