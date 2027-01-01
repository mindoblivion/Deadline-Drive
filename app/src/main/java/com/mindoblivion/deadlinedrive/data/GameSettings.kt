package com.mindoblivion.deadlinedrive.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import org.json.JSONObject

private val Context.gameSettingsDataStore by preferencesDataStore(name = "rustbelt_settings")

data class GameSettings(
  // Forza Horizon 4/5 Style Driving Assists & Controls
  val steeringMode: String = "normal", // "assisted" | "normal" | "simulation"
  val absEnabled: Boolean = true,
  val tcsEnabled: Boolean = true,
  val stmEnabled: Boolean = true,
  val steeringSensitivity: Float = 1.0f,
  val cameraSensitivity: Float = 1.0f,
  val steeringAssist: Float = 0.45f,
  val autoRecenterCamera: Boolean = true,
  val invertLookY: Boolean = false,
  val swapDrivingControls: Boolean = false,
  val hapticsEnabled: Boolean = true,

  // Video, Photorealism & Dynamic Weather
  val weatherMode: String = "dynamic", // "dynamic" | "clear" | "sunset" | "rain"
  val pixelRatioCap: Float = 1.35f, // 1.0f | 1.35f | 1.5f
  val drawDistanceMode: String = "far", // "near" | "standard" | "far"
  val particleQuality: String = "high", // "off" | "low" | "high"
  val targetFps: Int = 60, // 30 | 60
  val showFpsCounter: Boolean = false,
  val perfOverlay: Boolean = false, // QA/dev performance overlay (frame times, draw calls, heap)

  // Audio
  val masterVolume: Float = 0.85f,
  val engineVolume: Float = 0.80f,
  val sfxVolume: Float = 0.90f,
  val muteAll: Boolean = false,

  // HUD & Gameplay
  val speedUnit: String = "MPH", // "MPH" | "KMH"
  val largeMinimap: Boolean = false,
  val showMechanicalHints: Boolean = true,

  // Phase 4 Garage Progression & Liveries (persisted locally via DataStore)
  val scrapCredits: Int = 250,
  val unlockedVehiclesCsv: String = "starter_truck,ranger_raptor,bronco_raptor,wrx_rally",
  val selectedLivery: String = "stock", // "stock" | "baja_orange" | "desert_tan" | "stealth_slate" | "rescue_teal"
  val selectedRimStyle: String = "stock_steel", // "stock_steel" | "bronze_beadlock" | "gold_rally" | "stealth_black"
  val selectedDecal: String = "none", // "none" | "rally_stripe" | "hazard_band" | "door_badge"
  val tuningPreset: String = "balanced", // "balanced" | "baja_soft" | "highway_stiff"
  val selectedTrack: String = "highway_sprint", // "highway_sprint" | "canyon_night" | "monsoon_salt_flats" | "red_mesa_dusk"
  val preferredChassis: String = "ranger_raptor",
  val controlOpacity: Float = 0.92f, // 0.55f..1.0f
  val cameraFovOffset: Int = 0, // -6..+10
  val bestTimeHighwaySec: Int = 0,
  val bestTimeCanyonSec: Int = 0,
  val bestTimeMonsoonSec: Int = 0,
  val bestTimeRedMesaSec: Int = 0,
  val dailyChallengeCompletedDate: String = "",
  val activeDailyModifier: String = "standard", // "standard" | "no_nitro" | "monsoon"
  val onboardingCompleted: Boolean = false,
  val soloMatches: Int = 0,
  val soloWins: Int = 0,
) {
  data class DailyChallengeInfo(
    val dateKey: String,
    val trackId: String,
    val label: String,
    val modifier: String,
    val modifierLabel: String,
    val targetSeconds: Int,
    val rewardScrap: Int,
  )

  fun bestTimeForTrack(trackId: String = selectedTrack): Int =
    when (trackId) {
      "canyon_night" -> bestTimeCanyonSec
      "monsoon_salt_flats" -> bestTimeMonsoonSec
      "red_mesa_dusk" -> bestTimeRedMesaSec
      else -> bestTimeHighwaySec
    }

  /**
   * Bidirectional cloud hydration merge: keeps the higher Scrap balance, unions unlocked vehicles
   * across devices, and adopts cloud cosmetic selections only when local values are still default.
   */
  fun mergeWithCloudProfile(profile: UserProfile): GameSettings {
    val mergedUnlocked = (unlockedVehicleSet() + profile.unlockedVehicleSetFromCsv()).joinToString(",")
    return copy(
      scrapCredits = maxOf(scrapCredits, profile.scrapCredits.toInt().coerceIn(0, 1_000_000)),
      unlockedVehiclesCsv = mergedUnlocked.ifBlank { unlockedVehiclesCsv },
      selectedLivery = if (selectedLivery == "stock" && profile.selectedLivery.isNotBlank()) profile.selectedLivery else selectedLivery,
      selectedRimStyle = if (selectedRimStyle == "stock_steel" && profile.selectedRimStyle.isNotBlank()) profile.selectedRimStyle else selectedRimStyle,
      selectedDecal = if (selectedDecal == "none" && profile.selectedDecal.isNotBlank()) profile.selectedDecal else selectedDecal,
      tuningPreset = if (tuningPreset == "balanced" && profile.tuningPreset.isNotBlank()) profile.tuningPreset else tuningPreset,
    )
  }

  private fun UserProfile.unlockedVehicleSetFromCsv(): Set<String> =
    unlockedVehiclesCsv.split(",").map { it.trim() }.filter { it.isNotEmpty() }.toSet()

  companion object {
    fun dailyChallengeFor(epochDay: Long): DailyChallengeInfo {
      val slot = ((epochDay % 4L) + 4L) % 4L
      val modSlot = ((epochDay % 3L) + 3L) % 3L
      val (modId, modLabel) =
        when (modSlot.toInt()) {
          1 -> "no_nitro" to "NO NITRO"
          2 -> "monsoon" to "MONSOON"
          else -> "standard" to "STANDARD"
        }
      return when (slot.toInt()) {
        0 -> DailyChallengeInfo("d$epochDay", "highway_sprint", "HIGHWAY SPRINT", modId, modLabel, 125, 150)
        1 -> DailyChallengeInfo("d$epochDay", "canyon_night", "CANYON NIGHT", modId, modLabel, 135, 175)
        2 -> DailyChallengeInfo("d$epochDay", "monsoon_salt_flats", "MONSOON FLATS", modId, modLabel, 145, 200)
        else -> DailyChallengeInfo("d$epochDay", "red_mesa_dusk", "RED MESA DUSK", modId, modLabel, 130, 185)
      }
    }
  }

  fun unlockedVehicleSet(): Set<String> =
    unlockedVehiclesCsv.split(",").map { it.trim() }.filter { it.isNotEmpty() }.toSet()

  fun toJson(): JSONObject =
    JSONObject().apply {
      put("steeringMode", steeringMode)
      put("absEnabled", absEnabled)
      put("tcsEnabled", tcsEnabled)
      put("stmEnabled", stmEnabled)
      put("steeringSensitivity", steeringSensitivity.toDouble())
      put("cameraSensitivity", cameraSensitivity.toDouble())
      put("steeringAssist", steeringAssist.toDouble())
      put("autoRecenterCamera", autoRecenterCamera)
      put("invertLookY", invertLookY)
      put("swapDrivingControls", swapDrivingControls)
      put("hapticsEnabled", hapticsEnabled)
      put("weatherMode", weatherMode)
      put("pixelRatioCap", pixelRatioCap.toDouble().coerceIn(0.75, 1.5))
      put("drawDistanceMode", drawDistanceMode)
      put("particleQuality", particleQuality)
      put("targetFps", targetFps)
      put("showFpsCounter", showFpsCounter)
      put("perfOverlay", perfOverlay)
      put("masterVolume", masterVolume.toDouble())
      put("engineVolume", engineVolume.toDouble())
      put("sfxVolume", sfxVolume.toDouble())
      put("muteAll", muteAll)
      put("speedUnit", speedUnit)
      put("largeMinimap", largeMinimap)
      put("showMechanicalHints", showMechanicalHints)
      put("selectedLivery", selectedLivery)
      put("selectedRimStyle", selectedRimStyle)
      put("selectedDecal", selectedDecal)
      put("tuningPreset", tuningPreset)
      put("selectedTrack", selectedTrack)
      put("activeDailyModifier", activeDailyModifier)
      put("onboardingCompleted", onboardingCompleted)
      put("controlOpacity", controlOpacity.toDouble().coerceIn(0.55, 1.0))
      put("cameraFovOffset", cameraFovOffset.coerceIn(-6, 10))
    }
}

class GameSettingsRepository(private val context: Context) {
  private object Keys {
    val STEER_MODE = stringPreferencesKey("steer_mode")
    val ABS_ENABLED = booleanPreferencesKey("abs_enabled")
    val TCS_ENABLED = booleanPreferencesKey("tcs_enabled")
    val STM_ENABLED = booleanPreferencesKey("stm_enabled")
    val STEER_SENS = floatPreferencesKey("steer_sens")
    val CAM_SENS = floatPreferencesKey("cam_sens")
    val STEER_ASSIST = floatPreferencesKey("steer_assist")
    val AUTO_RECENTER = booleanPreferencesKey("auto_recenter")
    val INVERT_Y = booleanPreferencesKey("invert_y")
    val SWAP_CONTROLS = booleanPreferencesKey("swap_controls")
    val HAPTICS = booleanPreferencesKey("haptics")

    val WEATHER_MODE = stringPreferencesKey("weather_mode")
    val PIXEL_RATIO = floatPreferencesKey("pixel_ratio")
    val DRAW_DISTANCE = stringPreferencesKey("draw_distance")
    val PARTICLES = stringPreferencesKey("particles")
    val TARGET_FPS = intPreferencesKey("target_fps")
    val SHOW_FPS = booleanPreferencesKey("show_fps")
    val PERF_OVERLAY = booleanPreferencesKey("perf_overlay")

    val MASTER_VOL = floatPreferencesKey("master_vol")
    val ENGINE_VOL = floatPreferencesKey("engine_vol")
    val SFX_VOL = floatPreferencesKey("sfx_vol")
    val MUTE_ALL = booleanPreferencesKey("mute_all")

    val SPEED_UNIT = stringPreferencesKey("speed_unit")
    val LARGE_MINIMAP = booleanPreferencesKey("large_minimap")
    val SHOW_HINTS = booleanPreferencesKey("show_hints")

    val SCRAP_CREDITS = intPreferencesKey("scrap_credits")
    val UNLOCKED_VEHICLES = stringPreferencesKey("unlocked_vehicles")
    val SELECTED_LIVERY = stringPreferencesKey("selected_livery")
    val SELECTED_RIM_STYLE = stringPreferencesKey("selected_rim_style")
    val SELECTED_DECAL = stringPreferencesKey("selected_decal")
    val TUNING_PRESET = stringPreferencesKey("tuning_preset")
    val SELECTED_TRACK = stringPreferencesKey("selected_track")
    val PREFERRED_CHASSIS = stringPreferencesKey("preferred_chassis")
    val CONTROL_OPACITY = floatPreferencesKey("control_opacity")
    val CAM_FOV_OFFSET = intPreferencesKey("cam_fov_offset")
    val BEST_HIGHWAY = intPreferencesKey("best_time_highway")
    val BEST_CANYON = intPreferencesKey("best_time_canyon")
    val BEST_MONSOON = intPreferencesKey("best_time_monsoon")
    val BEST_RED_MESA = intPreferencesKey("best_time_red_mesa")
    val DAILY_DONE_DATE = stringPreferencesKey("daily_done_date")
    val DAILY_MODIFIER = stringPreferencesKey("daily_modifier")
    val ONBOARDING_DONE = booleanPreferencesKey("onboarding_done")
    val SOLO_MATCHES = intPreferencesKey("solo_matches")
    val SOLO_WINS = intPreferencesKey("solo_wins")
  }

  val settingsFlow: Flow<GameSettings> =
    context.gameSettingsDataStore.data.map { prefs ->
      GameSettings(
        steeringMode = prefs[Keys.STEER_MODE] ?: "normal",
        absEnabled = prefs[Keys.ABS_ENABLED] ?: true,
        tcsEnabled = prefs[Keys.TCS_ENABLED] ?: true,
        stmEnabled = prefs[Keys.STM_ENABLED] ?: true,
        steeringSensitivity = prefs[Keys.STEER_SENS] ?: 1.0f,
        cameraSensitivity = prefs[Keys.CAM_SENS] ?: 1.0f,
        steeringAssist = prefs[Keys.STEER_ASSIST] ?: 0.45f,
        autoRecenterCamera = prefs[Keys.AUTO_RECENTER] ?: true,
        invertLookY = prefs[Keys.INVERT_Y] ?: false,
        swapDrivingControls = prefs[Keys.SWAP_CONTROLS] ?: false,
        hapticsEnabled = prefs[Keys.HAPTICS] ?: true,
        weatherMode = prefs[Keys.WEATHER_MODE] ?: "dynamic",
        pixelRatioCap = (prefs[Keys.PIXEL_RATIO] ?: 1.35f).coerceIn(1.0f, 1.5f),
        drawDistanceMode = prefs[Keys.DRAW_DISTANCE] ?: "far",
        particleQuality = prefs[Keys.PARTICLES] ?: "high",
        targetFps = prefs[Keys.TARGET_FPS] ?: 60,
        showFpsCounter = prefs[Keys.SHOW_FPS] ?: false,
        perfOverlay = prefs[Keys.PERF_OVERLAY] ?: false,
        masterVolume = prefs[Keys.MASTER_VOL] ?: 0.85f,
        engineVolume = prefs[Keys.ENGINE_VOL] ?: 0.80f,
        sfxVolume = prefs[Keys.SFX_VOL] ?: 0.90f,
        muteAll = prefs[Keys.MUTE_ALL] ?: false,
        speedUnit = prefs[Keys.SPEED_UNIT] ?: "MPH",
        largeMinimap = prefs[Keys.LARGE_MINIMAP] ?: false,
        showMechanicalHints = prefs[Keys.SHOW_HINTS] ?: true,
        scrapCredits = prefs[Keys.SCRAP_CREDITS] ?: 250,
        unlockedVehiclesCsv =
          prefs[Keys.UNLOCKED_VEHICLES] ?: "starter_truck,ranger_raptor,bronco_raptor,wrx_rally",
        selectedLivery = prefs[Keys.SELECTED_LIVERY] ?: "stock",
        selectedRimStyle = prefs[Keys.SELECTED_RIM_STYLE] ?: "stock_steel",
        selectedDecal = prefs[Keys.SELECTED_DECAL] ?: "none",
        tuningPreset = prefs[Keys.TUNING_PRESET] ?: "balanced",
        selectedTrack = prefs[Keys.SELECTED_TRACK] ?: "highway_sprint",
        preferredChassis = prefs[Keys.PREFERRED_CHASSIS] ?: "ranger_raptor",
        controlOpacity = (prefs[Keys.CONTROL_OPACITY] ?: 0.92f).coerceIn(0.55f, 1.0f),
        cameraFovOffset = (prefs[Keys.CAM_FOV_OFFSET] ?: 0).coerceIn(-6, 10),
        bestTimeHighwaySec = prefs[Keys.BEST_HIGHWAY] ?: 0,
        bestTimeCanyonSec = prefs[Keys.BEST_CANYON] ?: 0,
        bestTimeMonsoonSec = prefs[Keys.BEST_MONSOON] ?: 0,
        bestTimeRedMesaSec = prefs[Keys.BEST_RED_MESA] ?: 0,
        dailyChallengeCompletedDate = prefs[Keys.DAILY_DONE_DATE] ?: "",
        activeDailyModifier = prefs[Keys.DAILY_MODIFIER] ?: "standard",
        onboardingCompleted = prefs[Keys.ONBOARDING_DONE] ?: false,
        soloMatches = prefs[Keys.SOLO_MATCHES] ?: 0,
        soloWins = prefs[Keys.SOLO_WINS] ?: 0,
      )
    }

  suspend fun save(settings: GameSettings) {
    context.gameSettingsDataStore.edit { prefs ->
      prefs[Keys.STEER_MODE] = settings.steeringMode
      prefs[Keys.ABS_ENABLED] = settings.absEnabled
      prefs[Keys.TCS_ENABLED] = settings.tcsEnabled
      prefs[Keys.STM_ENABLED] = settings.stmEnabled
      prefs[Keys.STEER_SENS] = settings.steeringSensitivity
      prefs[Keys.CAM_SENS] = settings.cameraSensitivity
      prefs[Keys.STEER_ASSIST] = settings.steeringAssist
      prefs[Keys.AUTO_RECENTER] = settings.autoRecenterCamera
      prefs[Keys.INVERT_Y] = settings.invertLookY
      prefs[Keys.SWAP_CONTROLS] = settings.swapDrivingControls
      prefs[Keys.HAPTICS] = settings.hapticsEnabled
      prefs[Keys.WEATHER_MODE] = settings.weatherMode
      prefs[Keys.PIXEL_RATIO] = settings.pixelRatioCap.coerceIn(1.0f, 1.5f)
      prefs[Keys.DRAW_DISTANCE] = settings.drawDistanceMode
      prefs[Keys.PARTICLES] = settings.particleQuality
      prefs[Keys.TARGET_FPS] = settings.targetFps
      prefs[Keys.SHOW_FPS] = settings.showFpsCounter
      prefs[Keys.PERF_OVERLAY] = settings.perfOverlay
      prefs[Keys.MASTER_VOL] = settings.masterVolume
      prefs[Keys.ENGINE_VOL] = settings.engineVolume
      prefs[Keys.SFX_VOL] = settings.sfxVolume
      prefs[Keys.MUTE_ALL] = settings.muteAll
      prefs[Keys.SPEED_UNIT] = settings.speedUnit
      prefs[Keys.LARGE_MINIMAP] = settings.largeMinimap
      prefs[Keys.SHOW_HINTS] = settings.showMechanicalHints
      prefs[Keys.SCRAP_CREDITS] = settings.scrapCredits
      prefs[Keys.UNLOCKED_VEHICLES] = settings.unlockedVehiclesCsv
      prefs[Keys.SELECTED_LIVERY] = settings.selectedLivery
      prefs[Keys.SELECTED_RIM_STYLE] = settings.selectedRimStyle
      prefs[Keys.SELECTED_DECAL] = settings.selectedDecal
      prefs[Keys.TUNING_PRESET] = settings.tuningPreset
      prefs[Keys.SELECTED_TRACK] = settings.selectedTrack
      prefs[Keys.PREFERRED_CHASSIS] = settings.preferredChassis
      prefs[Keys.CONTROL_OPACITY] = settings.controlOpacity.coerceIn(0.55f, 1.0f)
      prefs[Keys.CAM_FOV_OFFSET] = settings.cameraFovOffset.coerceIn(-6, 10)
      prefs[Keys.BEST_HIGHWAY] = settings.bestTimeHighwaySec
      prefs[Keys.BEST_CANYON] = settings.bestTimeCanyonSec
      prefs[Keys.BEST_MONSOON] = settings.bestTimeMonsoonSec
      prefs[Keys.BEST_RED_MESA] = settings.bestTimeRedMesaSec
      prefs[Keys.DAILY_DONE_DATE] = settings.dailyChallengeCompletedDate
      prefs[Keys.DAILY_MODIFIER] = settings.activeDailyModifier
      prefs[Keys.ONBOARDING_DONE] = settings.onboardingCompleted
      prefs[Keys.SOLO_MATCHES] = settings.soloMatches
      prefs[Keys.SOLO_WINS] = settings.soloWins
    }
  }

  suspend fun resetDefaults() {
    save(GameSettings())
  }
}
