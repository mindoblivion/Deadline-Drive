package com.mindoblivion.deadlinedrive.ui

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.MatchLobby
import com.mindoblivion.deadlinedrive.store.StoreInfo
import kotlinx.coroutines.delay

private enum class LocalDestination {
  TITLE,
  SHOWROOM,
  SETTINGS,
  LOADING_PREVIEW,
}

/**
 * Full offline-first navigation host used on Amazon Appstore / Fire OS builds, devices without
 * Google Play Services, and Google Play users who choose to play in the local garage without
 * signing into a Google account. Never instantiates Firebase Auth or Firestore.
 */
@Composable
fun LocalModeHost(
  settings: GameSettings,
  storeInfo: StoreInfo,
  onUpdateSettings: (GameSettings) -> Unit,
  onResetSettings: () -> Unit,
  onStartRace: (MatchLobby) -> Unit,
  onReturnToSignIn: (() -> Unit)? = null,
) {
  var destination by remember { mutableStateOf(LocalDestination.TITLE) }

  when (destination) {
    LocalDestination.TITLE -> {
      val todayChallenge = GameSettings.dailyChallengeFor(System.currentTimeMillis() / 86_400_000L)
      TitleScreen(
        profile = null,
        fallbackCallsign = "Driver",
        scrapCredits = settings.scrapCredits,
        dailyChallengeLabel = todayChallenge.label,
        dailyModifierLabel = todayChallenge.modifierLabel,
        dailyTargetSec = todayChallenge.targetSeconds,
        dailyRewardScrap = todayChallenge.rewardScrap,
        dailyCompleted = settings.dailyChallengeCompletedDate == todayChallenge.dateKey,
        showCloudLobbyButton = false,
        showSignOutButton = onReturnToSignIn != null,
        editionLabel = storeInfo.editionBadge,
        localMatchesPlayed = settings.soloMatches,
        localWins = settings.soloWins,
        onStartDailyChallenge = {
          onUpdateSettings(
            settings.copy(
              selectedTrack = todayChallenge.trackId,
              activeDailyModifier = todayChallenge.modifier,
            )
          )
          val seed = System.currentTimeMillis() % 900000L + 100000L
          onStartRace(
            MatchLobby(
              id = "daily_${todayChallenge.dateKey}",
              lobbyName = "Daily Trial: ${todayChallenge.label}",
              status = "racing",
              seed = seed,
              playerCount = 1L,
            )
          )
        },
        onQuickRace = {
          if (settings.activeDailyModifier != "standard") {
            onUpdateSettings(settings.copy(activeDailyModifier = "standard"))
          }
          val seed = System.currentTimeMillis() % 900000L + 100000L
          onStartRace(
            MatchLobby(
              id = "solo_$seed",
              lobbyName = "Solo Quick Race",
              status = "racing",
              seed = seed,
              playerCount = 1L,
            )
          )
        },
        onEnterLobby = {},
        onOpenShowroom = { destination = LocalDestination.SHOWROOM },
        onOpenSettings = { destination = LocalDestination.SETTINGS },
        onPreviewLoading = { destination = LocalDestination.LOADING_PREVIEW },
        onSignOut = { onReturnToSignIn?.invoke() },
      )
    }

    LocalDestination.SHOWROOM -> {
      VehicleShowroomScreen(
        settings = settings,
        initialVehicleId = settings.preferredChassis,
        onUpdateSettings = onUpdateSettings,
        onSelectPreferredVehicle = { chosenId ->
          onUpdateSettings(settings.copy(preferredChassis = chosenId))
          destination = LocalDestination.TITLE
        },
        onClose = { destination = LocalDestination.TITLE },
      )
    }

    LocalDestination.SETTINGS -> {
      SettingsScreen(
        settings = settings,
        onUpdateSettings = onUpdateSettings,
        onResetDefaults = onResetSettings,
        onClose = { destination = LocalDestination.TITLE },
        onPreviewLoadingScreen = { destination = LocalDestination.LOADING_PREVIEW },
        onDeleteAccount = null,
        onResetLocalGarage = onResetSettings,
      )
    }

    LocalDestination.LOADING_PREVIEW -> {
      BackHandler { destination = LocalDestination.TITLE }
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
        onClosePreview = { destination = LocalDestination.TITLE },
      )
    }
  }
}
