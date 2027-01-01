package com.mindoblivion.deadlinedrive.ui

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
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
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.VEHICLE_ROSTER
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal

private class ShowroomBridge(private val onReady: () -> Unit) {
  private val handler = Handler(Looper.getMainLooper())

  @JavascriptInterface
  fun onEngineReady() {
    handler.post { onReady() }
  }

  @JavascriptInterface
  fun reportDiagnostics(json: String) {
    Log.w("RustbeltDiag", "showroom: ${json.take(600)}")
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun VehicleShowroomScreen(
  settings: GameSettings,
  initialVehicleId: String = "ranger_raptor",
  onUpdateSettings: ((GameSettings) -> Unit)? = null,
  onSelectPreferredVehicle: ((String) -> Unit)? = null,
  onClose: () -> Unit,
) {
  BackHandler { onClose() }

  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  var selectedVehicleId by remember { mutableStateOf(initialVehicleId) }
  var buildState by remember { mutableStateOf("stock") } // "stock" | "upgraded" | "stripped"
  var panelsOpen by remember { mutableStateOf(false) }
  var zoomLevel by remember { mutableFloatStateOf(1.0f) }
  var engineReady by remember { mutableStateOf(false) }
  var showBlueprints by remember { mutableStateOf(false) }

  // Immersive fullscreen while browsing the 3D garage turntable
  DisposableEffect(context) {
    val window = context.findActivity()?.window
    val insetsController = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
    insetsController?.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    insetsController?.hide(WindowInsetsCompat.Type.systemBars())
    onDispose {
      insetsController?.show(WindowInsetsCompat.Type.systemBars())
    }
  }

  val selectedVehicle =
    remember(selectedVehicleId) {
      VEHICLE_ROSTER.find { it.id == selectedVehicleId } ?: VEHICLE_ROSTER.first()
    }

  val assetLoader =
    remember(context) {
      WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()
    }

  val webView =
    remember(context) {
      WebView(context).apply {
        setLayerType(View.LAYER_TYPE_HARDWARE, null)
        this.settings.apply {
          javaScriptEnabled = true
          domStorageEnabled = true
          useWideViewPort = true
          loadWithOverviewMode = true
          setSupportZoom(false)
          builtInZoomControls = false
          displayZoomControls = false
          mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        addJavascriptInterface(
          ShowroomBridge(onReady = { engineReady = true }),
          "AndroidBridge",
        )
        webChromeClient =
          object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
              val msg =
                "[${consoleMessage.sourceId()}:${consoleMessage.lineNumber()}] ${consoleMessage.message()}"
              when (consoleMessage.messageLevel()) {
                ConsoleMessage.MessageLevel.ERROR -> Log.e("RustbeltWebGL", msg)
                ConsoleMessage.MessageLevel.WARNING -> Log.w("RustbeltWebGL", msg)
                else -> Log.d("RustbeltWebGL", msg)
              }
              return true
            }
          }
        webViewClient =
          object : WebViewClient() {
            override fun shouldInterceptRequest(
              view: WebView,
              request: WebResourceRequest,
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)
          }
        loadUrl(
          "https://appassets.androidplatform.net/assets/game/index.html?mode=showroom&vehicle=$initialVehicleId&build=stock"
        )
      }
    }

  LaunchedEffect(engineReady, selectedVehicleId, buildState) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomVehicle('$selectedVehicleId', '$buildState');",
      null,
    )
  }

  LaunchedEffect(engineReady, zoomLevel) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomZoom($zoomLevel);",
      null,
    )
  }

  LaunchedEffect(engineReady, selectedVehicleId, buildState, panelsOpen) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomPanelsOpen($panelsOpen);",
      null,
    )
  }

  LaunchedEffect(engineReady, selectedVehicleId, buildState, settings.selectedLivery) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomLivery('${settings.selectedLivery}');",
      null,
    )
  }

  LaunchedEffect(engineReady, selectedVehicleId, buildState, settings.selectedRimStyle) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomRimStyle('${settings.selectedRimStyle}');",
      null,
    )
  }

  LaunchedEffect(engineReady, selectedVehicleId, buildState, settings.selectedDecal) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.setShowroomDecal('${settings.selectedDecal}');",
      null,
    )
  }

  LaunchedEffect(engineReady, settings) {
    if (!engineReady) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.applySettings(${settings.toJson()});",
      null,
    )
  }

  DisposableEffect(lifecycleOwner, webView) {
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_PAUSE -> {
          webView.evaluateJavascript(
            "window.RustbeltEngine && window.RustbeltEngine.setPaused(true);",
            null,
          )
          webView.onPause()
        }
        Lifecycle.Event.ON_RESUME -> {
          webView.onResume()
          webView.evaluateJavascript(
            "window.RustbeltEngine && window.RustbeltEngine.setPaused(false);",
            null,
          )
        }
        else -> Unit
      }
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
      webView.evaluateJavascript(
        "window.RustbeltEngine && window.RustbeltEngine.dispose();",
        null,
      )
      webView.stopLoading()
      webView.removeJavascriptInterface("AndroidBridge")
      webView.destroy()
    }
  }

  Box(modifier = Modifier.fillMaxSize().background(GreaseObsidian)) {
    AndroidView(
      factory = { webView },
      modifier = Modifier.fillMaxSize(),
    )

    // Top Header Bar
    Column(
      modifier =
        Modifier.fillMaxWidth()
          .align(Alignment.TopCenter)
          .windowInsetsPadding(WindowInsets.safeDrawing)
          .padding(horizontal = 12.dp, vertical = 8.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Surface(
        color = AsphaltSlate.copy(alpha = 0.88f),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, SafetyAmber.copy(alpha = 0.35f)),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
              onClick = onClose,
              modifier = Modifier.testTag("showroom_back_button"),
            ) {
              Icon(
                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                contentDescription = "Back to title",
                tint = MaterialTheme.colorScheme.onSurface,
              )
            }
            Spacer(modifier = Modifier.width(4.dp))
            Column {
              Text(
                text = "3D VEHICLE SHOWROOM",
                style = MaterialTheme.typography.titleMedium,
                color = SafetyAmber,
              )
              Text(
                text = "${settings.scrapCredits} SCRAP • Drag to orbit 360°",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }

          Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(
              onClick = { showBlueprints = true },
              modifier = Modifier.testTag("showroom_blueprints_button"),
            ) {
              Icon(
                Icons.Filled.Description,
                contentDescription = "Open vehicle blueprints",
                tint = TelemetryTeal,
              )
            }
            IconButton(
              onClick = { zoomLevel = (zoomLevel - 0.18f).coerceAtLeast(0.72f) },
              modifier = Modifier.testTag("showroom_zoom_out"),
            ) {
              Icon(Icons.Filled.ZoomOut, contentDescription = "Zoom out", tint = SafetyAmber)
            }
            IconButton(
              onClick = { zoomLevel = (zoomLevel + 0.18f).coerceAtMost(1.48f) },
              modifier = Modifier.testTag("showroom_zoom_in"),
            ) {
              Icon(Icons.Filled.ZoomIn, contentDescription = "Zoom in", tint = SafetyAmber)
            }
          }
        }
      }

      // Build Configuration Switcher: Stock vs Tier 3 Upgraded vs Stripped Frame
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        val states = listOf("stock" to "STOCK", "upgraded" to "T3 RIG", "stripped" to "FRAME")
        states.forEach { (key, label) ->
          val active = buildState == key
          Button(
            onClick = { buildState = key },
            colors =
              ButtonDefaults.buttonColors(
                containerColor = if (active) SafetyAmber else AsphaltSlate.copy(alpha = 0.88f),
                contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
              ),
            shape = RoundedCornerShape(12.dp),
            contentPadding = PaddingValues(horizontal = 6.dp),
            modifier = Modifier.weight(1f).height(48.dp).testTag("showroom_build_$key"),
          ) {
            Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 1)
          }
        }
        Button(
          onClick = { panelsOpen = !panelsOpen },
          colors =
            ButtonDefaults.buttonColors(
              containerColor = if (panelsOpen) TelemetryTeal else AsphaltSlate.copy(alpha = 0.88f),
              contentColor = if (panelsOpen) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
            ),
          border = if (panelsOpen) null else BorderStroke(1.dp, SteelPanel),
          shape = RoundedCornerShape(12.dp),
          contentPadding = PaddingValues(horizontal = 6.dp),
          modifier = Modifier.weight(1.1f).height(48.dp).testTag("showroom_toggle_panels"),
        ) {
          Text(
            if (panelsOpen) "CLOSE DOORS" else "OPEN DOORS",
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
          )
        }
      }
    }

    // Bottom Spec Deck + 8-Vehicle Selector
    Column(
      modifier =
        Modifier.fillMaxWidth()
          .align(Alignment.BottomCenter)
          .windowInsetsPadding(WindowInsets.safeDrawing)
          .padding(12.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Card(
        colors = CardDefaults.cardColors(containerColor = AsphaltSlate.copy(alpha = 0.92f)),
        border = BorderStroke(1.dp, SteelPanel),
        shape = RoundedCornerShape(16.dp),
      ) {
        Column(modifier = Modifier.padding(14.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = selectedVehicle.name.uppercase(),
                style = MaterialTheme.typography.titleMedium,
                color = SafetyAmber,
              )
              Text(
                text = "${selectedVehicle.vehicleClass} • ${selectedVehicle.drivetrain}",
                style = MaterialTheme.typography.labelSmall,
                color = TelemetryTeal,
              )
            }
            val unlockedSet = remember(settings.unlockedVehiclesCsv) { settings.unlockedVehicleSet() }
            val isUnlocked = selectedVehicle.unlockCost == 0 || unlockedSet.contains(selectedVehicle.id)
            if (!isUnlocked && onUpdateSettings != null) {
              val canAfford = settings.scrapCredits >= selectedVehicle.unlockCost
              Button(
                onClick = {
                  if (canAfford) {
                    val nextUnlocked = (unlockedSet + selectedVehicle.id).joinToString(",")
                    onUpdateSettings(
                      settings.copy(
                        scrapCredits = settings.scrapCredits - selectedVehicle.unlockCost,
                        unlockedVehiclesCsv = nextUnlocked,
                      )
                    )
                  }
                },
                enabled = canAfford,
                colors =
                  ButtonDefaults.buttonColors(
                    containerColor = SafetyAmber,
                    contentColor = GreaseObsidian,
                  ),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 10.dp),
                modifier = Modifier.height(48.dp).testTag("showroom_unlock_vehicle"),
              ) {
                Text("UNLOCK ${selectedVehicle.unlockCost}", style = MaterialTheme.typography.labelSmall)
              }
            } else if (onSelectPreferredVehicle != null) {
              Button(
                onClick = { onSelectPreferredVehicle(selectedVehicle.id) },
                colors =
                  ButtonDefaults.buttonColors(
                    containerColor = TelemetryTeal,
                    contentColor = GreaseObsidian,
                  ),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp),
                modifier = Modifier.height(48.dp).testTag("showroom_pick_vehicle"),
              ) {
                Text("USE", style = MaterialTheme.typography.labelSmall)
              }
            }
          }
          Spacer(modifier = Modifier.height(4.dp))
          Text(
            text = selectedVehicle.summary,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          if (onUpdateSettings != null) {
            Spacer(modifier = Modifier.height(8.dp))
            val liveries =
              listOf(
                "stock" to "STOCK",
                "baja_orange" to "BAJA",
                "desert_tan" to "TAN",
                "stealth_slate" to "SLATE",
                "rescue_teal" to "TEAL",
              )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
              items(liveries, key = { it.first }) { (liveryId, label) ->
                val active = settings.selectedLivery == liveryId
                Button(
                  onClick = { onUpdateSettings(settings.copy(selectedLivery = liveryId)) },
                  colors =
                    ButtonDefaults.buttonColors(
                      containerColor = if (active) TelemetryTeal else GreaseObsidian,
                      contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
                    ),
                  border = if (active) null else BorderStroke(1.dp, SteelPanel),
                  shape = RoundedCornerShape(8.dp),
                  contentPadding = PaddingValues(horizontal = 10.dp),
                  modifier = Modifier.height(48.dp).testTag("showroom_livery_$liveryId"),
                ) {
                  Text(label, style = MaterialTheme.typography.labelSmall)
                }
              }
            }
            Spacer(modifier = Modifier.height(6.dp))
            val rims =
              listOf(
                "stock_steel" to "RIM: STOCK",
                "bronze_beadlock" to "RIM: BRONZE",
                "gold_rally" to "RIM: GOLD",
                "stealth_black" to "RIM: BLACK",
              )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
              items(rims, key = { it.first }) { (rimId, label) ->
                val active = settings.selectedRimStyle == rimId
                Button(
                  onClick = { onUpdateSettings(settings.copy(selectedRimStyle = rimId)) },
                  colors =
                    ButtonDefaults.buttonColors(
                      containerColor = if (active) SafetyAmber else GreaseObsidian,
                      contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
                    ),
                  border = if (active) null else BorderStroke(1.dp, SteelPanel),
                  shape = RoundedCornerShape(8.dp),
                  contentPadding = PaddingValues(horizontal = 10.dp),
                  modifier = Modifier.height(48.dp).testTag("showroom_rim_$rimId"),
                ) {
                  Text(label, style = MaterialTheme.typography.labelSmall)
                }
              }
            }
            Spacer(modifier = Modifier.height(6.dp))
            val decals =
              listOf(
                "none" to "DECAL: NONE",
                "rally_stripe" to "DECAL: STRIPES",
                "hazard_band" to "DECAL: HAZARD",
                "door_badge" to "DECAL: NUMBER",
              )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
              items(decals, key = { it.first }) { (decalId, label) ->
                val active = settings.selectedDecal == decalId
                Button(
                  onClick = { onUpdateSettings(settings.copy(selectedDecal = decalId)) },
                  colors =
                    ButtonDefaults.buttonColors(
                      containerColor = if (active) TelemetryTeal else GreaseObsidian,
                      contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
                    ),
                  border = if (active) null else BorderStroke(1.dp, SteelPanel),
                  shape = RoundedCornerShape(8.dp),
                  contentPadding = PaddingValues(horizontal = 10.dp),
                  modifier = Modifier.height(48.dp).testTag("showroom_decal_$decalId"),
                ) {
                  Text(label, style = MaterialTheme.typography.labelSmall)
                }
              }
            }
            Spacer(modifier = Modifier.height(6.dp))
            val tunes =
              listOf(
                "balanced" to "TUNE: STOCK",
                "baja_soft" to "TUNE: BAJA",
                "highway_stiff" to "TUNE: SPRINT",
              )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
              items(tunes, key = { it.first }) { (tuneId, label) ->
                val active = settings.tuningPreset == tuneId
                Button(
                  onClick = { onUpdateSettings(settings.copy(tuningPreset = tuneId)) },
                  colors =
                    ButtonDefaults.buttonColors(
                      containerColor = if (active) SafetyAmber else GreaseObsidian,
                      contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
                    ),
                  border = if (active) null else BorderStroke(1.dp, SteelPanel),
                  shape = RoundedCornerShape(8.dp),
                  contentPadding = PaddingValues(horizontal = 10.dp),
                  modifier = Modifier.height(48.dp).testTag("showroom_tune_$tuneId"),
                ) {
                  Text(label, style = MaterialTheme.typography.labelSmall)
                }
              }
            }
          }
        }
      }

      LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val unlockedSet = settings.unlockedVehicleSet()
        items(VEHICLE_ROSTER, key = { it.id }) { vehicle ->
          val active = vehicle.id == selectedVehicleId
          val locked = vehicle.unlockCost > 0 && !unlockedSet.contains(vehicle.id)
          Button(
            onClick = { selectedVehicleId = vehicle.id },
            colors =
              ButtonDefaults.buttonColors(
                containerColor = if (active) SafetyAmber else AsphaltSlate.copy(alpha = 0.9f),
                contentColor = if (active) GreaseObsidian else MaterialTheme.colorScheme.onSurface,
              ),
            border = if (active) null else BorderStroke(1.dp, SteelPanel),
            shape = RoundedCornerShape(12.dp),
            contentPadding = PaddingValues(horizontal = 14.dp),
            modifier = Modifier.height(48.dp).testTag("showroom_veh_${vehicle.id}"),
          ) {
            Text(
              if (locked) "${vehicle.name} (${vehicle.unlockCost})" else vehicle.name,
              style = MaterialTheme.typography.labelSmall,
            )
          }
        }
      }
    }

    if (!engineReady) {
      LoadingScreen(progress = 0.7f, statusLabel = "SPINNING UP 3D GARAGE TURNTABLE...")
    }

    if (showBlueprints) {
      BlueprintManualDialog(onDismiss = { showBlueprints = false })
    }
  }
}
