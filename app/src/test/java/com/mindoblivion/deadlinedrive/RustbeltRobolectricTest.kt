package com.mindoblivion.deadlinedrive

import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import com.mindoblivion.deadlinedrive.ui.TitleScreen
import com.mindoblivion.deadlinedrive.ui.theme.RustbeltTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class RustbeltRobolectricTest {

  @get:Rule val composeTestRule = createComposeRule()

  @Test
  fun appNameResourceMatchesDeadlineDrive() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    assertEquals("Deadline Drive", context.getString(R.string.app_name))
  }

  @Test
  fun titleScreenShowsDailyTrialAndTriggersQuickRace() {
    var quickRaceStarted = false
    var dailyStarted = false

    composeTestRule.setContent {
      RustbeltTheme {
        TitleScreen(
          profile = null,
          fallbackCallsign = "Tester",
          scrapCredits = 300,
          dailyChallengeLabel = "CANYON NIGHT",
          dailyTargetSec = 135,
          dailyRewardScrap = 175,
          dailyCompleted = false,
          onStartDailyChallenge = { dailyStarted = true },
          onQuickRace = { quickRaceStarted = true },
          onEnterLobby = {},
          onOpenShowroom = {},
          onOpenSettings = {},
          onPreviewLoading = {},
          onSignOut = {},
        )
      }
    }

    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithTag("title_daily_challenge_card").performScrollTo().assertIsDisplayed().performClick()
    assertTrue("Expected Daily Time Trial click callback", dailyStarted)

    composeTestRule.onNodeWithTag("title_quick_race_button").performScrollTo().assertIsDisplayed().performClick()
    assertTrue("Expected Quick Race click callback", quickRaceStarted)
  }

  @Test
  fun titleScreenOpensBlueprintsModalAndSwitchesSheets() {
    composeTestRule.setContent {
      RustbeltTheme {
        TitleScreen(
          profile = null,
          fallbackCallsign = "Tester",
          onEnterLobby = {},
          onOpenShowroom = {},
          onOpenSettings = {},
          onPreviewLoading = {},
          onSignOut = {},
        )
      }
    }

    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithTag("title_blueprints_button").performScrollTo().assertIsDisplayed().performClick()
    composeTestRule.waitForIdle()
    composeTestRule.onNodeWithTag("blueprint_tab_2").assertIsDisplayed().performClick()
    composeTestRule.onNodeWithTag("blueprint_close_button").assertIsDisplayed().performClick()
  }
}
