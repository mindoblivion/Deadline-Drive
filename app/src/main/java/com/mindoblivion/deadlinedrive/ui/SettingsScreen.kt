package com.mindoblivion.deadlinedrive.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRowDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.telemetry.DiagnosticsExport
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.OxidizedRust
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal
import kotlin.math.roundToInt

@Composable
fun SettingsScreen(
  settings: GameSettings,
  onUpdateSettings: (GameSettings) -> Unit,
  onResetDefaults: () -> Unit,
  onClose: () -> Unit,
  onPreviewLoadingScreen: (() -> Unit)? = null,
  onDeleteAccount: ((onError: (String) -> Unit) -> Unit)? = null,
  onResetLocalGarage: (() -> Unit)? = null,
) {
  BackHandler { onClose() }

  var selectedTab by remember { mutableIntStateOf(0) }
  val tabs = listOf("CONTROLS", "VIDEO", "AUDIO", "HUD")

  Scaffold(
    containerColor = GreaseObsidian,
    contentWindowInsets = WindowInsets.safeDrawing,
  ) { innerPadding ->
    Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
      Column(
        modifier = Modifier.fillMaxSize().widthIn(max = 680.dp).align(Alignment.TopCenter),
      ) {
        // Top Header
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
              onClick = onClose,
              modifier = Modifier.testTag("settings_back_button"),
            ) {
              Icon(
                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                contentDescription = "Back",
                tint = MaterialTheme.colorScheme.onBackground,
              )
            }
            Spacer(modifier = Modifier.width(6.dp))
            Column {
              Text(
                text = "GAME SETTINGS",
                style = MaterialTheme.typography.headlineMedium,
                color = SafetyAmber,
              )
              Text(
                text = "3D Racing, Camera, Graphics & Audio",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }

          IconButton(
            onClick = onResetDefaults,
            modifier = Modifier.testTag("settings_reset_button"),
          ) {
            Icon(
              imageVector = Icons.Filled.RestartAlt,
              contentDescription = "Reset defaults",
              tint = OxidizedRust,
            )
          }
        }

        // Category Tabs
        PrimaryTabRow(
          selectedTabIndex = selectedTab,
          containerColor = AsphaltSlate,
          contentColor = SafetyAmber,
          indicator = {
            TabRowDefaults.SecondaryIndicator(
              Modifier.tabIndicatorOffset(selectedTab, matchContentSize = false),
              color = SafetyAmber,
            )
          },
        ) {
          tabs.forEachIndexed { idx, label ->
            Tab(
              selected = selectedTab == idx,
              onClick = { selectedTab = idx },
              text = {
                Text(
                  text = label,
                  style = MaterialTheme.typography.labelLarge,
                  color =
                    if (selectedTab == idx) SafetyAmber
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                )
              },
              modifier = Modifier.testTag("settings_tab_${label.lowercase()}"),
            )
          }
        }

        LazyColumn(
          modifier = Modifier.weight(1f).fillMaxWidth().testTag("settings_list"),
          contentPadding = PaddingValues(16.dp),
          verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          when (selectedTab) {
            0 -> {
              // CONTROLS — Forza Horizon 4 & 5 Style Driving Assistance
              item {
                val activePreset =
                  when {
                    settings.steeringMode == "assisted" && settings.absEnabled && settings.tcsEnabled && settings.stmEnabled -> "assisted"
                    settings.steeringMode == "simulation" && !settings.absEnabled && !settings.tcsEnabled && !settings.stmEnabled -> "sim"
                    settings.steeringMode == "normal" && settings.absEnabled && settings.tcsEnabled && settings.stmEnabled -> "sport"
                    else -> "custom"
                  }
                ChoiceChipsCard(
                  title = "Forza Horizon Assist Preset",
                  subtitle = "Quick-tune ABS, Traction Control, Stability & Steering feel like FH4/FH5.",
                  options = listOf("Easy / Assisted" to "assisted", "FH5 Sport" to "sport", "Pro Simulation" to "sim"),
                  selected = activePreset,
                  onSelect = { preset ->
                    when (preset) {
                      "assisted" ->
                        onUpdateSettings(
                          settings.copy(
                            steeringMode = "assisted",
                            absEnabled = true,
                            tcsEnabled = true,
                            stmEnabled = true,
                            steeringAssist = 0.80f,
                          )
                        )
                      "sport" ->
                        onUpdateSettings(
                          settings.copy(
                            steeringMode = "normal",
                            absEnabled = true,
                            tcsEnabled = true,
                            stmEnabled = true,
                            steeringAssist = 0.45f,
                          )
                        )
                      "sim" ->
                        onUpdateSettings(
                          settings.copy(
                            steeringMode = "simulation",
                            absEnabled = false,
                            tcsEnabled = false,
                            stmEnabled = false,
                            steeringAssist = 0.0f,
                          )
                        )
                    }
                  },
                )
              }
              item {
                ChoiceChipsCard(
                  title = "Steering Physics Mode",
                  subtitle = "Assisted & Normal add automatic countersteer; Simulation leaves full slide control to you.",
                  options = listOf("Assisted" to "assisted", "Normal" to "normal", "Simulation" to "simulation"),
                  selected = settings.steeringMode,
                  onSelect = { onUpdateSettings(settings.copy(steeringMode = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Anti-Lock Braking (ABS)",
                  subtitle = "Prevents wheel lockup under hard braking so you can trail-brake & steer simultaneously.",
                  checked = settings.absEnabled,
                  onCheckedChange = { onUpdateSettings(settings.copy(absEnabled = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Traction Control (TCS)",
                  subtitle = "Modulates throttle wheelspin on loose West Texas dirt & RWD muscle exits.",
                  checked = settings.tcsEnabled,
                  onCheckedChange = { onUpdateSettings(settings.copy(tcsEnabled = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Stability Management (STM)",
                  subtitle = "Applies selective yaw damping to catch uncontrollable oversteer slides.",
                  checked = settings.stmEnabled,
                  onCheckedChange = { onUpdateSettings(settings.copy(stmEnabled = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Steering Sensitivity",
                  subtitle = "Controls how sharply front knuckles respond to left/right tap steering.",
                  valueLabel = "${String.format("%.2f", settings.steeringSensitivity)}x",
                  value = settings.steeringSensitivity,
                  range = 0.5f..2.0f,
                  onValueChange = { onUpdateSettings(settings.copy(steeringSensitivity = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Camera Look Sensitivity",
                  subtitle = "Touch-drag orbit speed on foot and while glancing around your vehicle.",
                  valueLabel = "${String.format("%.2f", settings.cameraSensitivity)}x",
                  value = settings.cameraSensitivity,
                  range = 0.5f..2.0f,
                  onValueChange = { onUpdateSettings(settings.copy(cameraSensitivity = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Countersteer Blend",
                  subtitle = "Fine-tunes how strongly assist straightens drifts in Normal/Assisted modes.",
                  valueLabel = "${(settings.steeringAssist * 100).roundToInt()}%",
                  value = settings.steeringAssist,
                  range = 0f..1f,
                  onValueChange = { onUpdateSettings(settings.copy(steeringAssist = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Auto-Recenter Chase Camera",
                  subtitle = "Smoothly swings camera back behind your vehicle after touch-dragging.",
                  checked = settings.autoRecenterCamera,
                  onCheckedChange = { onUpdateSettings(settings.copy(autoRecenterCamera = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Invert Camera Y-Axis",
                  subtitle = "Reverses vertical touch-drag tilt direction.",
                  checked = settings.invertLookY,
                  onCheckedChange = { onUpdateSettings(settings.copy(invertLookY = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Swap Driving Layout (Left-Handed)",
                  subtitle = "Moves Gas/Brake pedals to left thumb and Steer buttons to right thumb.",
                  checked = settings.swapDrivingControls,
                  onCheckedChange = { onUpdateSettings(settings.copy(swapDrivingControls = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Haptic Collision & Wrench Feedback",
                  subtitle = "Subtle phone vibration when bolting parts or ramming rivals.",
                  checked = settings.hapticsEnabled,
                  onCheckedChange = { onUpdateSettings(settings.copy(hapticsEnabled = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Touch Control Opacity",
                  subtitle = "Adjust transparency of pedals, steering buttons, and thumbstick.",
                  valueLabel = "${(settings.controlOpacity * 100).roundToInt()}%",
                  value = settings.controlOpacity,
                  range = 0.55f..1.0f,
                  onValueChange = { onUpdateSettings(settings.copy(controlOpacity = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Chase Camera FOV Offset",
                  subtitle = "Widen field of view for stronger sense of desert speed.",
                  valueLabel = "${if (settings.cameraFovOffset >= 0) "+" else ""}${settings.cameraFovOffset}°",
                  value = settings.cameraFovOffset.toFloat(),
                  range = -6f..10f,
                  onValueChange = { onUpdateSettings(settings.copy(cameraFovOffset = it.roundToInt())) },
                )
              }
            }

            1 -> {
              // VIDEO & WEATHER
              item {
                ChoiceChipsCard(
                  title = "Texas Sun & Dynamic Weather",
                  subtitle = "Cycle live time-of-day, golden hour glare, dust squalls & monsoon storms, or lock a look.",
                  options = listOf("Dynamic" to "dynamic", "Clear Sun" to "clear", "Sunset" to "sunset", "Monsoon" to "rain"),
                  selected = settings.weatherMode,
                  onSelect = { onUpdateSettings(settings.copy(weatherMode = it)) },
                )
              }
              item {
                ChoiceChipsCard(
                  title = "3D Render Resolution Scale",
                  subtitle = "Higher scale sharpens vehicle silhouettes; lower saves mobile battery.",
                  options = listOf("1.0x Perf" to 1.0f, "1.35x Bal" to 1.35f, "1.5x Crisp" to 1.5f),
                  selected = settings.pixelRatioCap,
                  onSelect = { onUpdateSettings(settings.copy(pixelRatioCap = it)) },
                )
              }
              item {
                ChoiceChipsCard(
                  title = "Desert Draw & Horizon Distance",
                  subtitle = "Adjusts long Texas highway horizon visibility and atmospheric haze.",
                  options =
                    listOf("Near" to "near", "Standard" to "standard", "Far" to "far"),
                  selected = settings.drawDistanceMode,
                  onSelect = { onUpdateSettings(settings.copy(drawDistanceMode = it)) },
                )
              }
              item {
                ChoiceChipsCard(
                  title = "Tire Dust, Rain & Nitro FX",
                  subtitle = "Controls instanced off-road dust, monsoon rain streaks, and nitro exhaust.",
                  options = listOf("Off" to "off", "Low" to "low", "High" to "high"),
                  selected = settings.particleQuality,
                  onSelect = { onUpdateSettings(settings.copy(particleQuality = it)) },
                )
              }
              item {
                ChoiceChipsCard(
                  title = "Frame Rate Target",
                  subtitle = "Cap at 30 FPS for longer battery sessions or 60 FPS for fluid racing.",
                  options = listOf("30 FPS" to 30, "60 FPS" to 60),
                  selected = settings.targetFps,
                  onSelect = { onUpdateSettings(settings.copy(targetFps = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Show Live FPS Telemetry",
                  subtitle = "Displays real-time WebGL frame rate badge in top-left HUD.",
                  checked = settings.showFpsCounter,
                  onCheckedChange = { onUpdateSettings(settings.copy(showFpsCounter = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Dev Performance Overlay",
                  subtitle = "QA: frame-time p95/p99, long frames, draw calls, heap & vehicle count. Also toggled by tapping the race status pill 5 times.",
                  checked = settings.perfOverlay,
                  onCheckedChange = { onUpdateSettings(settings.copy(perfOverlay = it)) },
                )
              }
              item { CopyDiagnosticsCard() }
            }

            2 -> {
              // AUDIO
              item {
                ToggleSettingCard(
                  title = "Mute All Game Audio",
                  subtitle = "Silences synthesized engine RPM, turbo whistle, and impact SFX.",
                  checked = settings.muteAll,
                  onCheckedChange = { onUpdateSettings(settings.copy(muteAll = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Master Audio Gain",
                  subtitle = "Overall game sound level.",
                  valueLabel = "${(settings.masterVolume * 100).roundToInt()}%",
                  value = settings.masterVolume,
                  range = 0f..1f,
                  onValueChange = { onUpdateSettings(settings.copy(masterVolume = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Engine & Exhaust Growl",
                  subtitle = "Continuous RPM pitch curve for boxer, V8, and turbo powertrains.",
                  valueLabel = "${(settings.engineVolume * 100).roundToInt()}%",
                  value = settings.engineVolume,
                  range = 0f..1f,
                  onValueChange = { onUpdateSettings(settings.copy(engineVolume = it)) },
                )
              }
              item {
                SliderSettingCard(
                  title = "Wrench & Collision SFX",
                  subtitle = "Part bolt-on clanks, ignition cranking, and vehicular crash impacts.",
                  valueLabel = "${(settings.sfxVolume * 100).roundToInt()}%",
                  value = settings.sfxVolume,
                  range = 0f..1f,
                  onValueChange = { onUpdateSettings(settings.copy(sfxVolume = it)) },
                )
              }
            }

            else -> {
              // HUD & GAMEPLAY
              item {
                ChoiceChipsCard(
                  title = "Speedometer Units",
                  subtitle = "Switch live speed telemetry between Miles/Hour and Kilometers/Hour.",
                  options = listOf("MPH" to "MPH", "KM/H" to "KMH"),
                  selected = settings.speedUnit,
                  onSelect = { onUpdateSettings(settings.copy(speedUnit = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Expanded Radar Minimap",
                  subtitle = "Enlarges the top-right radar circle for easier highway & storm spotting.",
                  checked = settings.largeMinimap,
                  onCheckedChange = { onUpdateSettings(settings.copy(largeMinimap = it)) },
                )
              }
              item {
                ToggleSettingCard(
                  title = "Show Garage Objective & Spec Hints",
                  subtitle = "Keeps step-by-step objective prompts and mechanical cues visible.",
                  checked = settings.showMechanicalHints,
                  onCheckedChange = { onUpdateSettings(settings.copy(showMechanicalHints = it)) },
                )
              }
              item {
                val pbSec = settings.bestTimeForTrack()
                val pbText =
                  if (pbSec > 0) " • PB: ${pbSec / 60}:${String.format("%02d", pbSec % 60)}"
                  else " • No PB yet"
                ChoiceChipsCard(
                  title = "Race Route & Biome",
                  subtitle = "Switch Highway Sprint, Canyon, Monsoon Flats, or Red Mesa$pbText.",
                  options =
                    listOf(
                      "Highway" to "highway_sprint",
                      "Canyon" to "canyon_night",
                      "Monsoon" to "monsoon_salt_flats",
                      "Red Mesa" to "red_mesa_dusk",
                    ),
                  selected = settings.selectedTrack,
                  onSelect = { onUpdateSettings(settings.copy(selectedTrack = it)) },
                )
              }
              if (onPreviewLoadingScreen != null) {
                item {
                  Card(
                    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
                    shape = RoundedCornerShape(16.dp),
                  ) {
                    Row(
                      modifier = Modifier.fillMaxWidth().padding(14.dp),
                      horizontalArrangement = Arrangement.SpaceBetween,
                      verticalAlignment = Alignment.CenterVertically,
                    ) {
                      Column(modifier = Modifier.weight(1f)) {
                        Text("Loading Screen Preview", style = MaterialTheme.typography.titleMedium)
                        Text(
                          "Inspect the animated tachometer loading screen and tip cards.",
                          style = MaterialTheme.typography.bodyMedium,
                          color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                      }
                      Spacer(modifier = Modifier.width(10.dp))
                      OutlinedButton(
                        onClick = onPreviewLoadingScreen,
                        border = BorderStroke(1.dp, SafetyAmber),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.height(48.dp).testTag("preview_loading_button"),
                      ) {
                        Text("PREVIEW", color = SafetyAmber)
                      }
                    }
                  }
                }
              }
              item { PrivacyPolicyCard() }
              if (onDeleteAccount != null) {
                item {
                  var showDeleteConfirm by remember { mutableStateOf(false) }
                  var deleteError by remember { mutableStateOf<String?>(null) }
                  Card(
                    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
                    shape = RoundedCornerShape(16.dp),
                  ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(14.dp)) {
                      Text("Account & Data Deletion", style = MaterialTheme.typography.titleMedium)
                      Spacer(modifier = Modifier.height(2.dp))
                      Text(
                        "Permanently delete your signed-in account and stop cloud sync.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                      )
                      if (deleteError != null) {
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                          text = deleteError!!,
                          style = MaterialTheme.typography.bodySmall,
                          color = MaterialTheme.colorScheme.error,
                        )
                      }
                      Spacer(modifier = Modifier.height(10.dp))
                      OutlinedButton(
                        onClick = { showDeleteConfirm = true },
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("delete_account_button"),
                      ) {
                        Text("DELETE ACCOUNT", color = MaterialTheme.colorScheme.error)
                      }
                    }
                  }
                  if (showDeleteConfirm) {
                    androidx.compose.material3.AlertDialog(
                      onDismissRequest = { showDeleteConfirm = false },
                      title = { Text("Delete Account?") },
                      text = { Text("This permanently deletes your sign-in account and cannot be undone.") },
                      confirmButton = {
                        Button(
                          onClick = {
                            showDeleteConfirm = false
                            deleteError = null
                            onDeleteAccount { msg -> deleteError = msg }
                          },
                          colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                        ) {
                          Text("DELETE")
                        }
                      },
                      dismissButton = {
                        androidx.compose.material3.TextButton(onClick = { showDeleteConfirm = false }) {
                          Text("CANCEL")
                        }
                      },
                    )
                  }
                }
              } else if (onResetLocalGarage != null) {
                item {
                  var showResetConfirm by remember { mutableStateOf(false) }
                  Card(
                    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
                    shape = RoundedCornerShape(16.dp),
                  ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(14.dp)) {
                      Text("Local Garage & Progress", style = MaterialTheme.typography.titleMedium)
                      Spacer(modifier = Modifier.height(2.dp))
                      Text(
                        "Resets local settings, unlocked vehicles, scrap credits, and best times on this device.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                      )
                      Spacer(modifier = Modifier.height(10.dp))
                      OutlinedButton(
                        onClick = { showResetConfirm = true },
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(48.dp).testTag("reset_local_data_button"),
                      ) {
                        Text("RESET LOCAL DATA", color = MaterialTheme.colorScheme.error)
                      }
                    }
                  }
                  if (showResetConfirm) {
                    androidx.compose.material3.AlertDialog(
                      onDismissRequest = { showResetConfirm = false },
                      title = { Text("Reset Local Data?") },
                      text = { Text("This resets all local settings, scrap credits, best times, and garage unlocks on this device.") },
                      confirmButton = {
                        Button(
                          onClick = {
                            showResetConfirm = false
                            onResetLocalGarage()
                          },
                          colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                        ) {
                          Text("RESET")
                        }
                      },
                      dismissButton = {
                        androidx.compose.material3.TextButton(onClick = { showResetConfirm = false }) {
                          Text("CANCEL")
                        }
                      },
                    )
                  }
                }
              }
            }
          }
        }

        // Sticky Apply / Done Footer
        Box(
          modifier =
            Modifier.fillMaxWidth()
              .background(AsphaltSlate)
              .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
          Button(
            onClick = onClose,
            colors =
              ButtonDefaults.buttonColors(
                containerColor = SafetyAmber,
                contentColor = GreaseObsidian,
              ),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(52.dp).testTag("settings_done_button"),
          ) {
            Text("SAVE & RETURN", style = MaterialTheme.typography.labelLarge)
          }
        }
      }
    }
  }
}

@Composable
private fun PrivacyPolicyCard() {
  val context = LocalContext.current
  val store = remember(context) { com.mindoblivion.deadlinedrive.store.StorePlatform.detect(context) }
  val uriHandler = LocalUriHandler.current
  var showDialog by remember { mutableStateOf(false) }

  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(16.dp),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().padding(14.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(modifier = Modifier.weight(1f)) {
        Text("Privacy Policy • ${store.storeLabel}", style = MaterialTheme.typography.titleMedium)
        Spacer(modifier = Modifier.height(2.dp))
        Text(
          if (store.supportsGoogleSignIn)
            "No ads, no location tracking, no data sold. View how local & optional cloud data work."
          else
            "Offline-first edition: no account, no ads, no analytics, and no personal data sent off-device.",
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Spacer(modifier = Modifier.width(10.dp))
      OutlinedButton(
        onClick = { showDialog = true },
        border = BorderStroke(1.dp, TelemetryTeal),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.height(48.dp).testTag("settings_privacy_policy_button"),
      ) {
        Text("VIEW", color = TelemetryTeal)
      }
    }
  }

  if (showDialog) {
    androidx.compose.material3.AlertDialog(
      onDismissRequest = { showDialog = false },
      title = { Text("Deadline Drive Privacy Summary", color = SafetyAmber) },
      text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Text(
            "Active edition: ${store.storeLabel}",
            style = MaterialTheme.typography.labelLarge,
            color = TelemetryTeal,
          )
          Text(
            "• No ads, no advertising ID, and no loot boxes or data sales.\n" +
              "• Permissions: Internet, network state, and vibration only. No camera, microphone, contacts, files, or real-world location access.\n" +
              "• Local storage: Settings, unlocked vehicles, scrap credits, best times, and garage preferences are stored on this device.",
            style = MaterialTheme.typography.bodyMedium,
          )
          Text(
            if (store.supportsGoogleSignIn)
              "• Optional cloud sync: Only if you sign in with Google, Firebase Authentication and Firestore store your account ID, a generated callsign, vehicle preferences, and match stats for online lobbies. Delete anytime via Settings → Delete Account."
            else
              "• Amazon / offline edition: Google Sign-In and Firebase cloud services are disabled. Your garage progress stays on your device and can be cleared anytime via Settings → Reset Local Data.",
            style = MaterialTheme.typography.bodyMedium,
          )
          Text(
            "• Diagnostics: Telemetry events stay in local memory unless you tap Copy Diagnostics and share the report yourself.",
            style = MaterialTheme.typography.bodyMedium,
          )
        }
      },
      dismissButton = {
        OutlinedButton(
          onClick = { runCatching { uriHandler.openUri(LegalLinks.PRIVACY_POLICY_URL) } },
          border = BorderStroke(1.dp, SafetyAmber),
          modifier = Modifier.testTag("privacy_policy_button"),
        ) {
          Text("FULL POLICY", color = SafetyAmber)
        }
      },
      confirmButton = {
        Button(
          onClick = { showDialog = false },
          colors = ButtonDefaults.buttonColors(containerColor = SafetyAmber, contentColor = GreaseObsidian),
        ) {
          Text("CLOSE")
        }
      },
      containerColor = AsphaltSlate,
      shape = RoundedCornerShape(18.dp),
    )
  }
}

@Composable
private fun CopyDiagnosticsCard() {
  val context = LocalContext.current
  var copiedChars by remember { mutableIntStateOf(-1) }
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(16.dp),
  ) {
    Column(modifier = Modifier.padding(14.dp)) {
      Text("Copy Diagnostics", style = MaterialTheme.typography.titleMedium)
      Spacer(modifier = Modifier.height(2.dp))
      Text(
        if (copiedChars >= 0) "Copied ${copiedChars} characters. Paste into your QA report."
        else "Copies device info plus the last 500 telemetry events, perf summaries and JS errors for QA reports.",
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      Spacer(modifier = Modifier.height(8.dp))
      OutlinedButton(
        onClick = { copiedChars = DiagnosticsExport.copyToClipboard(context) },
        modifier = Modifier.testTag("settings_copy_diagnostics"),
      ) {
        Text("COPY DIAGNOSTICS")
      }
    }
  }
}

@Composable
private fun SliderSettingCard(
  title: String,
  subtitle: String,
  valueLabel: String,
  value: Float,
  range: ClosedFloatingPointRange<Float>,
  onValueChange: (Float) -> Unit,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(16.dp),
  ) {
    Column(modifier = Modifier.padding(14.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(valueLabel, style = MaterialTheme.typography.labelLarge, color = SafetyAmber)
      }
      Spacer(modifier = Modifier.height(2.dp))
      Text(
        subtitle,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      Slider(
        value = value,
        onValueChange = onValueChange,
        valueRange = range,
        colors =
          SliderDefaults.colors(
            thumbColor = SafetyAmber,
            activeTrackColor = SafetyAmber,
            inactiveTrackColor = SteelPanel,
          ),
      )
    }
  }
}

@Composable
private fun ToggleSettingCard(
  title: String,
  subtitle: String,
  checked: Boolean,
  onCheckedChange: (Boolean) -> Unit,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(16.dp),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().padding(14.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Spacer(modifier = Modifier.height(2.dp))
        Text(
          subtitle,
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        colors =
          SwitchDefaults.colors(
            checkedThumbColor = GreaseObsidian,
            checkedTrackColor = TelemetryTeal,
            uncheckedThumbColor = MaterialTheme.colorScheme.onSurfaceVariant,
            uncheckedTrackColor = SteelPanel,
          ),
      )
    }
  }
}

@Composable
private fun <T> ChoiceChipsCard(
  title: String,
  subtitle: String,
  options: List<Pair<String, T>>,
  selected: T,
  onSelect: (T) -> Unit,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(16.dp),
  ) {
    Column(modifier = Modifier.padding(14.dp)) {
      Text(title, style = MaterialTheme.typography.titleMedium)
      Spacer(modifier = Modifier.height(2.dp))
      Text(
        subtitle,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      Spacer(modifier = Modifier.height(10.dp))
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEach { (label, optionVal) ->
          val isSelected = optionVal == selected
          Button(
            onClick = { onSelect(optionVal) },
            colors =
              ButtonDefaults.buttonColors(
                containerColor = if (isSelected) SafetyAmber else SteelPanel,
                contentColor =
                  if (isSelected) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
              ),
            shape = RoundedCornerShape(12.dp),
            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            modifier = Modifier.weight(1f).height(48.dp),
          ) {
            Text(label, style = MaterialTheme.typography.labelSmall)
          }
        }
      }
    }
  }
}
