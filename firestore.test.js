const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_driver_1";
const BOB_UID = "bob_driver_2";
const CHARLIE_UID = "charlie_intruder_3";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated requests are denied across all collections", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("lobbies").where("status", "==", "waiting").get());
  await assertFails(
    unauthDb.collection("lobbies").doc("lobby_1").set({
      hostId: ALICE_UID,
      hostCallsign: "Apex",
      lobbyName: "Rust Canyon",
      status: "waiting",
      seed: 12345,
      playerCount: 1,
      maxPlayers: 12,
      memberUids: [ALICE_UID],
      stormPhase: 0,
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("User profile isolation and strict schema validation", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const now = new Date(Date.now() - 2000);

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      callsign: "RustyAce",
      preferredChassis: "ranger_raptor",
      wins: 0,
      matchesPlayed: 0,
      bestPlacement: 0,
      partsInstalled: 0,
      createdAt: now,
      updatedAt: now,
    })
  );

  // Partial update succeeds
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      wins: 1,
      matchesPlayed: 1,
      bestPlacement: 1,
      partsInstalled: 9,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Cross-user read/write denied
  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).update({
      wins: 99,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // All 8 vehicles allowed, ghost field & invalid chassis rejected
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      preferredChassis: "cargo_van",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      preferredChassis: "desert_buggy",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      isAdmin: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      preferredChassis: "ufo_saucer",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Garage sync fields succeed within bounds; negative scrap rejected
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      scrapCredits: 650,
      unlockedVehiclesCsv: "starter_truck,ranger_raptor,desert_buggy,cargo_van",
      selectedLivery: "baja_orange",
      selectedRimStyle: "bronze_beadlock",
      selectedDecal: "hazard_band",
      tuningPreset: "baja_soft",
      updatedAt: new Date(Date.now() - 400),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      scrapCredits: -50,
      updatedAt: new Date(Date.now() - 350),
    })
  );

  // User account & data deletion: self allowed, cross-user denied
  await assertFails(bobDb.collection("users").doc(ALICE_UID).delete());
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).delete());
});

test("Lobby batch create, waiting query, join, start, player sync, and terminal lock", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const charlieDb = testEnv.authenticatedContext(CHARLIE_UID).firestore();
  const created = new Date(Date.now() - 5000);

  const lobbyRef = aliceDb.collection("lobbies").doc("lobby_alpha");
  const alicePlayerRef = lobbyRef.collection("players").doc(ALICE_UID);

  // Host creates lobby + own player doc atomically
  const batch = aliceDb.batch();
  batch.set(lobbyRef, {
    hostId: ALICE_UID,
    hostCallsign: "RustyAce",
    lobbyName: "Dust Bowl Run",
    status: "waiting",
    seed: 778899,
    playerCount: 1,
    maxPlayers: 25,
    memberUids: [ALICE_UID],
    stormPhase: 0,
    createdAt: created,
    updatedAt: created,
  });
  batch.set(alicePlayerRef, {
    userId: ALICE_UID,
    lobbyId: "lobby_alpha",
    callsign: "RustyAce",
    chassisType: "starter_truck",
    memberUids: [ALICE_UID],
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    health: 100,
    partsLevel: 0,
    alive: true,
    placement: 0,
    createdAt: created,
    updatedAt: created,
  });
  await assertSucceeds(batch.commit());

  // Waiting lobbies query succeeds; unfiltered query fails
  await assertSucceeds(
    bobDb.collection("lobbies").where("status", "==", "waiting").get()
  );
  await assertFails(bobDb.collection("lobbies").get());

  // Bob joins lobby
  await assertSucceeds(
    bobDb.collection("lobbies").doc("lobby_alpha").update({
      memberUids: [ALICE_UID, BOB_UID],
      playerCount: 2,
      updatedAt: new Date(Date.now() - 2000),
    })
  );

  // Bob creates his player doc
  await assertSucceeds(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).set({
      userId: BOB_UID,
      lobbyId: "lobby_alpha",
      callsign: "SandFox",
      chassisType: "starter_truck",
      memberUids: [ALICE_UID, BOB_UID],
      x: 12,
      y: 0,
      z: -8,
      yaw: 1.2,
      speed: 0,
      health: 100,
      partsLevel: 0,
      alive: true,
      placement: 0,
      createdAt: new Date(Date.now() - 1500),
      updatedAt: new Date(Date.now() - 1500),
    })
  );

  // Charlie (not in lobby) cannot read player list unfiltered, cannot get Bob's player doc, and cannot write into Bob's player doc
  await assertFails(
    charlieDb
      .collection("lobbies")
      .doc("lobby_alpha")
      .collection("players")
      .get()
  );
  await assertFails(
    charlieDb
      .collection("lobbies")
      .doc("lobby_alpha")
      .collection("players")
      .doc(BOB_UID)
      .get()
  );
  await assertFails(
    charlieDb
      .collection("lobbies")
      .doc("lobby_alpha")
      .collection("players")
      .doc(BOB_UID)
      .update({ health: 0, updatedAt: new Date(Date.now() - 1000) })
  );

  // Non-host Bob cannot start match
  await assertFails(
    bobDb.collection("lobbies").doc("lobby_alpha").update({
      status: "active",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Host Alice starts match with synced matchStartAt timestamp
  await assertSucceeds(
    aliceDb.collection("lobbies").doc("lobby_alpha").update({
      status: "active",
      matchStartAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Member Bob updates live transform inside [-2350, 2350] & valid checkpointsCrossed (0..4)
  await assertSucceeds(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).update({
      x: 2210.5,
      z: -88.2,
      speed: 24.3,
      partsLevel: 4,
      checkpointsCrossed: 2,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Invalid checkpointsCrossed (> 4) and out-of-bounds x (> 2350) are rejected
  await assertFails(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).update({
      checkpointsCrossed: 5,
      updatedAt: new Date(Date.now() - 450),
    })
  );
  await assertFails(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).update({
      x: 2500,
      updatedAt: new Date(Date.now() - 450),
    })
  );

  // Alice finishes match -> terminal lock prevents further edits
  await assertSucceeds(
    aliceDb.collection("lobbies").doc("lobby_alpha").update({
      status: "finished",
      winnerId: ALICE_UID,
      winnerCallsign: "RustyAce",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  await assertFails(
    aliceDb.collection("lobbies").doc("lobby_alpha").update({
      winnerId: BOB_UID,
      winnerCallsign: "SandFox",
      updatedAt: new Date(Date.now() - 100),
    })
  );

  // Non-winning human racer can still push final placement up to 25, while >25 is rejected
  await assertSucceeds(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).update({
      placement: 25,
      alive: false,
      updatedAt: new Date(Date.now() - 50),
    })
  );
  await assertFails(
    bobDb.collection("lobbies").doc("lobby_alpha").collection("players").doc(BOB_UID).update({
      placement: 26,
      updatedAt: new Date(Date.now() - 40),
    })
  );
});
