package com.mindoblivion.deadlinedrive.store

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import com.mindoblivion.deadlinedrive.ui.TitleScreen
import com.mindoblivion.deadlinedrive.ui.theme.RustbeltTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

class StorePlatformTest {

  @Test
  fun amazonBuildOverrideDisablesGoogleSignInEvenWithGms() {
    val info =
      StorePlatform.resolveStoreInfo(
        buildTarget = "amazon",
        installerPackage = StorePlatform.GOOGLE_PLAY_PACKAGE,
        manufacturer = "Google",
        hasGooglePlayServices = true,
      )
    assertEquals(StoreTarget.AMAZON, info.target)
    assertFalse(info.supportsGoogleSignIn)
    assertFalse(info.supportsCloudLobbies)
    assertEquals("AMAZON", info.editionBadge)
    assertEquals("Amazon Appstore", info.storeLabel)
  }

  @Test
  fun googleBuildOverrideRespectsGmsAvailability() {
    val withGms =
      StorePlatform.resolveStoreInfo(
        buildTarget = "google",
        installerPackage = null,
        manufacturer = "Samsung",
        hasGooglePlayServices = true,
      )
    assertEquals(StoreTarget.GOOGLE_PLAY, withGms.target)
    assertTrue(withGms.supportsGoogleSignIn)
    assertTrue(withGms.supportsCloudLobbies)

    val withoutGms =
      StorePlatform.resolveStoreInfo(
        buildTarget = "google",
        installerPackage = null,
        manufacturer = "Amazon",
        hasGooglePlayServices = false,
      )
    assertEquals(StoreTarget.GOOGLE_PLAY, withoutGms.target)
    assertFalse(withoutGms.supportsGoogleSignIn)
    assertFalse(withoutGms.supportsCloudLobbies)
  }

  @Test
  fun autoDetectsAmazonAppstoreInstallerAndFireDevices() {
    val fromInstaller =
      StorePlatform.resolveStoreInfo(
        buildTarget = "auto",
        installerPackage = StorePlatform.AMAZON_APPSTORE_PACKAGE,
        manufacturer = "Amazon",
        hasGooglePlayServices = false,
      )
    assertEquals(StoreTarget.AMAZON, fromInstaller.target)
    assertTrue(fromInstaller.isAmazonDevice)
    assertFalse(fromInstaller.supportsGoogleSignIn)

    val fromManufacturerNoGms =
      StorePlatform.resolveStoreInfo(
        buildTarget = "auto",
        installerPackage = null,
        manufacturer = "amazon",
        hasGooglePlayServices = false,
      )
    assertEquals(StoreTarget.AMAZON, fromManufacturerNoGms.target)
    assertFalse(fromManufacturerNoGms.supportsGoogleSignIn)
  }

  @Test
  fun autoDetectsGooglePlayAndOfflineSideload() {
    val play =
      StorePlatform.resolveStoreInfo(
        buildTarget = "auto",
        installerPackage = StorePlatform.GOOGLE_PLAY_PACKAGE,
        manufacturer = "Google",
        hasGooglePlayServices = true,
      )
    assertEquals(StoreTarget.GOOGLE_PLAY, play.target)
    assertTrue(play.supportsGoogleSignIn)
    assertEquals("PLAY", play.editionBadge)

    val sideloadNoGms =
      StorePlatform.resolveStoreInfo(
        buildTarget = "auto",
        installerPackage = null,
        manufacturer = "Generic",
        hasGooglePlayServices = false,
      )
    assertEquals(StoreTarget.OTHER, sideloadNoGms.target)
    assertFalse(sideloadNoGms.supportsGoogleSignIn)
    assertEquals("OFFLINE", sideloadNoGms.editionBadge)
  }

  @Test
  fun vehicleRosterHasNoThirdPartyBrandTrademarks() {
    val bannedTerms = listOf("ford", "subaru", "porsche", "dodge", "toyota", "hilux", "raptor", "bronco", "challenger", "dakar", "wrx", "fox", "dana", "fia")
    com.mindoblivion.deadlinedrive.data.VEHICLE_ROSTER.forEach { vehicle ->
      val text = "${vehicle.name} ${vehicle.realBasis} ${vehicle.drivetrain} ${vehicle.summary}".lowercase()
      bannedTerms.forEach { term ->
        assertFalse(
          "Found trademarked term '$term' in user-facing copy for ${vehicle.id}: $text",
          Regex("\\b${Regex.escape(term)}\\b").containsMatchIn(text),
        )
      }
    }
  }

  @Test
  fun gameSettingsPersistsPreferredChassisDefault() {
    val defaults = com.mindoblivion.deadlinedrive.data.GameSettings()
    assertEquals("ranger_raptor", defaults.preferredChassis)
    assertEquals("desert_buggy", defaults.copy(preferredChassis = "desert_buggy").preferredChassis)
  }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AmazonTitleScreenTest {

  @get:Rule val composeTestRule = createComposeRule()

  @Test
  fun amazonTitleScreenHidesCloudControlsAndShowsEditionAndLocalStats() {
    composeTestRule.setContent {
      RustbeltTheme {
        TitleScreen(
          profile = null,
          fallbackCallsign = "Driver",
          scrapCredits = 420,
          showCloudLobbyButton = false,
          showSignOutButton = false,
          editionLabel = "AMAZON",
          localMatchesPlayed = 7,
          localWins = 3,
          onEnterLobby = {},
          onOpenShowroom = {},
          onOpenSettings = {},
          onPreviewLoading = {},
          onSignOut = {},
        )
      }
    }

    composeTestRule.waitForIdle()
    composeTestRule.onAllNodesWithTag("title_enter_lobby_button").assertCountEquals(0)
    composeTestRule.onAllNodesWithTag("title_sign_out_button").assertCountEquals(0)
    composeTestRule.onNodeWithTag("title_quick_race_button").performScrollTo().assertIsDisplayed()
    composeTestRule.onNodeWithTag("title_showroom_button").performScrollTo().assertIsDisplayed()
    composeTestRule.onNodeWithText("v1.0.0  •  SEASON 01 : DUSTFALL  •  AMAZON").performScrollTo().assertIsDisplayed()
  }

  @Test
  fun settingsHudShowsPrivacyPolicyAndLocalResetCard() {
    composeTestRule.setContent {
      RustbeltTheme {
        com.mindoblivion.deadlinedrive.ui.SettingsScreen(
          settings = com.mindoblivion.deadlinedrive.data.GameSettings(),
          onUpdateSettings = {},
          onResetDefaults = {},
          onClose = {},
          onDeleteAccount = null,
          onResetLocalGarage = {},
        )
      }
    }

    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithTag("settings_tab_hud").performClick()
    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithTag("settings_list").performScrollToNode(hasTestTag("settings_privacy_policy_button"))
    composeTestRule.onNodeWithTag("settings_privacy_policy_button").assertIsDisplayed().performClick()
    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithText("Deadline Drive Privacy Summary").assertIsDisplayed()
  }
}
