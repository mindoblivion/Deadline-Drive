# Multiplayer scaling: Firestore cost, latency, and the path to 25-human lobbies

Roadmap item #2. This document covers what the current transport costs, what the
`feat/multiplayer-scaling` changes cut it to, and where to go next.

## 1. How the sync worked before this change

* `game.js` `_syncCloudState` sent the full player state every **0.22 s**, whatever was happening
  (≈ 4.5 sends/s), through `AndroidBridge.sendPlayerState`.
* `LobbyViewModel.pushWebPlayerState` started a new coroutine for each send, and
  `RustbeltRepository.syncPlayerTransform` did a Firestore `update()` on `lobbies/{id}/players/{uid}`.
  Writes were never coalesced, so on a slow or offline connection they piled up in the SDK's local queue.
* Each client listens to `lobbies/{id}/players where memberUids array-contains me`. Every
  player-doc write is delivered (and billed as one document read) to every listener in the lobby.
* Remote cars were drawn by lerping toward the newest value and pushing the target forward
  with speed × dt. That gave a visible rubber-band whenever a late update landed.

### Cost math, before (25 humans in one lobby)

| Quantity | Formula | Value |
|---|---|---|
| Writes | 25 players × (1 / 0.22 s) | **≈ 114 writes/s** per lobby |
| Listener reads | 114 writes/s × ~25 listeners | **≈ 2,840 reads/s** per lobby |
| One 10-minute match | 114 × 600 / 2,840 × 600 | ≈ 68 k writes, ≈ 1.7 M reads |
| $ per match* | 68 k × $0.18/100 k + 1.7 M × $0.06/100 k | ≈ $0.12 + $1.02 ≈ **$1.15** |

\* List prices for Firestore Standard (≈ $0.18 per 100 k writes and $0.06 per 100 k reads in
US multi-region). Check current pricing for the project's actual location.

Two more problems besides cost:

* **Per-document write rate.** Firestore's guidance is about **1 sustained write/s per document**.
  4.5/s on one player doc goes past that, which adds latency and contention under load.
* **Fan-out latency.** A listener update typically lands 100–300 ms after the write, with jitter. A
  fixed send interval plus lerp-chasing turned that jitter straight into visible rubber-banding.

## 2. What this PR changes

### Send side (`app/src/main/assets/game/src/netSync.js`, used by `game.js _syncCloudState`)

* **Adaptive interval:** **0.15 s** when fast and close to a rival human (or in a top-3 close race);
  it eases out to **1.0 s** when idle, in the garage or showroom, after the match ends, or when no
  live human is within 400 m. A solo match with only bots always uses 1.0 s.
* **Dead-reckoning send threshold:** a send happens only when receivers' extrapolation of the last
  sent state (position + yaw × speed) is off by more than 0.75 m, 0.06 rad of yaw, or 1.5 m/s of speed.
  Discrete changes (health, alive, placement, checkpoints, chassis, parts, storm phase) go out right
  away, but never faster than every 0.15 s.
* **Keepalive:** at least one send per **1 s** while moving and per **3 s** while idle. This
  doubles as the presence heartbeat.
* **Quantized payload:** position to 0.1 m, yaw to 0.01 rad (wrapped to ±π so it can't creep
  toward the ±100 rules bound), speed to 0.1 m/s. This keeps the change checks stable and the JSON short.
* **Hard cap:** 1 / 0.15 s ≈ **6.7 sends/s** per player in the worst case.

### Kotlin side

* **Write coalescing** (`LatestWinsGate` in `RustbeltRepository.syncPlayerTransform`): at most one
  transform write is in flight per client. While it is in flight, only the **newest** pending
  transform is kept and older ones are dropped. On a slow or offline connection the SDK queue
  therefore holds at most one stale transform instead of hundreds. Storm-phase writes skip the
  gate, so they can't be lost.
* **`lastSeen` heartbeat:** every transform write sets `lastSeen` (server time). While no
  transform has gone out for 15 s (waiting room, paused WebView), a presence loop in
  `LobbyViewModel` writes `lastSeen` plus a refreshed `memberUids` copy. The host of a *waiting*
  lobby also bumps the lobby's `updatedAt` every 30 s.
* **Host migration:**
  * *Voluntary:* when the host leaves (any status except finished), the same transaction hands
    `hostId` to the next member in join order who has a player doc.
  * *Crash or disconnect:* the host counts as gone when their player doc is missing for 50 s or its
    `lastSeen` is more than 50 s old. Fresh members are ranked in join order (`memberUids` order):
    rank 0 claims at once and rank *k* waits *k* × 5 s. The claim is a transaction that re-reads the
    lobby, the claimant's doc and the host's doc, so only the first commit wins and later claims see
    a fresh host and stop.
  * The rules enforce safety (see below). Client ranking only decides who goes first.
* **Abandoned lobbies (client side):** `observeWaitingLobbies` hides waiting lobbies whose
  `updatedAt` (host heartbeat) is more than 3 minutes old. Leaving is now a single transaction that
  deletes the lobby when you are the **last member**, in any state. Authoritative cleanup still needs
  a server job (§4).

### Receive side (remote cars)

* A snapshot buffer for each remote player (`createRemoteTrack`). Snapshots are de-duplicated by
  the server `updatedAt` (now passed to JS as `ts`), because the whole player list is re-sent
  whenever *any* player changes, and they are spaced by sender time, not delivery jitter.
* Cars are drawn **100–150 ms in the past** (adaptive to the median snapshot gap), interpolating
  between snapshots with shortest-arc yaw.
* When data is late, the car is **dead-reckoned** along yaw × speed for up to 1.25 s, then held still.
  The sender's threshold keeps this extrapolation within ~0.75 m of the truth.
* Corrections are moved into an offset that decays over time, so there is no pop and no constant
  trailing lag. A correction over **12 m or 1.6 rad snaps** the car (respawn or teleport).
* A track with no snapshot for 10 s is marked `stale`. Stale cars no longer count as "near rivals"
  for the send policy.

### Firestore rules

* New lobby actions:
  * **6:** host heartbeat (`updatedAt` only).
  * **7:** host hands off and leaves. The new host must be an existing member with a player doc.
  * **8:** a member claims host. Allowed only when the claimant is in `memberUids` and has a doc in
    `players/`, the new `hostId` is the claimant, the current host's player doc is missing or its
    `lastSeen` (or `updatedAt`) is more than 45 s old by server time, and the roster is unchanged
    or drops only the old host. Status, seed, maxPlayers and storm phase can't change in the same write.
* Non-host leave now also works in **active** lobbies.
* The **last member** may delete the lobby in any state.
* Lobby members may `get` any player doc in their lobby. The migration transaction needs this to
  read the host's doc when it is missing or its `memberUids` copy is out of date.
* `lastSeen` is allowed on player docs (it must be a timestamp ≤ request.time). The 25-player
  bounds are unchanged.

### Estimated cost after this PR (25 humans, 10-minute match)

These are estimates from a time-in-state model, not measurements. `game._netSendGate.sent` and
`.skipped` count real sends and skips, so they can be wired to telemetry to measure.

| Phase of play (share of match) | Avg sends/s per player |
|---|---|
| Close combat or weaving near rivals (25 %) | ~5 (capped at 6.7) |
| Driving at mid range, mostly straight (50 %) | ~1.2 (dead-reckoning + 1 s keepalive) |
| Idle, garage, far from everyone (25 %) | ~0.4 (3 s idle keepalive, or 1 s if moving far away) |
| **Weighted average** | **≈ 2.0** |

| Quantity | Before | After (est.) |
|---|---|---|
| Writes/s per lobby | ≈ 114 | **≈ 50** |
| Listener reads/s per lobby | ≈ 2,840 | **≈ 1,250** |
| $ per 10-minute full match | ≈ $1.15 | **≈ $0.50** |
| Solo match with bots (writes/s) | 4.5 | **≈ 0.3–1** |

So roughly **55–60 % less for full lobbies** and **80–90 % less for solo or bot matches**. During
close combat a player doc still goes above Firestore's ~1 write/s per-document guidance. Firestore
is still the wrong tool for 25-human real-time movement at scale, which is what §3 addresses.

## 3. Migration plan for 25-human lobbies

Keep Firestore for what it is good at: profiles, garage, lobbies and matchmaking, match results.
Move **only the high-frequency transform stream** to a transport billed by bandwidth, not per operation.

### Option A: Firebase Realtime Database (smallest change, recommended first step)

* Path `/matches/{lobbyId}/t/{uid}` holds a compact array `[x, y, z, yaw, speed, seq]`. Discrete
  state (health, placement, alive, checkpoints) stays in Firestore at a low rate.
* Clients subscribe to `/matches/{lobbyId}/t` once (`onChildChanged`). RTDB bills bandwidth and
  storage, not reads: about 25 players × 2 updates/s × ~100 B × 24 recipients ≈ 120 KB/s per lobby,
  or ≈ 0.43 GB/hour ≈ **$0.07 for a 10-minute match** at about $1/GB downloaded. At that price the
  send rate can go back up to 10 Hz for close combat.
* `onDisconnect().remove()` on `/matches/{id}/t/{uid}` and on a `/presence/{lobbyId}/{uid}` node
  gives **real** presence. Host migration can then key off presence instead of 50 s staleness.
* RTDB rules: write only `auth.uid == $uid`, numeric bounds the same as today, and membership
  checked against a `/matches/{id}/members/{uid}` node mirrored by a Cloud Function from the Firestore lobby.
* Client work: `netSync.js` doesn't change. Swap the bridge target in
  `RustbeltRepository.syncPlayerTransform` and `observeLobbyPlayers` (behind a feature flag) and
  carry `seq` / `ts` through to `pushSnapshotSmooth`.

### Option B: WebSocket relay (best latency, enables server authority)

* A small stateful relay, such as Cloud Run with session affinity, Fly.io, Colyseus or Nakama: one
  room per lobby, binary packets of ~20–24 B per transform at 15–20 Hz, and server-side interest
  management (send far players at a lower rate).
* Cost is mostly instance time plus egress (~$0.12/GB on GCP). One small instance can serve dozens
  of lobbies.
* Opens the door to server-side validation of movement (speed and teleport checks), authoritative
  storm timing, and collision arbitration.
* More operational work: deploys, scaling, regions. Do this after Option A once concurrency justifies it.

### Rollout

1. Ship this PR. Wire send counters to telemetry and measure real writes per match.
2. Add RTDB transport behind a Remote Config flag and run A/B on internal lobbies. Keep the
   Firestore fallback.
3. Switch presence and host migration to RTDB `onDisconnect`.
4. Revisit the WebSocket relay if peak concurrency or anti-cheat needs call for it.

## 4. Server-side authority (Cloud Functions)

These pieces should be on the server and are not in this PR:

* **Scheduled cleanup** (`onSchedule("every 5 minutes")`) is the authoritative cleanup. It
  recursively deletes `waiting` lobbies with `updatedAt` older than 10 minutes, `active` lobbies
  older than 45 minutes, and `finished` lobbies older than 15 minutes, together with their
  `players/` subcollection (`firestore.recursiveDelete`). Optionally, add an `expireAt` field and a
  Firestore **TTL policy** as a zero-code backstop. Note that TTL does not delete subcollections.
* **Match results and rewards:** today `recordMatchStats` and `syncGarageProgression` let the client
  write `wins`, `scrapCredits` and the other progression fields directly, so a modified client can
  award itself anything. The plan:
  * An `onDocumentUpdated("lobbies/{id}")` trigger (status → `finished`) checks the winner: they are
    a member, their player doc has `checkpointsCrossed == 4`, they are alive, `matchStartAt` is at
    least a minimum match length ago, and positions look plausible.
  * It then writes results to `matches/{id}/results` and applies `wins`, `matchesPlayed`,
    `bestPlacement` and `scrapCredits` with the Admin SDK.
  * Rules then make those profile fields **function-only** by removing them from the user-update
    `affectedKeys` list.
* **Host-only actions** (storm phase, match start) could move to a callable function too. Then the
  host is only a UI concept and migration can't be raced at all.

## 5. Needs on-device verification

* Feel of remote cars at 120 ms interpolation, the 8/s correction decay and the 12 m snap, on real
  mobile networks (LTE, hand-offs).
* Host migration end-to-end: kill the host's app mid-match, check that another device takes over
  within about 50–60 s and that the storm phase keeps advancing. Today `game.js` has no
  host-only logic, and the Kotlin and UI side reads `lobby.hostId` reactively. Any host-only JS
  logic added later must be told when the host changes.
* A backgrounded app (paused WebView) stops sending transforms. The Kotlin heartbeat keeps
  `lastSeen` fresh while the ViewModel lives, which is intended: a backgrounded host stays host.
* Real write counts per match. Compare with the estimates above.
