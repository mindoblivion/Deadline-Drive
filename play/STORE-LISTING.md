# Play Store listing kit — Deadline Drive

Play Console → **Grow users → Store presence → Main store listing**. Limits: title **30 chars**, short description **80 chars**, full description **4000 chars**. (Character counts below were checked with a script.)

> ⚠️ **Trademark rule for every listing asset:** the roster is fully fictional (Season 01: Dustfall). Use only the in-game names: **1994 Rattler Hauler, Sidewinder, Boulderback, Dust Devil, Thunderhead, Dune Coupe, Packmule, Skeeter**. Never name a real manufacturer, model, racing series or parts brand (car makers, rally/raid events, shock/axle brands, engine trademarks) in the title, descriptions, screenshot captions, feature graphic or trailer — Play's Impersonation/IP policy and manufacturers' trade-dress rights make them a rejection/takedown risk. The app no longer ships any "real-world basis" text; internal type ids (e.g. `ranger_raptor`) are never shown to players.

## 1. App name (≤30)

| Option | Chars |
|---|---|
| **Deadline Drive** ← recommended (matches `strings.xml app_name`) | 14 |
| Deadline Drive: Storm Racer | 27 |
| Deadline Drive: Dustfall | 24 |

Avoid "Battle Royale" in the title (keyword stuffing flag) — put it in the description.

## 2. Short description (≤80)

| # | Text | Chars |
|---|---|---|
| A | Wrench a junk rig, race 24 rivals, and outrun the storm to the rescue chopper. | 78 |
| B | Bolt on parts, beat the storm, reach the chopper first. 25-driver desert race. | 78 |
| C | Scavenge parts, build your truck, and race the storm across the desert. | 71 |
| D | 25 drivers. One rescue chopper. Build your rig and outrun the storm. | 68 |

Short punchy taglines (≤30, for feature graphic / ads): "Wrench. Race. Outrun the storm" (30), "Last rig to the chopper loses" (29).

## 3. Full description (≤4000) — paste-ready

```
The storm is coming. The chopper won't wait.

DEADLINE DRIVE is a 3D desert extraction racer. You start in Starter Garage #01 with a stripped, dead truck on jack stands. Scavenge parts, bolt them on, fire it up, and tear down the highway with up to 25 drivers — while an electromagnetic storm closes in behind you. Only the drivers who reach the rescue chopper make it out.

SEASON 01: DUSTFALL

WRENCH YOUR RIG
• Every rig has 8 universal sockets (U-01 to U-08): wheel hubs, battery tray, engine bay, headlight pod, fuel tank, door armor, roof rack and bull bar.
• Pop the hood, drop the tailgate, and snap glowing parts into place.
• Swap tires, fit armor, add a bull bar for ramming — every part changes how your rig drives and survives.

RACE THE PACK
• Up to 25 drivers per race: real players online, with AI drivers filling every empty grid slot so a race always feels full.
• AI rivals launch in waves — a vanguard that bolts early, a mid-pack, and scavengers who detour for loot — so there's always someone to chase.
• Ram rivals off the road, slipstream down the highway, and fight for the last seat on the chopper.

OUTRUN THE STORM
• The storm shrinks in five phases, and it hits harder every phase.
• Pull into roadside gas-station pit stops to refuel and patch your chassis — but every second you stop, rivals pull away.
• Cross every checkpoint and reach the Winner's Circle helipad before the final ring closes.

BUILD YOUR GARAGE
• Earn scrap credits for placing, installing parts and takedowns.
• Unlock new rigs: the Sidewinder desert pickup, Boulderback trophy SUV, Dust Devil rally sedan, Thunderhead V8 muscle coupe, Dune Coupe, Packmule van and Skeeter sand rail.
• Liveries, beadlock rims, decals and tuning presets (Baja Soft, Balanced, Highway Stiff).
• Four routes: Highway Sprint, Canyon Night, Monsoon Salt Flats and Red Mesa Dusk, plus a daily challenge with bonus scrap.

DRIVE YOUR WAY
• Touch buttons, analog slider or tilt steering.
• Assisted, Normal or Simulation steering, with ABS, traction control and stability assists.
• Graphics options for older phones: draw distance, particle quality, 30/60 FPS cap.

PLAY NOW, SIGN IN WHEN YOU WANT
• Quick Race against 24 AI drivers right away — no account needed.
• Sign in with Google to host or join online lobbies and keep your profile and stats in the cloud.

No ads. No loot boxes.

Privacy policy: [[PRIVACY_URL]]
Questions or feedback: [[CONTACT_EMAIL]]
```

(≈2,400 characters — room left for patch notes / season blurbs. Re-verify "No ads. No loot boxes." is still true at launch; the build has no billing or ad SDK.)

## 4. Category, tags, contact

| Field | Value |
|---|---|
| App or game | **Game** |
| Category | **Racing** |
| Tags (pick up to 5 from Play's list) | Racing · Arcade racing *(or "Driving")* · Action · Offline/Single player *(only if Quick Race works offline — verify)* · Multiplayer · Vehicle/Car *(use exact Play tag names shown in Console)* |
| Email | [[CONTACT_EMAIL]] (required, public) |
| Website | GitHub Pages landing (optional) |
| Privacy policy | [[PRIVACY_URL]] — e.g. `https://mindoblivion.github.io/Deadline-Drive/privacy/` |
| Contains ads | **No** |
| In-app purchases | **No** |
| Target audience (App content) | **13–15, 16–17, 18+** (do **not** tick under-13 → avoids Families policy). |

## 5. Content rating (IARC questionnaire) notes

Category: **Game**. Answer from what's in the build:

| Topic | Answer | Evidence |
|---|---|---|
| Violence | **Yes — fantasy/vehicular violence**: vehicles ram and damage each other; destroyed rivals explode with debris (`game.js:2496-2513` takedown → `playExplosion`). No human injury shown, no blood, no weapons (grep weapon/gun/blood = 0). Answer "violence against non-human/vehicles", unrealistic, no gore. |
| On-foot character | Exists (on-foot mode for scavenging). Confirm vehicles cannot run over the on-foot character in a depicted-harm way; if they can, answer accordingly. |
| Fear / horror | No (storm is environmental hazard). |
| Sexuality, language, drugs, alcohol, tobacco, gambling | No. ("Scrap credits" are earned only, not purchasable.) |
| **Users interact / exchange info** | **Yes** — online lobbies show player-chosen callsigns and lobby names to other players. No chat. |
| Shares user location | No. |
| Digital purchases | No. |
| Unrestricted internet | No (WebView loads bundled assets only). |

Expected outcome: roughly **ESRB E10+ (Mild Fantasy Violence) / PEGI 7 / USK 6–12**, with an "Users Interact" interactive element. IARC decides — don't pre-claim a rating in the listing.

## 6. Screenshot shot list

Play specs: PNG/JPEG, no alpha, 320–3840 px per side, long side ≤ 2× short side. Games: upload **landscape 16:9** shots; ≥4 at ≥1080p (1920×1080) improves eligibility for featuring. Max 8 per device type. Capture on the actual build (HUD on, no debug FPS badge unless intentional). No real car brands in captions.

| # | Shot | Caption (≤ 6 words) |
|---|---|---|
| 1 | Starter Garage #01: stripped truck on jack stands, hood open, glowing part hovering over socket U-03 | "Start with a dead truck" |
| 2 | Socket close-up: install panel listing U-01…U-08, part snapping in | "8 sockets. Endless builds." |
| 3 | Highway launch: 25-car two-column grid on FM-170, dust, sunrise | "25 drivers. One chopper." |
| 4 | Mid-race ram: player bull bar into rival, sparks/debris, health bars | "Ram your way through" |
| 5 | Storm wall behind the pack, red STORM distance HUD | "Outrun the storm" |
| 6 | Gas-station pit stop, "PIT-STOP #1 REFUELING" alert | "Pit fast. Rivals won't wait." |
| 7 | Showroom: 4–8 rigs with liveries/rims | "Unlock 8 rigs" |
| 8 | Final ring: rescue helicopter over Winner's Circle helipad, placement banner | "Make the chopper" |

> Chopper reference: low-poly rescue helicopter hovers over the Winner's Circle helipad (`world.js:816-819`, animated at `game.js:2242`) — frame it large in shot 8 and the trailer finale.

Per form factor:
- **Phone**: 8 shots above at 1920×1080 (or 2400×1080 cropped to 16:9 = 1920×1080).
- **7-inch tablet**: 4–8 shots, 16:9 landscape, e.g. 1920×1080 or 2048×1152; check HUD scale on a 7" emulator (e.g. Nexus 7 profile) — controls at `controlOpacity` default 0.92.
- **10-inch tablet**: 4–8 shots, e.g. 2560×1440; verify touch buttons aren't stretched/clustered in corners.
- **Foldable / large-screen**: capture on Pixel Fold / 8" foldable emulator unfolded (inner display ~2208×1840 → crop to 16:9 2208×1242) and folded; also a mid-race shot after a fold/unfold to prove `configChanges` keeps the WebView alive (`AndroidManifest.xml` already handles `screenSize|smallestScreenSize|screenLayout`). Play's large-screen quality guidelines reward this.
- Chromebook: optional; skip until keyboard controls are verified.

## 7. Graphic assets

| Asset | Spec | Brief |
|---|---|---|
| App icon | 512×512, 32-bit PNG (alpha OK), ≤1 MB; Play applies mask — keep subject inside 66% safe circle | Wrench crossed over a steering wheel or truck grille against storm-teal sky. Replace current `ic_rustbelt_logo`/scaffold launcher (still "Rustbelt"). |
| **Feature graphic** | **1024×500**, JPEG or 24-bit PNG, **no alpha**, ≤15 MB | Left 60%: lifted desert pickup at full speed toward camera, dust plume; right 40%: purple-teal EM storm wall + tiny rescue chopper silhouette. Logo "DEADLINE DRIVE" upper-left. Keep critical content out of the outer ~15% (Play may overlay the play button/crop on some surfaces) and avoid small text. No "#1", "Best", rankings, price or real car brands. Source: `img_hero_banner.jpg` / image bundle zip as base. |
| Promo video | YouTube URL, public or unlisted, **monetization off**, not age-restricted, landscape | See §8. |

## 8. Trailer storyboard (target 45 s; hard range 30–60 s)

| Time | Shot | Audio / text |
|---|---|---|
| 0:00–0:04 | Black → fluorescent flicker in Starter Garage #01; stripped truck on jack stands | Wind howl, storm siren far off. Text: "THE STORM HITS IN 75 SECONDS" (STORM_PHASES[0] PREPARE = 75 s) |
| 0:04–0:12 | **Garage wrench**: hood swings open (Hood_Pivot), battery snaps into U-02, wheels onto U-01, tailgate drops, bull bar bolts on U-08 — quick cuts on each socket "clunk" | Ratchet + impact-wrench SFX synced to cuts. Text: "WRENCH IT" |
| 0:12–0:15 | Ignition: dash lights, engine cranks and catches; garage door rolls up to sunlit FM-170 | Engine roar = beat drop |
| 0:15–0:24 | **Highway launch**: truck exits garage into the two-column 25-car grid; AI vanguard already pulling away; drone shot down the highway | Text: "RACE 24 RIVALS" |
| 0:24–0:32 | Ramming exchange, debris + explosion of a wrecked rival; quick pit-stop refuel with rivals blasting past | Text: "RAM. REFUEL. REPEAT." |
| 0:32–0:40 | **Storm finish**: EM storm wall swallowing back-markers, HUD "STORM 42m", final ring, chopper rotors spinning on helipad | Music swell; storm crackle |
| 0:40–0:44 | Player skids onto helipad as ring closes; "1ST" banner | Hard cut to silence + rotor thump |
| 0:44–0:47 | Logo, "Season 01: Dustfall", "Get it on Google Play" badge | Tagline: "Wrench. Race. Outrun the storm" |

Capture notes: record on device at 60 FPS (`targetFps: 60`), particle quality high, hide FPS counter, use a fixed seed lobby for repeatable shots; no real car brand names on screen.
