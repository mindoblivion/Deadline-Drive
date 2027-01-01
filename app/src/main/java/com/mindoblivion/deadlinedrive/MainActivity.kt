package com.mindoblivion.deadlinedrive

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.credentials.CredentialManager
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.mindoblivion.deadlinedrive.auth.deleteCurrentAccount
import com.mindoblivion.deadlinedrive.auth.signOut
import com.mindoblivion.deadlinedrive.data.Callsigns
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.GameSettingsRepository
import com.mindoblivion.deadlinedrive.data.MatchLobby
import com.mindoblivion.deadlinedrive.data.RustbeltRepository
import com.mindoblivion.deadlinedrive.data.UiState
import com.mindoblivion.deadlinedrive.store.StorePlatform
import com.mindoblivion.deadlinedrive.ui.AuthScreen
import com.mindoblivion.deadlinedrive.ui.GameWebViewScreen
import com.mindoblivion.deadlinedrive.ui.LoadingScreen
import com.mindoblivion.deadlinedrive.ui.LobbyScreen
import com.mindoblivion.deadlinedrive.ui.LobbyViewModel
import com.mindoblivion.deadlinedrive.ui.LocalModeHost
import com.mindoblivion.deadlinedrive.ui.SettingsScreen
import com.mindoblivion.deadlinedrive.ui.TitleScreen
import com.mindoblivion.deadlinedrive.ui.VehicleShowroomScreen
import com.mindoblivion.deadlinedrive.ui.theme.RustbeltTheme
import org.json.JSONObject
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch

internal fun FirebaseAuth.authStateFlow(): Flow<FirebaseUser?> = callbackFlow {
  val listener = FirebaseAuth.AuthStateListener { auth -> trySend(auth.currentUser) }
  addAuthStateListener(listener)
  awaitClose { removeAuthStateListener(listener) }
}

private enum class AppDestination {
  TITLE,
  LOBBY,
  SHOWROOM,
  SETTINGS,
  LOADING_PREVIEW,
}

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent { RustbeltTheme { AppNavigation() } }
  }
}

@Composable
fun AppNavigation(auth: FirebaseAuth? = null) {
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val storeInfo = remember(context) { StorePlatform.detect(context) }
  val activeAuth =
    remember(auth, storeInfo.supportsGoogleSignIn) {
      auth ?: if (storeInfo.supportsGoogleSignIn) runCatching { Firebase.auth }.getOrNull() else null
    }
  val settingsRepo = remember(context) { GameSettingsRepository(context.applicationContext) }
  val settings by settingsRepo.settingsFlow.collectAsStateWithLifecycle(initialValue = GameSettings())

  val updateSettingsGlobal: (GameSettings) -> Unit = { next ->
    scope.launch { settingsRepo.save(next) }
  }
  val resetSettingsGlobal: () -> Unit = {
    scope.launch { settingsRepo.resetDefaults() }
  }
  var soloQuickRaceLobby by remember { mutableStateOf<MatchLobby?>(null) }

  val awardScrapFromMatch: (String) -> Unit = { jsonStr ->
    runCatching {
      val obj = JSONObject(jsonStr)
      val victory = obj.optBoolean("victory", false)
      val placement = obj.optInt("placement", 25)
      val parts = obj.optInt("partsInstalled", 0)
      val kills = obj.optInt("takedowns", 0)
      val placeBonus = when (placement) {
        1 -> 200
        2 -> 130
        3 -> 90
        else -> 40
      }
      val earned = 60 + placeBonus + parts * 20 + kills * 35
      val elapsedSec = obj.optInt("elapsedSeconds", 0)
      val reason = obj.optString("reason", "")
      val isExtracted = reason == "extracted" && elapsedSec > 0
      val nextHighway =
        if (isExtracted && settings.selectedTrack == "highway_sprint" &&
          (settings.bestTimeHighwaySec == 0 || elapsedSec < settings.bestTimeHighwaySec)
        ) elapsedSec else settings.bestTimeHighwaySec
      val nextCanyon =
        if (isExtracted && settings.selectedTrack == "canyon_night" &&
          (settings.bestTimeCanyonSec == 0 || elapsedSec < settings.bestTimeCanyonSec)
        ) elapsedSec else settings.bestTimeCanyonSec
      val nextMonsoon =
        if (isExtracted && settings.selectedTrack == "monsoon_salt_flats" &&
          (settings.bestTimeMonsoonSec == 0 || elapsedSec < settings.bestTimeMonsoonSec)
        ) elapsedSec else settings.bestTimeMonsoonSec
      val nextRedMesa =
        if (isExtracted && settings.selectedTrack == "red_mesa_dusk" &&
          (settings.bestTimeRedMesaSec == 0 || elapsedSec < settings.bestTimeRedMesaSec)
        ) elapsedSec else settings.bestTimeRedMesaSec
      val todayChallenge = GameSettings.dailyChallengeFor(System.currentTimeMillis() / 86_400_000L)
      val beatDaily =
        isExtracted &&
          settings.selectedTrack == todayChallenge.trackId &&
          elapsedSec <= todayChallenge.targetSeconds &&
          settings.dailyChallengeCompletedDate != todayChallenge.dateKey
      val dailyBonus = if (beatDaily) todayChallenge.rewardScrap else 0
      updateSettingsGlobal(
        settings.copy(
          scrapCredits = settings.scrapCredits + earned + dailyBonus,
          soloMatches = settings.soloMatches + 1,
          soloWins = settings.soloWins + (if (victory) 1 else 0),
          bestTimeHighwaySec = nextHighway,
          bestTimeCanyonSec = nextCanyon,
          bestTimeMonsoonSec = nextMonsoon,
          bestTimeRedMesaSec = nextRedMesa,
          dailyChallengeCompletedDate =
            if (beatDaily) todayChallenge.dateKey else settings.dailyChallengeCompletedDate,
        )
      )
    }
  }

  // Guests get a random generated callsign for this session; never a real name.
  val guestCallsign = remember { Callsigns.random() }
  val activeSolo = soloQuickRaceLobby
  if (activeSolo != null) {
    GameWebViewScreen(
      lobby = activeSolo,
      currentUserId = activeAuth?.currentUser?.uid ?: "solo_driver",
      callsign = activeAuth?.currentUser?.uid?.let(Callsigns::forSeed) ?: guestCallsign,
      remotePlayers = emptyList(),
      settings = settings,
      onUpdateSettings = updateSettingsGlobal,
      onResetSettings = resetSettingsGlobal,
      onSendPlayerState = {},
      onMatchEnded = awardScrapFromMatch,
      onLeaveMatch = { soloQuickRaceLobby = null },
    )
    return
  }

  // Amazon Appstore / no-GMS / builds without Firebase config run full local mode with zero login wall.
  if (activeAuth == null || !storeInfo.supportsGoogleSignIn) {
    LocalModeHost(
      settings = settings,
      storeInfo = storeInfo,
      onUpdateSettings = updateSettingsGlobal,
      onResetSettings = resetSettingsGlobal,
      onStartRace = { soloQuickRaceLobby = it },
      onReturnToSignIn = null,
    )
    return
  }

  var offlineGarageSelected by remember { mutableStateOf(false) }
  val currentUser by
    activeAuth.authStateFlow().collectAsStateWithLifecycle(initialValue = activeAuth.currentUser)
  val user = currentUser
  if (user == null) {
    if (offlineGarageSelected) {
      LocalModeHost(
        settings = settings,
        storeInfo = storeInfo,
        onUpdateSettings = updateSettingsGlobal,
        onResetSettings = resetSettingsGlobal,
        onStartRace = { soloQuickRaceLobby = it },
        onReturnToSignIn = { offlineGarageSelected = false },
      )
    } else {
      AuthScreen(
        onAuthSuccess = { offlineGarageSelected = false },
        onQuickRace = {
          val seed = System.currentTimeMillis() % 900000L + 100000L
          soloQuickRaceLobby =
            MatchLobby(
              id = "solo_$seed",
              lobbyName = "Solo Quick Race",
              status = "racing",
              seed = seed,
              playerCount = 1L,
            )
        },
        onEnterOfflineGarage = { offlineGarageSelected = true },
      )
    }
  } else {
    val uid = user.uid
    // Privacy: the Google display name is never used as a callsign. A stable generated one
    // ("Dust-0412") is the default; the display name is only used to migrate old profiles off it.
    val defaultCallsign = remember(uid) { Callsigns.forSeed(uid) }
    val googleDisplayName = user.displayName
    key(uid) {
      val lobbyViewModel: LobbyViewModel =
        viewModel(
          key = uid,
          factory =
            viewModelFactory {
              initializer {
                val app =
                  checkNotNull(this[APPLICATION_KEY]) {
                    "APPLICATION_KEY missing from CreationExtras"
                  }
                val databaseId = app.getString(R.string.firestore_database_id)
                val db = FirebaseFirestore.getInstance(databaseId)
                LobbyViewModel(
                  repository = RustbeltRepository(db),
                  currentUserId = uid,
                  defaultCallsign = defaultCallsign,
                  legacyDisplayName = googleDisplayName,
                )
              }
            },
        )

      val credentialManager = remember(context) { CredentialManager.create(context) }
      val profileState by lobbyViewModel.profileState.collectAsStateWithLifecycle()
      val currentLobby by lobbyViewModel.currentLobby.collectAsStateWithLifecycle()
      val profile = (profileState as? UiState.Success)?.data

      var destination by remember { mutableStateOf(AppDestination.TITLE) }
      var returnDestination by remember { mutableStateOf(AppDestination.TITLE) }
      var showroomVehicleId by remember { mutableStateOf("ranger_raptor") }

      // If user is in an active or staging cloud lobby, route directly into LobbyScreen
      val hasLiveLobby = currentLobby != null

      val updateSettings: (GameSettings) -> Unit = { next ->
        scope.launch { settingsRepo.save(next) }
        lobbyViewModel.syncGarage(next)
      }
      val resetSettings: () -> Unit = {
        scope.launch { settingsRepo.resetDefaults() }
      }

      // Bidirectional cloud garage hydration: merge once per signed-in session without clobbering offline edits
      var hydratedCloudForUid by remember { mutableStateOf("") }
      LaunchedEffect(uid, profile != null) {
        if (profile != null && hydratedCloudForUid != uid) {
          hydratedCloudForUid = uid
          val merged = settings.mergeWithCloudProfile(profile)
          if (merged != settings) {
            settingsRepo.save(merged)
          }
        }
      }

      // Push merged/solo/showroom garage changes up to Firestore once profile hydration is done
      LaunchedEffect(
        hydratedCloudForUid,
        profile != null,
        settings.scrapCredits,
        settings.unlockedVehiclesCsv,
        settings.selectedLivery,
        settings.selectedRimStyle,
        settings.selectedDecal,
        settings.tuningPreset,
      ) {
        if (hydratedCloudForUid == uid && profile != null) {
          lobbyViewModel.syncGarage(settings)
        }
      }

      if (hasLiveLobby && destination != AppDestination.SETTINGS) {
        LobbyScreen(
          viewModel = lobbyViewModel,
          settings = settings,
          onUpdateSettings = updateSettings,
          onResetSettings = resetSettings,
          onOpenSettings = {
            returnDestination = AppDestination.LOBBY
            destination = AppDestination.SETTINGS
          },
          onOpenShowroom = { vehicleId ->
            showroomVehicleId = vehicleId
            returnDestination = AppDestination.LOBBY
            destination = AppDestination.SHOWROOM
          },
          onBackToTitle = { destination = AppDestination.TITLE },
        )
      } else {
        when (destination) {
        AppDestination.TITLE -> {
          val todayChallenge = GameSettings.dailyChallengeFor(System.currentTimeMillis() / 86_400_000L)
          TitleScreen(
            profile = profile,
            fallbackCallsign = defaultCallsign,
            scrapCredits = settings.scrapCredits,
            dailyChallengeLabel = todayChallenge.label,
            dailyModifierLabel = todayChallenge.modifierLabel,
            dailyTargetSec = todayChallenge.targetSeconds,
            dailyRewardScrap = todayChallenge.rewardScrap,
            dailyCompleted = settings.dailyChallengeCompletedDate == todayChallenge.dateKey,
            onStartDailyChallenge = {
              updateSettingsGlobal(
                settings.copy(
                  selectedTrack = todayChallenge.trackId,
                  activeDailyModifier = todayChallenge.modifier,
                )
              )
              val seed = System.currentTimeMillis() % 900000L + 100000L
              soloQuickRaceLobby =
                MatchLobby(
                  id = "daily_${todayChallenge.dateKey}",
                  lobbyName = "Daily Trial: ${todayChallenge.label}",
                  status = "racing",
                  seed = seed,
                  playerCount = 1L,
                )
            },
            onQuickRace = {
              if (settings.activeDailyModifier != "standard") {
                updateSettingsGlobal(settings.copy(activeDailyModifier = "standard"))
              }
              val seed = System.currentTimeMillis() % 900000L + 100000L
              soloQuickRaceLobby =
                MatchLobby(
                  id = "solo_$seed",
                  lobbyName = "Solo Quick Race",
                  status = "racing",
                  seed = seed,
                  playerCount = 1L,
                )
            },
            onEnterLobby = { destination = AppDestination.LOBBY },
            onOpenShowroom = {
              showroomVehicleId = profile?.preferredChassis ?: settings.preferredChassis
              returnDestination = AppDestination.TITLE
              destination = AppDestination.SHOWROOM
            },
            onOpenSettings = {
              returnDestination = AppDestination.TITLE
              destination = AppDestination.SETTINGS
            },
            onPreviewLoading = {
              returnDestination = AppDestination.TITLE
              destination = AppDestination.LOADING_PREVIEW
            },
            onSignOut = { signOut(credentialManager, scope) },
            showCloudLobbyButton = storeInfo.supportsCloudLobbies,
            showSignOutButton = true,
            editionLabel = storeInfo.editionBadge,
            localMatchesPlayed = settings.soloMatches,
            localWins = settings.soloWins,
          )
        }

        AppDestination.LOBBY -> {
          LobbyScreen(
            viewModel = lobbyViewModel,
            settings = settings,
            onUpdateSettings = updateSettings,
            onResetSettings = resetSettings,
            onOpenSettings = {
              returnDestination = AppDestination.LOBBY
              destination = AppDestination.SETTINGS
            },
            onOpenShowroom = { vehicleId ->
              showroomVehicleId = vehicleId
              returnDestination = AppDestination.LOBBY
              destination = AppDestination.SHOWROOM
            },
            onBackToTitle = { destination = AppDestination.TITLE },
          )
        }

        AppDestination.SHOWROOM -> {
          VehicleShowroomScreen(
            settings = settings,
            initialVehicleId = showroomVehicleId,
            onUpdateSettings = updateSettings,
            onSelectPreferredVehicle = { chosenId ->
              updateSettings(settings.copy(preferredChassis = chosenId))
              lobbyViewModel.updateDriverPreferences(
                profile?.callsign ?: defaultCallsign,
                chosenId,
              )
              destination = returnDestination
            },
            onClose = { destination = returnDestination },
          )
        }

        AppDestination.SETTINGS -> {
          SettingsScreen(
            settings = settings,
            onUpdateSettings = updateSettings,
            onResetDefaults = resetSettings,
            onClose = { destination = returnDestination },
            onPreviewLoadingScreen = {
              destination = AppDestination.LOADING_PREVIEW
            },
            onDeleteAccount = { onError ->
              deleteCurrentAccount(
                context = context,
                credentialManager = credentialManager,
                scope = scope,
                onSuccess = {
                  scope.launch { settingsRepo.resetDefaults() }
                  destination = AppDestination.TITLE
                },
                onError = onError,
              )
            },
          )
        }

        AppDestination.LOADING_PREVIEW -> {
          BackHandler { destination = returnDestination }
          var demoProgress by remember { mutableFloatStateOf(0.12f) }
          LaunchedEffect(Unit) {
            while (true) {
              demoProgress = if (demoProgress >= 0.99f) 0.12f else (demoProgress + 0.03f)
              delay(90L)
            }
          }
          LoadingScreen(
            progress = demoProgress,
            isPreviewMode = true,
            onClosePreview = { destination = returnDestination },
          )
        }
        }
      }
    }
  }
}
