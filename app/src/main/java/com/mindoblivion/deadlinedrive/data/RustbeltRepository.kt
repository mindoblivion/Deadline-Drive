package com.mindoblivion.deadlinedrive.data

import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await

/** One coalescable player-transform write (latest wins while a write is in flight). */
internal data class TransformWrite(
  val lobbyId: String,
  val uid: String,
  val fields: Map<String, Any>,
)

internal fun sanitizeFiniteDouble(
  value: Double,
  min: Double,
  max: Double,
  fallback: Double = 0.0,
): Double = if (value.isFinite()) value.coerceIn(min, max) else fallback.coerceIn(min, max)

class RustbeltRepository(
  private val db: FirebaseFirestore,
  private val auth: FirebaseAuth = Firebase.auth,
) {
  private val validChassis =
    setOf(
      "starter_truck",
      "ranger_raptor",
      "bronco_raptor",
      "wrx_rally",
      "challenger_widebody",
      "dakar_coupe",
      "cargo_van",
      "desert_buggy",
    )

  // Coalescing guard for syncPlayerTransform: at most one transform write in flight per client;
  // while one is in flight only the newest pending transform is kept (older ones are dropped).
  private val transformGate = LatestWinsGate<TransformWrite>()

  @Volatile private var lastPlayerWriteMs: Long = 0L
  @Volatile private var lastLobbyHeartbeatMs: Long = 0L

  private fun requireUserId(): String =
    auth.currentUser?.uid
      ?: throw IllegalStateException("User must be signed in with Google before accessing Firestore.")

  private fun sanitizeCallsign(raw: String): String {
    val trimmed = raw.trim().take(24)
    return if (trimmed.length >= 2) trimmed else "Driver"
  }

  private fun sanitizeChassis(raw: String): String =
    if (raw in validChassis) raw else "starter_truck"

  fun observeUserProfile(userId: String): Flow<UserProfile?> = flow {
    val path = "users/$userId"
    emitAll(
      db.collection("users")
        .document(userId)
        .snapshots()
        .map { snapshot ->
          snapshot.toObject(
            UserProfile::class.java,
            DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
          )
        }
        .catch { error ->
          val firestoreError =
            generateSequence(error) { it.cause }
              .filterIsInstance<FirebaseFirestoreException>()
              .firstOrNull()
          if (firestoreError == null && error is CancellationException) throw error
          val exceptionToLog = firestoreError ?: (error as? Exception)
          if (exceptionToLog != null && auth.currentUser?.uid == userId) {
            handleFirestoreError(exceptionToLog, OperationType.GET, path)
          }
          throw error
        }
    )
  }

  /**
   * Creates `users/{uid}` on first sign-in with a generated callsign (see [Callsigns]). When
   * [legacyDisplayName] is given and an existing profile's callsign is still the Google display
   * name (older builds defaulted to it), the callsign is replaced with [defaultCallsign] so the
   * player's real name is no longer shown to others.
   */
  suspend fun ensureUserProfile(defaultCallsign: String, legacyDisplayName: String? = null): Result<Unit> {
    var docPath = "users/unauthenticated"
    return try {
      val uid = requireUserId()
      val ref = db.collection("users").document(uid)
      docPath = ref.path
      val snap = ref.get().await()
      if (!snap.exists()) {
        val payload =
          mapOf(
            "userId" to uid,
            "callsign" to sanitizeCallsign(defaultCallsign),
            "preferredChassis" to "ranger_raptor",
            "wins" to 0L,
            "matchesPlayed" to 0L,
            "bestPlacement" to 0L,
            "partsInstalled" to 0L,
            "createdAt" to FieldValue.serverTimestamp(),
            "updatedAt" to FieldValue.serverTimestamp(),
          )
        ref.set(payload).await()
      } else if (Callsigns.matchesDisplayName(snap.getString("callsign"), legacyDisplayName)) {
        ref
          .update(
            mapOf(
              "callsign" to sanitizeCallsign(defaultCallsign),
              "updatedAt" to FieldValue.serverTimestamp(),
            )
          )
          .await()
      }
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun updateProfilePreferences(callsign: String, preferredChassis: String): Result<Unit> {
    var docPath = "users/unauthenticated"
    return try {
      val uid = requireUserId()
      val ref = db.collection("users").document(uid)
      docPath = ref.path
      ref
        .update(
          mapOf(
            "callsign" to sanitizeCallsign(callsign),
            "preferredChassis" to sanitizeChassis(preferredChassis),
            "updatedAt" to FieldValue.serverTimestamp(),
          )
        )
        .await()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun syncGarageProgression(settings: GameSettings): Result<Unit> {
    var docPath = "users/unauthenticated"
    return try {
      val uid = requireUserId()
      val ref = db.collection("users").document(uid)
      docPath = ref.path
      ref
        .update(
          mapOf(
            "scrapCredits" to settings.scrapCredits.coerceIn(0, 1_000_000).toLong(),
            "unlockedVehiclesCsv" to settings.unlockedVehiclesCsv.take(400),
            "selectedLivery" to settings.selectedLivery.take(32),
            "selectedRimStyle" to settings.selectedRimStyle.take(32),
            "selectedDecal" to settings.selectedDecal.take(32),
            "tuningPreset" to settings.tuningPreset.take(32),
            "updatedAt" to FieldValue.serverTimestamp(),
          )
        )
        .await()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun recordMatchStats(
    victory: Boolean,
    placement: Int,
    partsInstalled: Int,
  ): Result<Unit> {
    var docPath = "users/unauthenticated"
    return try {
      val uid = requireUserId()
      val ref = db.collection("users").document(uid)
      docPath = ref.path
      val currentSnap = ref.get().await()
      val existingBest = (currentSnap.getLong("bestPlacement") ?: 0L).toInt()
      val clampedPlacement = placement.coerceIn(1, 25)
      val nextBest =
        if (existingBest == 0) clampedPlacement else minOf(existingBest, clampedPlacement)

      val updates =
        mutableMapOf<String, Any>(
          "matchesPlayed" to FieldValue.increment(1L),
          "partsInstalled" to FieldValue.increment(partsInstalled.coerceAtLeast(0).toLong()),
          "bestPlacement" to nextBest.toLong(),
          "updatedAt" to FieldValue.serverTimestamp(),
        )
      if (victory) {
        updates["wins"] = FieldValue.increment(1L)
      }
      ref.update(updates).await()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  fun observeWaitingLobbies(currentUid: String): Flow<List<MatchLobby>> = flow {
    val path = "lobbies"
    emitAll(
      db.collection(path)
        .whereEqualTo("status", "waiting")
        .snapshots()
        .map { snapshot ->
          snapshot
            .toObjects(MatchLobby::class.java, DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
            .filterNot { lobby ->
              // Client-side abandoned-lobby filter: the host heart-beats updatedAt every 30 s while
              // waiting. Authoritative deletion belongs in a scheduled Cloud Function (see
              // docs/MULTIPLAYER-SCALING.md).
              MultiplayerPolicy.isWaitingLobbyStale(
                updatedAtMs = lobby.updatedAt?.toDate()?.time,
                createdAtMs = lobby.createdAt?.toDate()?.time,
                nowMs = System.currentTimeMillis(),
              )
            }
            .sortedByDescending { it.createdAt?.seconds ?: 0L }
        }
        .catch { error ->
          val firestoreError =
            generateSequence(error) { it.cause }
              .filterIsInstance<FirebaseFirestoreException>()
              .firstOrNull()
          if (firestoreError == null && error is CancellationException) throw error
          val exceptionToLog = firestoreError ?: (error as? Exception)
          if (exceptionToLog != null && auth.currentUser?.uid == currentUid) {
            handleFirestoreError(exceptionToLog, OperationType.LIST, path)
          }
          throw error
        }
    )
  }

  fun observeLobby(lobbyId: String, currentUid: String): Flow<MatchLobby?> = flow {
    val path = "lobbies/$lobbyId"
    emitAll(
      db.collection("lobbies")
        .document(lobbyId)
        .snapshots()
        .map { snapshot ->
          if (!snapshot.exists()) null
          else
            snapshot.toObject(
              MatchLobby::class.java,
              DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
            )
        }
        .catch { error ->
          val firestoreError =
            generateSequence(error) { it.cause }
              .filterIsInstance<FirebaseFirestoreException>()
              .firstOrNull()
          if (firestoreError == null && error is CancellationException) throw error
          val exceptionToLog = firestoreError ?: (error as? Exception)
          if (exceptionToLog != null && auth.currentUser?.uid == currentUid) {
            handleFirestoreError(exceptionToLog, OperationType.GET, path)
          }
          throw error
        }
    )
  }

  fun observeLobbyPlayers(lobbyId: String, currentUid: String): Flow<List<LobbyPlayerState>> =
    flow {
      val path = "lobbies/$lobbyId/players"
      emitAll(
        db.collection("lobbies")
          .document(lobbyId)
          .collection("players")
          .whereArrayContains("memberUids", currentUid)
          .snapshots()
          .map { snapshot ->
            snapshot.toObjects(
              LobbyPlayerState::class.java,
              DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
            )
          }
          .catch { error ->
            val firestoreError =
              generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val exceptionToLog = firestoreError ?: (error as? Exception)
            if (exceptionToLog != null && auth.currentUser?.uid == currentUid) {
              handleFirestoreError(exceptionToLog, OperationType.LIST, path)
            }
            throw error
          }
      )
    }

  suspend fun createLobbyAndJoin(
    lobbyName: String,
    callsign: String,
    autoStartSoloWithBots: Boolean = false,
  ): Result<String> {
    var docPath = "lobbies"
    return try {
      val uid = requireUserId()
      val lobbyId = "rb_${UUID.randomUUID().toString().replace("-", "").take(12)}"
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val playerRef = lobbyRef.collection("players").document(uid)
      docPath = lobbyRef.path

      val cleanLobbyName = lobbyName.trim().take(40).let { if (it.length >= 3) it else "Deadline Drive" }
      val cleanCallsign = sanitizeCallsign(callsign)
      val seed = Random.nextInt(100000, 999999).toLong()

      val lobbyPayload =
        mapOf(
          "hostId" to uid,
          "hostCallsign" to cleanCallsign,
          "lobbyName" to cleanLobbyName,
          "status" to "waiting",
          "seed" to seed,
          "playerCount" to 1L,
          "maxPlayers" to 25L,
          "memberUids" to listOf(uid),
          "stormPhase" to 0L,
          "createdAt" to FieldValue.serverTimestamp(),
          "updatedAt" to FieldValue.serverTimestamp(),
        )

      val playerPayload =
        mapOf(
          "userId" to uid,
          "lobbyId" to lobbyId,
          "callsign" to cleanCallsign,
          "chassisType" to "starter_truck",
          "memberUids" to listOf(uid),
          "x" to -535.0,
          "y" to 0.0,
          "z" to 0.0,
          "yaw" to 1.57,
          "speed" to 0.0,
          "health" to 100L,
          "partsLevel" to 0L,
          "alive" to true,
          "placement" to 0L,
          "lastSeen" to FieldValue.serverTimestamp(),
          "createdAt" to FieldValue.serverTimestamp(),
          "updatedAt" to FieldValue.serverTimestamp(),
        )

      val batch = db.batch()
      batch.set(lobbyRef, lobbyPayload)
      batch.set(playerRef, playerPayload)
      batch.commit().await()

      if (autoStartSoloWithBots) {
        lobbyRef
          .update(
            mapOf(
              "status" to "active",
              "matchStartAt" to FieldValue.serverTimestamp(),
              "updatedAt" to FieldValue.serverTimestamp(),
            )
          )
          .await()
      }

      Result.success(lobbyId)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun joinLobby(lobbyId: String, callsign: String): Result<Unit> {
    var docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      val cleanCallsign = sanitizeCallsign(callsign)
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val playerRef = lobbyRef.collection("players").document(uid)

      val memberList =
        db.runTransaction { tx ->
          val snap = tx.get(lobbyRef)
          check(snap.exists()) { "Lobby not found" }
          val status = snap.getString("status") ?: "finished"
          check(status == "waiting") { "Match already started" }
          val existingMembers =
            (snap.get("memberUids") as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
          val maxPlayers = (snap.getLong("maxPlayers") ?: 25L).toInt()
          if (uid in existingMembers) {
            existingMembers
          } else {
            check(existingMembers.size < maxPlayers) { "Lobby is full" }
            val updatedMembers = existingMembers + uid
            tx.update(
              lobbyRef,
              mapOf(
                "memberUids" to updatedMembers,
                "playerCount" to updatedMembers.size.toLong(),
                "updatedAt" to FieldValue.serverTimestamp(),
              ),
            )
            updatedMembers
          }
        }
          .await()

      val playerSnap = playerRef.get().await()
      if (!playerSnap.exists()) {
        docPath = playerRef.path
        playerRef
          .set(
            mapOf(
              "userId" to uid,
              "lobbyId" to lobbyId,
              "callsign" to cleanCallsign,
              "chassisType" to "starter_truck",
              "memberUids" to memberList,
              "x" to -535.0,
              "y" to 0.0,
              "z" to 0.0,
              "yaw" to 1.57,
              "speed" to 0.0,
              "health" to 100L,
              "partsLevel" to 0L,
              "alive" to true,
              "placement" to 0L,
              "lastSeen" to FieldValue.serverTimestamp(),
              "createdAt" to FieldValue.serverTimestamp(),
              "updatedAt" to FieldValue.serverTimestamp(),
            )
          )
          .await()
      }
      lastPlayerWriteMs = System.currentTimeMillis()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun startMatch(lobbyId: String): Result<Unit> {
    val docPath = "lobbies/$lobbyId"
    return try {
      requireUserId()
      db.collection("lobbies")
        .document(lobbyId)
        .update(
          mapOf(
            "status" to "active",
            "matchStartAt" to FieldValue.serverTimestamp(),
            "updatedAt" to FieldValue.serverTimestamp(),
          )
        )
        .await()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  /** Kept for existing callers; leaving now works in any lobby state (see [leaveLobby]). */
  /**
   * Account deletion, cloud side: leaves every lobby the player is still a member of (which deletes
   * their `players/{uid}` docs, hands off host or deletes lobbies they were last in), then deletes
   * `users/{uid}`. Must run before the Firebase Auth user is deleted, while the rules still see a
   * signed-in uid. Finished lobbies are immutable under the rules, so a past `winnerCallsign`
   * there is not rewritten; lobby cleanup removes them server-side.
   */
  suspend fun deleteMyCloudData(): Result<Unit> {
    var docPath = "users/unauthenticated"
    return try {
      val uid = requireUserId()
      val lobbies =
        db.collection("lobbies").whereArrayContains("memberUids", uid).get().await()
      for (doc in lobbies.documents) {
        leaveLobby(doc.id).onFailure {
          Log.w("RustbeltRepository", "deleteMyCloudData: could not leave ${doc.id}: ${it.message}")
        }
      }
      val ref = db.collection("users").document(uid)
      docPath = ref.path
      ref.delete().await()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, docPath)
      Result.failure(e)
    }
  }

  suspend fun leaveWaitingLobby(lobbyId: String, @Suppress("UNUSED_PARAMETER") isHost: Boolean): Result<Unit> =
    leaveLobby(lobbyId)

  /**
   * Leave a lobby in one transaction:
   *  - last member: deletes the lobby (abandoned-lobby cleanup by the last leaver);
   *  - host with others left: hands host to the next member in join order who has a player doc;
   *  - anyone else: removes themselves from memberUids (waiting or active lobbies);
   *  - finished lobbies are terminal: only the own player doc is deleted (unless last member).
   * The leaver's own player doc is always deleted.
   */
  suspend fun leaveLobby(lobbyId: String): Result<Unit> {
    val docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val playersRef = lobbyRef.collection("players")
      val playerRef = playersRef.document(uid)
      db.runTransaction<Any?> { tx ->
          val snap = tx.get(lobbyRef)
          if (!snap.exists()) {
            tx.delete(playerRef)
            return@runTransaction null
          }
          val status = snap.getString("status") ?: "finished"
          val hostId = snap.getString("hostId") ?: ""
          val members =
            (snap.get("memberUids") as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
          val remaining = members.filter { it != uid }
          when {
            uid in members && remaining.isEmpty() -> tx.delete(lobbyRef)
            status == "finished" || uid !in members -> Unit
            hostId == uid -> {
              // Reads must precede writes in a transaction: find the first remaining member
              // (join order) that still has a player doc.
              var newHost: String? = null
              var newHostCallsign: String? = null
              for (candidate in remaining) {
                val cSnap = tx.get(playersRef.document(candidate))
                if (cSnap.exists()) {
                  newHost = candidate
                  newHostCallsign = cSnap.getString("callsign")
                  break
                }
              }
              if (newHost != null) {
                tx.update(
                  lobbyRef,
                  mapOf(
                    "hostId" to newHost,
                    "hostCallsign" to sanitizeCallsign(newHostCallsign ?: "Driver"),
                    "memberUids" to remaining,
                    "playerCount" to remaining.size.toLong(),
                    "updatedAt" to FieldValue.serverTimestamp(),
                  ),
                )
              } else if (status == "waiting") {
                // Nobody else ever created a player doc: the waiting lobby is effectively empty.
                tx.delete(lobbyRef)
              }
            }
            else ->
              tx.update(
                lobbyRef,
                mapOf(
                  "memberUids" to remaining,
                  "playerCount" to remaining.size.toLong(),
                  "updatedAt" to FieldValue.serverTimestamp(),
                ),
              )
          }
          tx.delete(playerRef)
          null
        }
        .await()
      transformGate.reset()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, docPath)
      Result.failure(e)
    }
  }

  /**
   * Presence heartbeat, called every few seconds while in a lobby. Writes the player's lastSeen
   * (and refreshes its memberUids copy, which the players query relies on) only when no transform
   * write happened within [MultiplayerPolicy.PLAYER_HEARTBEAT_MS]. The host of a waiting lobby
   * also bumps the lobby's updatedAt every [MultiplayerPolicy.LOBBY_HEARTBEAT_MS] so abandoned
   * lobbies can be filtered out of the browser.
   */
  suspend fun heartbeat(lobbyId: String, memberUids: List<String>, isHostOfWaitingLobby: Boolean): Result<Unit> {
    var docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      val now = System.currentTimeMillis()
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      if (now - lastPlayerWriteMs >= MultiplayerPolicy.PLAYER_HEARTBEAT_MS && !transformGate.isBusy) {
        val playerRef = lobbyRef.collection("players").document(uid)
        docPath = playerRef.path
        val safeMembers = if (uid in memberUids) memberUids.take(25) else (memberUids + uid).take(25)
        lastPlayerWriteMs = now
        playerRef
          .update(
            mapOf(
              "memberUids" to safeMembers,
              "lastSeen" to FieldValue.serverTimestamp(),
              "updatedAt" to FieldValue.serverTimestamp(),
            )
          )
          .await()
      }
      if (isHostOfWaitingLobby && now - lastLobbyHeartbeatMs >= MultiplayerPolicy.LOBBY_HEARTBEAT_MS) {
        docPath = lobbyRef.path
        lastLobbyHeartbeatMs = now
        lobbyRef.update(mapOf("updatedAt" to FieldValue.serverTimestamp())).await()
      }
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  /**
   * Host migration: claim host of [lobbyId] if (and only if) the current host's player doc is gone
   * or stale. Election order is decided by the caller (MultiplayerPolicy.hostClaimDelayMs); this
   * transaction re-checks everything against the server so concurrent claimers cannot both win:
   * the first commit changes hostId and every later attempt sees a fresh host and aborts.
   * Returns true when this client became host.
   */
  suspend fun claimHostIfStale(lobbyId: String): Result<Boolean> {
    val docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val playersRef = lobbyRef.collection("players")
      val claimed =
        db.runTransaction<Boolean> { tx ->
            val snap = tx.get(lobbyRef)
            if (!snap.exists()) return@runTransaction false
            val status = snap.getString("status") ?: "finished"
            if (status == "finished") return@runTransaction false
            val oldHost = snap.getString("hostId") ?: return@runTransaction false
            if (oldHost == uid) return@runTransaction false
            val members =
              (snap.get("memberUids") as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
            if (uid !in members) return@runTransaction false
            val mySnap = tx.get(playersRef.document(uid))
            if (!mySnap.exists()) return@runTransaction false
            val hostSnap = tx.get(playersRef.document(oldHost))
            val hostLastSeen =
              (hostSnap.getTimestamp("lastSeen") ?: hostSnap.getTimestamp("updatedAt"))?.toDate()?.time
            val hostGone =
              !hostSnap.exists() ||
                MultiplayerPolicy.isStale(hostLastSeen, System.currentTimeMillis())
            if (!hostGone) return@runTransaction false
            // A host whose doc was deleted is dropped from the roster; a merely stale host stays a
            // member (they may reconnect as a regular player).
            val nextMembers = if (hostSnap.exists()) members else members.filter { it != oldHost }
            tx.update(
              lobbyRef,
              mapOf(
                "hostId" to uid,
                "hostCallsign" to sanitizeCallsign(mySnap.getString("callsign") ?: "Driver"),
                "memberUids" to nextMembers,
                "playerCount" to nextMembers.size.toLong(),
                "updatedAt" to FieldValue.serverTimestamp(),
              ),
            )
            true
          }
          .await()
      Result.success(claimed)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun syncPlayerTransform(
    lobbyId: String,
    memberUids: List<String>,
    chassisType: String,
    x: Double,
    y: Double,
    z: Double,
    yaw: Double,
    speed: Double,
    health: Long,
    partsLevel: Long,
    alive: Boolean,
    placement: Long,
    isHost: Boolean,
    stormPhase: Long,
    checkpointsCrossed: Long = 0L,
    syncStormPhase: Boolean = true,
  ): Result<Unit> {
    var docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      // Storm phase is rare (<= 4 per match) and must not be lost to coalescing: write it directly.
      if (syncStormPhase && isHost && stormPhase in 0L..4L) {
        db.collection("lobbies")
          .document(lobbyId)
          .update(mapOf("stormPhase" to stormPhase, "updatedAt" to FieldValue.serverTimestamp()))
          .await()
      }
      val safeMembers = if (uid in memberUids) memberUids.take(25) else (memberUids + uid).take(25)
      val write =
        TransformWrite(
          lobbyId = lobbyId,
          uid = uid,
          fields =
            mapOf(
              "chassisType" to sanitizeChassis(chassisType),
              "memberUids" to safeMembers,
              "x" to sanitizeFiniteDouble(x, -2350.0, 2350.0, 0.0),
              "y" to sanitizeFiniteDouble(y, -100.0, 300.0, 0.0),
              "z" to sanitizeFiniteDouble(z, -2350.0, 2350.0, 0.0),
              "yaw" to sanitizeFiniteDouble(yaw, -100.0, 100.0, 0.0),
              "speed" to sanitizeFiniteDouble(speed, -150.0, 250.0, 0.0),
              "health" to health.coerceIn(0L, 100L),
              "partsLevel" to partsLevel.coerceIn(0L, 50L),
              "alive" to alive,
              "placement" to placement.coerceIn(0L, 25L),
              "checkpointsCrossed" to checkpointsCrossed.coerceIn(0L, 4L),
            ),
        )
      // Coalescing guard: if a transform write is in flight, park this one as the latest pending
      // write (dropping any older pending one) and return; the in-flight writer flushes it.
      if (!transformGate.offer(write)) return Result.success(Unit)
      var result: Result<Unit> = Result.success(Unit)
      var next: TransformWrite? = write
      try {
        while (next != null) {
          val playerRef =
            db.collection("lobbies").document(next.lobbyId).collection("players").document(next.uid)
          docPath = playerRef.path
          lastPlayerWriteMs = System.currentTimeMillis()
          result =
            try {
              playerRef
                .update(
                  next.fields +
                    mapOf(
                      "lastSeen" to FieldValue.serverTimestamp(),
                      "updatedAt" to FieldValue.serverTimestamp(),
                    )
                )
                .await()
              Result.success(Unit)
            } catch (e: CancellationException) {
              throw e
            } catch (e: Exception) {
              handleFirestoreError(e, OperationType.UPDATE, docPath)
              Result.failure(e)
            }
          next = transformGate.next()
        }
      } catch (t: Throwable) {
        transformGate.reset() // never leave the gate stuck "in flight" after a cancellation
        throw t
      }
      result
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }

  suspend fun finishLobbyMatch(
    lobbyId: String,
    winnerId: String,
    winnerCallsign: String,
  ): Result<Unit> {
    val docPath = "lobbies/$lobbyId"
    return try {
      requireUserId()
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val snap = lobbyRef.get().await()
      if (snap.exists() && snap.getString("status") == "active") {
        lobbyRef
          .update(
            mapOf(
              "status" to "finished",
              "winnerId" to winnerId.take(128),
              "winnerCallsign" to sanitizeCallsign(winnerCallsign),
              "updatedAt" to FieldValue.serverTimestamp(),
            )
          )
          .await()
      }
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }
}
