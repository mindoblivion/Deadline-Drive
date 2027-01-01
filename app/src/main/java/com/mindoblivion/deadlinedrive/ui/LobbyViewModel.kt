package com.mindoblivion.deadlinedrive.ui

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.mindoblivion.deadlinedrive.data.Callsigns
import com.mindoblivion.deadlinedrive.data.LobbyPlayerState
import com.mindoblivion.deadlinedrive.data.MatchLobby
import com.mindoblivion.deadlinedrive.data.MultiplayerPolicy
import com.mindoblivion.deadlinedrive.data.RustbeltRepository
import com.mindoblivion.deadlinedrive.data.UiState
import com.mindoblivion.deadlinedrive.data.UserProfile
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import org.json.JSONObject

@OptIn(ExperimentalCoroutinesApi::class)
class LobbyViewModel(
  private val repository: RustbeltRepository,
  val currentUserId: String,
  private val defaultCallsign: String,
  private val legacyDisplayName: String? = null,
) : ViewModel() {

  private val _activeLobbyId = MutableStateFlow<String?>(null)
  val activeLobbyId: StateFlow<String?> = _activeLobbyId.asStateFlow()

  private val _actionMessage = MutableStateFlow<String?>(null)
  val actionMessage: StateFlow<String?> = _actionMessage.asStateFlow()

  private val _isBusy = MutableStateFlow(false)
  val isBusy: StateFlow<Boolean> = _isBusy.asStateFlow()

  private val ensureProfileJob =
    viewModelScope.launch {
      val fallback = defaultCallsign.ifBlank { Callsigns.forSeed(currentUserId) }
      repository.ensureUserProfile(fallback, legacyDisplayName)
    }

  val profileState: StateFlow<UiState<UserProfile?>> =
    repository
      .observeUserProfile(currentUserId)
      .map<UserProfile?, UiState<UserProfile?>> { UiState.Success(it) }
      .catch { error ->
        val firestoreError =
          generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()
        if (firestoreError == null && error is CancellationException) throw error
        val rootError = firestoreError ?: error
        Log.w(TAG, "Error observing user profile", rootError)
        emit(UiState.Error(rootError.message ?: "Failed to load driver profile"))
      }
      .stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = UiState.Loading,
      )

  val waitingLobbiesState: StateFlow<UiState<List<MatchLobby>>> =
    repository
      .observeWaitingLobbies(currentUserId)
      .map<List<MatchLobby>, UiState<List<MatchLobby>>> { UiState.Success(it) }
      .catch { error ->
        val firestoreError =
          generateSequence(error) { it.cause }
            .filterIsInstance<FirebaseFirestoreException>()
            .firstOrNull()
        if (firestoreError == null && error is CancellationException) throw error
        val rootError = firestoreError ?: error
        Log.w(TAG, "Error observing waiting lobbies", rootError)
        emit(UiState.Error(rootError.message ?: "Failed to load cloud lobbies"))
      }
      .stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = UiState.Loading,
      )

  val currentLobby: StateFlow<MatchLobby?> =
    _activeLobbyId
      .flatMapLatest { lobbyId ->
        if (lobbyId == null) flowOf(null)
        else
          repository.observeLobby(lobbyId, currentUserId).catch { error ->
            val firestoreError =
              generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            Log.w(TAG, "Error observing lobby $lobbyId", firestoreError ?: error)
            emit(null)
          }
      }
      .stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = null,
      )

  val lobbyPlayers: StateFlow<List<LobbyPlayerState>> =
    _activeLobbyId
      .flatMapLatest { lobbyId ->
        if (lobbyId == null) flowOf(emptyList())
        else
          repository.observeLobbyPlayers(lobbyId, currentUserId).catch { error ->
            val firestoreError =
              generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            Log.w(TAG, "Error observing players for $lobbyId", firestoreError ?: error)
            emit(emptyList())
          }
      }
      .stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = emptyList(),
      )

  // Presence heartbeat + host migration loop. Runs for the lifetime of the active lobby and is
  // cancelled (collectLatest) as soon as the player leaves or switches lobby.
  private val presenceJob =
    viewModelScope.launch {
      _activeLobbyId.collectLatest { lobbyId ->
        if (lobbyId != null) runPresenceLoop(lobbyId)
      }
    }

  private suspend fun runPresenceLoop(lobbyId: String) {
    var trackedHostId: String? = null
    var hostAbsentSinceMs: Long? = null
    var claimEligibleSinceMs: Long? = null
    var lastClaimAttemptMs = 0L
    while (true) {
      val lobby = currentLobby.value
      if (lobby != null && lobby.id == lobbyId && lobby.status != "finished") {
        val now = System.currentTimeMillis()
        repository.heartbeat(
          lobbyId = lobbyId,
          memberUids = lobby.memberUids,
          isHostOfWaitingLobby = lobby.status == "waiting" && lobby.hostId == currentUserId,
        )

        // --- Host migration (deterministic: lowest-joined fresh member claims first) ---
        if (lobby.hostId != trackedHostId) {
          trackedHostId = lobby.hostId
          hostAbsentSinceMs = null
          claimEligibleSinceMs = null
        }
        val players = lobbyPlayers.value
        val hostVisible = players.any { it.userId == lobby.hostId }
        hostAbsentSinceMs = if (hostVisible) null else (hostAbsentSinceMs ?: now)
        val delayMs =
          MultiplayerPolicy.hostClaimDelayMs(
            myUid = currentUserId,
            hostId = lobby.hostId,
            memberUids = lobby.memberUids,
            presences =
              players.map {
                MultiplayerPolicy.Presence(
                  uid = it.userId,
                  lastSeenMs = (it.lastSeen ?: it.updatedAt)?.toDate()?.time,
                )
              },
            nowMs = now,
            hostAbsentSinceMs = hostAbsentSinceMs,
          )
        if (delayMs == null) {
          claimEligibleSinceMs = null
        } else {
          val since = claimEligibleSinceMs ?: now.also { claimEligibleSinceMs = it }
          if (now - since >= delayMs && now - lastClaimAttemptMs >= MultiplayerPolicy.HOST_CLAIM_RETRY_MS) {
            lastClaimAttemptMs = now
            repository.claimHostIfStale(lobbyId).onSuccess { claimed ->
              if (claimed) {
                Log.i(TAG, "Host migrated to $currentUserId for lobby $lobbyId")
                lastSyncedStormPhase = -1L // new host re-asserts the storm phase
              }
            }
          }
        }
      }
      delay(MultiplayerPolicy.PRESENCE_TICK_MS)
    }
  }

  fun clearMessage() {
    _actionMessage.value = null
  }

  fun updateDriverPreferences(callsign: String, chassisId: String) {
    viewModelScope.launch {
      _isBusy.value = true
      ensureProfileJob.join()
      val res = repository.updateProfilePreferences(callsign, chassisId)
      _isBusy.value = false
      res.onFailure { _actionMessage.value = it.localizedMessage ?: "Failed to save garage profile" }
      res.onSuccess { _actionMessage.value = "Garage profile saved" }
    }
  }

  fun hostLobby(lobbyName: String, autoStartSolo: Boolean) {
    val callsign =
      (profileState.value as? UiState.Success)?.data?.callsign
        ?: defaultCallsign.ifBlank { "Driver" }
    viewModelScope.launch {
      _isBusy.value = true
      lastSyncedStormPhase = -1L
      val result = repository.createLobbyAndJoin(lobbyName, callsign, autoStartSolo)
      _isBusy.value = false
      result.onSuccess { newId -> _activeLobbyId.value = newId }
      result.onFailure { _actionMessage.value = it.localizedMessage ?: "Could not create lobby" }
    }
  }

  fun joinLobby(lobbyId: String) {
    val callsign =
      (profileState.value as? UiState.Success)?.data?.callsign
        ?: defaultCallsign.ifBlank { "Driver" }
    viewModelScope.launch {
      _isBusy.value = true
      lastSyncedStormPhase = -1L
      val result = repository.joinLobby(lobbyId, callsign)
      _isBusy.value = false
      result.onSuccess { _activeLobbyId.value = lobbyId }
      result.onFailure { _actionMessage.value = it.localizedMessage ?: "Could not join lobby" }
    }
  }

  fun startCurrentLobby() {
    val lobbyId = _activeLobbyId.value ?: return
    viewModelScope.launch {
      _isBusy.value = true
      val result = repository.startMatch(lobbyId)
      _isBusy.value = false
      result.onFailure { _actionMessage.value = it.localizedMessage ?: "Failed to start match" }
    }
  }

  fun leaveCurrentLobby() {
    val lobbyId = _activeLobbyId.value
    _activeLobbyId.value = null
    lastSyncedStormPhase = -1L
    if (lobbyId != null) {
      // Any state: hands host to the next member if we are host, removes us from the roster,
      // deletes our player doc, and deletes the lobby if we were the last member.
      viewModelScope.launch { repository.leaveLobby(lobbyId) }
    }
  }

  fun pushWebPlayerState(rawJson: String) {
    val lobby = currentLobby.value ?: return
    if (lobby.status != "active" && lobby.status != "finished") return
    try {
      val obj = JSONObject(rawJson)
      val stormPhase = obj.optLong("stormPhase", 0L).coerceIn(0L, 4L)
      val shouldSyncStorm =
        lobby.hostId == currentUserId &&
          lobby.status == "active" &&
          stormPhase > lastSyncedStormPhase
      if (shouldSyncStorm) {
        lastSyncedStormPhase = stormPhase
      }
      viewModelScope.launch {
        val syncRes =
          repository.syncPlayerTransform(
            lobbyId = lobby.id,
            memberUids = lobby.memberUids,
            chassisType = obj.optString("chassisType", "starter_truck"),
            x = obj.optDouble("x", 0.0),
            y = obj.optDouble("y", 0.0),
            z = obj.optDouble("z", 0.0),
            yaw = obj.optDouble("yaw", 0.0),
            speed = obj.optDouble("speed", 0.0),
            health = obj.optLong("health", 100L),
            partsLevel = obj.optLong("partsLevel", 0L),
            alive = obj.optBoolean("alive", true),
            placement = obj.optLong("placement", 0L),
            isHost = lobby.hostId == currentUserId,
            stormPhase = stormPhase,
            checkpointsCrossed = obj.optLong("checkpointsCrossed", 0L),
            syncStormPhase = shouldSyncStorm,
          )
        if (shouldSyncStorm && syncRes.isFailure) {
          lastSyncedStormPhase = minOf(lastSyncedStormPhase, stormPhase - 1L)
        }
      }
    } catch (e: Exception) {
      Log.w(TAG, "Malformed JS transform payload: ${e.message}")
    }
  }

  private var lastSyncedStormPhase: Long = -1L
  private var lastSyncedGarageKey: String = ""

  fun syncGarage(settings: com.mindoblivion.deadlinedrive.data.GameSettings) {
    val key =
      "${settings.scrapCredits}|${settings.unlockedVehiclesCsv}|${settings.selectedLivery}|${settings.selectedRimStyle}|${settings.selectedDecal}|${settings.tuningPreset}"
    if (key == lastSyncedGarageKey) return
    viewModelScope.launch {
      ensureProfileJob.join()
      val res = repository.syncGarageProgression(settings)
      if (res.isSuccess) {
        lastSyncedGarageKey = key
      }
    }
  }

  fun handleMatchEnded(rawJson: String) {
    val lobby = currentLobby.value ?: return
    try {
      val obj = JSONObject(rawJson)
      val victory = obj.optBoolean("victory", false)
      val placement = obj.optInt("placement", 25)
      val partsInstalled = obj.optInt("partsInstalled", 0)
      val callsign =
        (profileState.value as? UiState.Success)?.data?.callsign
          ?: defaultCallsign.ifBlank { "Driver" }

      viewModelScope.launch {
        ensureProfileJob.join()
        repository.recordMatchStats(
          victory = victory,
          placement = placement,
          partsInstalled = partsInstalled,
        )
        if (victory) {
          repository.finishLobbyMatch(
            lobbyId = lobby.id,
            winnerId = currentUserId,
            winnerCallsign = callsign,
          )
        }
      }
    } catch (e: Exception) {
      Log.w(TAG, "Malformed match end payload: ${e.message}")
    }
  }

  private companion object {
    const val TAG = "LobbyVM"
    const val STOP_TIMEOUT_MILLIS = 5000L
  }
}
