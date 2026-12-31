package com.mindoblivion.deadlinedrive

import com.mindoblivion.deadlinedrive.data.DEFAULT_UNLOCKED_VEHICLES
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.UserProfile
import com.mindoblivion.deadlinedrive.data.VEHICLE_ROSTER
import com.mindoblivion.deadlinedrive.data.sanitizeFiniteDouble
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RustbeltGameLogicTest {

  @Test
  fun vehicleRosterHasAtLeastEightUniqueVehicles() {
    assertTrue("Expected >= 8 vehicles", VEHICLE_ROSTER.size >= 8)
    val ids = VEHICLE_ROSTER.map { it.id }.toSet()
    assertEquals("Vehicle IDs must be unique", VEHICLE_ROSTER.size, ids.size)
    assertTrue(VEHICLE_ROSTER.all { it.unlockCost >= 0 })
  }

  @Test
  fun defaultUnlockedVehiclesExistInRoster() {
    val rosterIds = VEHICLE_ROSTER.map { it.id }.toSet()
    assertTrue(DEFAULT_UNLOCKED_VEHICLES.size >= 4)
    DEFAULT_UNLOCKED_VEHICLES.forEach { id ->
      assertTrue("Default unlocked vehicle $id missing from roster", rosterIds.contains(id))
    }
  }

  @Test
  fun gameSettingsUnlockedCsvParsesCleanly() {
    val settings = GameSettings(
      unlockedVehiclesCsv = "starter_truck, ranger_raptor , , desert_buggy",
      selectedLivery = "baja_orange",
      selectedRimStyle = "bronze_beadlock",
      selectedTrack = "monsoon_salt_flats",
    )
    assertEquals(setOf("starter_truck", "ranger_raptor", "desert_buggy"), settings.unlockedVehicleSet())
    assertEquals("baja_orange", settings.selectedLivery)
    assertEquals("bronze_beadlock", settings.selectedRimStyle)
    assertEquals("monsoon_salt_flats", settings.selectedTrack)
  }

  @Test
  fun gameSettingsDefaultTrackAndScrapCreditsAreValid() {
    val defaults = GameSettings()
    assertEquals("highway_sprint", defaults.selectedTrack)
    assertEquals("stock", defaults.selectedLivery)
    assertEquals("stock_steel", defaults.selectedRimStyle)
    assertEquals("none", defaults.selectedDecal)
    assertEquals("balanced", defaults.tuningPreset)
    assertEquals("standard", defaults.activeDailyModifier)
    assertFalse(defaults.onboardingCompleted)
    assertTrue(defaults.scrapCredits >= 200)
    assertTrue(defaults.pixelRatioCap in 1.0f..1.5f)
    assertTrue(defaults.controlOpacity in 0.55f..1.0f)
    assertTrue(defaults.cameraFovOffset in -6..10)
  }

  @Test
  fun dailyChallengeRotatesAcrossAllFourBiomesAndModifiers() {
    val d0 = GameSettings.dailyChallengeFor(0L)
    val d1 = GameSettings.dailyChallengeFor(1L)
    val d2 = GameSettings.dailyChallengeFor(2L)
    val d3 = GameSettings.dailyChallengeFor(3L)
    assertEquals(
      setOf("highway_sprint", "canyon_night", "monsoon_salt_flats", "red_mesa_dusk"),
      setOf(d0.trackId, d1.trackId, d2.trackId, d3.trackId),
    )
    assertEquals(
      setOf("standard", "no_nitro", "monsoon"),
      setOf(d0.modifier, d1.modifier, d2.modifier),
    )
    assertTrue(d0.targetSeconds > 60 && d0.rewardScrap >= 100)
    assertEquals(d0.trackId, GameSettings.dailyChallengeFor(4L).trackId)
  }

  @Test
  fun bestTimeForTrackReturnsMatchingBiomeRecord() {
    val settings = GameSettings(
      selectedTrack = "canyon_night",
      bestTimeHighwaySec = 112,
      bestTimeCanyonSec = 128,
      bestTimeMonsoonSec = 145,
      bestTimeRedMesaSec = 132,
    )
    assertEquals(128, settings.bestTimeForTrack())
    assertEquals(112, settings.bestTimeForTrack("highway_sprint"))
    assertEquals(145, settings.bestTimeForTrack("monsoon_salt_flats"))
    assertEquals(132, settings.bestTimeForTrack("red_mesa_dusk"))
    assertEquals(112, settings.bestTimeForTrack("unknown_biome"))
  }

  @Test
  fun mergeWithCloudProfileUnionsUnlocksAndPreservesLocalOverrides() {
    val local = GameSettings(
      scrapCredits = 420,
      unlockedVehiclesCsv = "starter_truck,ranger_raptor,desert_buggy",
      selectedLivery = "baja_orange",
      selectedRimStyle = "stock_steel",
      selectedDecal = "none",
      tuningPreset = "baja_soft",
    )
    val cloud = UserProfile(
      scrapCredits = 650L,
      unlockedVehiclesCsv = "starter_truck,cargo_van",
      selectedLivery = "rescue_teal",
      selectedRimStyle = "bronze_beadlock",
      selectedDecal = "hazard_band",
      tuningPreset = "highway_stiff",
    )
    val merged = local.mergeWithCloudProfile(cloud)
    assertEquals(650, merged.scrapCredits)
    assertEquals(
      setOf("starter_truck", "ranger_raptor", "desert_buggy", "cargo_van"),
      merged.unlockedVehicleSet(),
    )
    // Non-default local selections preserved
    assertEquals("baja_orange", merged.selectedLivery)
    assertEquals("baja_soft", merged.tuningPreset)
    // Default local selections hydrated from cloud
    assertEquals("bronze_beadlock", merged.selectedRimStyle)
    assertEquals("hazard_band", merged.selectedDecal)
  }

  @Test
  fun sanitizeFiniteDoubleGuardsNaNAndClampsBounds() {
    assertEquals(0.0, sanitizeFiniteDouble(Double.NaN, -2350.0, 2350.0, 0.0), 0.0001)
    assertEquals(0.0, sanitizeFiniteDouble(Double.POSITIVE_INFINITY, -2350.0, 2350.0, 0.0), 0.0001)
    assertEquals(-100.0, sanitizeFiniteDouble(Double.NEGATIVE_INFINITY, -100.0, 300.0, -500.0), 0.0001)
    assertEquals(2350.0, sanitizeFiniteDouble(2450.5, -2350.0, 2350.0, 0.0), 0.0001)
    assertEquals(-2350.0, sanitizeFiniteDouble(-2450.5, -2350.0, 2350.0, 0.0), 0.0001)
    assertEquals(42.5, sanitizeFiniteDouble(42.5, -2350.0, 2350.0, 0.0), 0.0001)
  }

  @Test
  fun matchLobbyDefaultsTo25MaxPlayers() {
    val lobby = com.mindoblivion.deadlinedrive.data.MatchLobby(id = "rb_test", lobbyName = "Dustfall")
    assertEquals(25L, lobby.maxPlayers)
  }
}
