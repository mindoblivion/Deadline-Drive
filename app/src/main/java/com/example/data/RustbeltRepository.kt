package com.example.data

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

  suspend fun ensureUserProfile(defaultCallsign: String): Result<Unit> {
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
              "createdAt" to FieldValue.serverTimestamp(),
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

  suspend fun leaveWaitingLobby(lobbyId: String, isHost: Boolean): Result<Unit> {
    val docPath = "lobbies/$lobbyId"
    return try {
      val uid = requireUserId()
      val lobbyRef = db.collection("lobbies").document(lobbyId)
      val playerRef = lobbyRef.collection("players").document(uid)
      playerRef.delete().await()
      if (isHost) {
        val snap = lobbyRef.get().await()
        if (snap.exists() && snap.getString("status") == "waiting") {
          lobbyRef.delete().await()
        }
      } else {
        db.runTransaction { tx ->
          val snap = tx.get(lobbyRef)
          if (snap.exists() && snap.getString("status") == "waiting") {
            val members =
              (snap.get("memberUids") as? List<*>)?.mapNotNull { it as? String } ?: emptyList()
            if (uid in members) {
              val nextMembers = members.filter { it != uid }
              tx.update(
                lobbyRef,
                mapOf(
                  "memberUids" to nextMembers,
                  "playerCount" to nextMembers.size.toLong(),
                  "updatedAt" to FieldValue.serverTimestamp(),
                ),
              )
            }
          }
        }
          .await()
      }
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, docPath)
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
    var docPath = "lobbies/$lobbyId/players"
    return try {
      val uid = requireUserId()
      val safeMembers = if (uid in memberUids) memberUids.take(25) else (memberUids + uid).take(25)
      val playerRef = db.collection("lobbies").document(lobbyId).collection("players").document(uid)
      docPath = playerRef.path
      playerRef
        .update(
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
            "updatedAt" to FieldValue.serverTimestamp(),
          )
        )
        .await()

      if (syncStormPhase && isHost && stormPhase in 0L..4L) {
        db.collection("lobbies")
          .document(lobbyId)
          .update(mapOf("stormPhase" to stormPhase, "updatedAt" to FieldValue.serverTimestamp()))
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
