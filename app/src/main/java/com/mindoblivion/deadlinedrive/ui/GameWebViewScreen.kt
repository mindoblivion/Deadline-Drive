package com.mindoblivion.deadlinedrive.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.LobbyPlayerState
import com.mindoblivion.deadlinedrive.data.MatchLobby
import com.mindoblivion.deadlinedrive.telemetry.Telemetry
import com.mindoblivion.deadlinedrive.telemetry.TelemetryHub
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

internal fun Context.findActivity(): Activity? {
  var current = this
  while (current is ContextWrapper) {
    if (current is Activity) return current
    current = current.baseContext
  }
  return null
}

private class RustbeltJsBridge(
  private val onSendState: (String) -> Unit,
  private val onMatchEndedCallback: (String) -> Unit,
  private val onLeaveCallback: () -> Unit,
  private val onOpenSettingsCallback: () -> Unit,
  private val onEngineReadyCallback: () -> Unit,
  private val onOnboardingCompletedCallback: () -> Unit,
  private val telemetry: Telemetry = TelemetryHub.telemetry,
) {
  private val mainHandler = Handler(Looper.getMainLooper())

  // Native-side backstop in case JS rate limiting is bypassed: max events per rolling second.
  private var rateWindowStartMs = 0L
  private var rateWindowCount = 0

  @Synchronized
  private fun allowEvent(): Boolean {
    val now = SystemClock.elapsedRealtime()
    if (now - rateWindowStartMs >= 1000L) {
      rateWindowStartMs = now
      rateWindowCount = 0
    }
    rateWindowCount++
    return rateWindowCount <= MAX_EVENTS_PER_SECOND
  }

  /** Single analytics entry point for JS: AndroidBridge.logEvent(name, jsonParams). */
  @JavascriptInterface
  fun logEvent(name: String?, jsonParams: String?) {
    val eventName = name?.trim()?.take(40)?.takeIf { it.isNotEmpty() } ?: return
    if (!allowEvent()) return
    val raw = jsonParams.orEmpty()
    if (raw.length > MAX_PARAMS_JSON_CHARS) {
      telemetry.breadcrumb("dropped oversize event $eventName (${raw.length} chars)")
      return
    }
    telemetry.logEvent(eventName, parseParams(raw))
  }

  /** JS window.onerror / unhandledrejection forwarding (already deduped + rate limited in JS). */
  @JavascriptInterface
  fun reportJsError(message: String?, stack: String?, source: String?) {
    if (!allowEvent()) return
    telemetry.recordError(
      message = message.orEmpty().ifBlank { "Unknown JS error" }.take(2000),
      stack = stack.orEmpty().take(4000),
      source = source.orEmpty().take(300),
    )
  }

  @JavascriptInterface
  fun sendPlayerState(json: String) {
    mainHandler.post { onSendState(json) }
  }

  @JavascriptInterface
  fun onPartInstalled(partId: String, totalInstalled: Int) {
    // Handled visually inside 3D engine and synced in player state / match end summary
  }

  @JavascriptInterface
  fun onMatchEnded(json: String) {
    mainHandler.post { onMatchEndedCallback(json) }
  }

  @JavascriptInterface
  fun leaveMatch() {
    mainHandler.post { onLeaveCallback() }
  }

  @JavascriptInterface
  fun openSettings() {
    mainHandler.post { onOpenSettingsCallback() }
  }

  @JavascriptInterface
  fun onEngineReady() {
    mainHandler.post { onEngineReadyCallback() }
  }

  @JavascriptInterface
  fun onOnboardingCompleted() {
    mainHandler.post { onOnboardingCompletedCallback() }
  }

  @JavascriptInterface
  fun reportDiagnostics(json: String) {
    Log.w("RustbeltDiag", json.take(600))
    telemetry.breadcrumb("diag ${json.take(600)}")
  }

  companion object {
    private const val MAX_EVENTS_PER_SECOND = 40
    private const val MAX_PARAMS_JSON_CHARS = 8_192

    /** Flat JSON object → Map of String / Long / Double (booleans become 0/1, like JS sends). */
    fun parseParams(json: String): Map<String, Any?> {
      if (json.isBlank()) return emptyMap()
      return try {
        val obj = JSONObject(json)
        buildMap {
          obj.keys().forEach { k ->
            val v = obj.opt(k)
            if (v == null || v === JSONObject.NULL) return@forEach
            when (v) {
              is Int -> put(k, v.toLong())
              is Long -> put(k, v)
              is Double -> put(k, v)
              is Float -> put(k, v.toDouble())
              is Boolean -> put(k, if (v) 1L else 0L)
              is Number -> put(k, v.toDouble())
              else -> put(k, v.toString().take(100))
            }
          }
        }
      } catch (_: Exception) {
        mapOf("raw" to json.take(100))
      }
    }
  }
}

/** Marks a WebView whose renderer died; it must only be destroyed, never called into again. */
private const val RENDER_GONE_TAG = "dd_render_process_gone"
private const val MAX_RENDERER_RECOVERIES = 2

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun GameWebViewScreen(
  lobby: MatchLobby,
  currentUserId: String,
  callsign: String,
  remotePlayers: List<LobbyPlayerState>,
  settings: GameSettings,
  onUpdateSettings: (GameSettings) -> Unit,
  onResetSettings: () -> Unit,
  onSendPlayerState: (String) -> Unit,
  onMatchEnded: (String) -> Unit,
  onLeaveMatch: () -> Unit,
) {
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  var showExitDialog by remember { mutableStateOf(false) }
  var showInGameSettings by remember { mutableStateOf(false) }
  var pageLoaded by remember { mutableStateOf(false) }
  var engineReady by remember { mutableStateOf(false) }
  var loadProgress by remember { mutableFloatStateOf(0.2f) }
  // Bumped when the WebView renderer dies so a fresh WebView is built (see onRenderProcessGone).
  var webViewGeneration by remember { mutableIntStateOf(0) }
  var rendererRecoveries by remember { mutableIntStateOf(0) }
  val telemetry = TelemetryHub.telemetry

  // Lock active racing gameplay to landscape & immersive fullscreen; restore on exit
  DisposableEffect(context) {
    val activity = context.findActivity()
    val previousOrientation = activity?.requestedOrientation ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    val window = activity?.window
    val insetsController = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
    insetsController?.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    insetsController?.hide(WindowInsetsCompat.Type.systemBars())

    onDispose {
      insetsController?.show(WindowInsetsCompat.Type.systemBars())
      activity?.requestedOrientation = previousOrientation
    }
  }

  val latestOnSendState by rememberUpdatedState(onSendPlayerState)
  val latestOnMatchEnded by rememberUpdatedState(onMatchEnded)
  val latestOnLeave by rememberUpdatedState(onLeaveMatch)
  val latestSettings by rememberUpdatedState(settings)
  val latestOnUpdateSettings by rememberUpdatedState(onUpdateSettings)

  BackHandler {
    if (showInGameSettings) {
      showInGameSettings = false
    } else {
      showExitDialog = true
    }
  }

  LaunchedEffect(engineReady) {
    if (!engineReady) {
      loadProgress = 0.35f
      delay(250L)
      loadProgress = 0.65f
      delay(350L)
      loadProgress = 0.88f
    } else {
      loadProgress = 1.0f
    }
  }

  val assetLoader =
    remember(context) {
      WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()
    }

  val webView =
    remember(context, lobby.id, webViewGeneration) {
      telemetry.breadcrumb("webview_create lobby=${lobby.id} gen=$webViewGeneration humans=${lobby.playerCount}")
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
          mediaPlaybackRequiresUserGesture = false
          mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        addJavascriptInterface(
          RustbeltJsBridge(
            onSendState = { latestOnSendState(it) },
            onMatchEndedCallback = { latestOnMatchEnded(it) },
            onLeaveCallback = { latestOnLeave() },
            onOpenSettingsCallback = { showInGameSettings = true },
            onEngineReadyCallback = {
              if (!engineReady) telemetry.breadcrumb("engine_ready gen=$webViewGeneration")
              engineReady = true
            },
            onOnboardingCompletedCallback = {
              if (!latestSettings.onboardingCompleted) {
                latestOnUpdateSettings(latestSettings.copy(onboardingCompleted = true))
              }
            },
          ),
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

            // Renderer crashed or was killed for memory (common on 3–4 GB devices under the
            // 25-car pileup). Returning true keeps the app alive; we drop the dead WebView and
            // build a new one, which re-runs initMatch. Bail to the lobby after repeated deaths.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
              val didCrash = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.didCrash() ?: true else true
              val priority =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.rendererPriorityAtExit() ?: -1 else -1
              telemetry.recordError(
                message = "WebView render process gone",
                source = "didCrash=$didCrash priorityAtExit=$priority recoveries=$rendererRecoveries",
              )
              telemetry.logEvent(
                "render_process_gone",
                mapOf("did_crash" to if (didCrash) 1L else 0L, "priority_at_exit" to priority.toLong(), "recoveries" to rendererRecoveries.toLong()),
              )
              view.tag = RENDER_GONE_TAG
              (view.parent as? ViewGroup)?.removeView(view)
              pageLoaded = false
              engineReady = false
              if (rendererRecoveries >= MAX_RENDERER_RECOVERIES) {
                telemetry.breadcrumb("render_process_gone: giving up after $rendererRecoveries recoveries")
                latestOnLeave()
              } else {
                rendererRecoveries++
                webViewGeneration++
              }
              return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
              super.onPageFinished(view, url)
              pageLoaded = true
              val currentSettings = latestSettings
              val unlocked = currentSettings.unlockedVehicleSet()
              val effectiveChassis =
                if (currentSettings.preferredChassis in unlocked) currentSettings.preferredChassis else "starter_truck"
              val initJson =
                JSONObject().apply {
                  put("lobbyId", lobby.id)
                  put("seed", lobby.seed)
                  put("playerUid", currentUserId)
                  put("callsign", callsign)
                  put("humanCount", lobby.playerCount.coerceAtLeast(1L))
                  put("matchStartAtMs", lobby.matchStartAt?.toDate()?.time ?: 0L)
                  put("preferredChassis", effectiveChassis)
                }
              view.evaluateJavascript(
                "window.RustbeltEngine && window.RustbeltEngine.initMatch($initJson);",
                null,
              )
            }
          }
        loadUrl("https://appassets.androidplatform.net/assets/game/index.html")
      }
    }

  LaunchedEffect(pageLoaded, settings) {
    if (!pageLoaded) return@LaunchedEffect
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.applySettings(${settings.toJson()});",
      null,
    )
  }

  LaunchedEffect(pageLoaded) {
    if (pageLoaded && !engineReady) {
      delay(650L)
      engineReady = true
    }
  }

  LaunchedEffect(pageLoaded, remotePlayers) {
    if (!pageLoaded) return@LaunchedEffect
    val arr = JSONArray()
    remotePlayers.forEach { rp ->
      if (rp.userId != currentUserId) {
        arr.put(
          JSONObject().apply {
            put("userId", rp.userId)
            put("callsign", rp.callsign)
            put("chassisType", rp.chassisType)
            put("x", rp.x)
            put("y", rp.y)
            put("z", rp.z)
            put("yaw", rp.yaw)
            put("speed", rp.speed)
            put("alive", rp.alive)
            // Server write time (ms) so netSync.js can dedupe re-delivered snapshots and space them by send time
            put("ts", rp.updatedAt?.toDate()?.time ?: 0L)
          }
        )
      }
    }
    webView.evaluateJavascript(
      "window.RustbeltEngine && window.RustbeltEngine.updateRemotePlayers($arr);",
      null,
    )
  }

  LaunchedEffect(pageLoaded, lobby.status, lobby.winnerId, lobby.winnerCallsign) {
    if (!pageLoaded) return@LaunchedEffect
    val winId = lobby.winnerId
    if (lobby.status == "finished" && !winId.isNullOrBlank() && winId != currentUserId) {
      val safeId = JSONObject.quote(winId)
      val safeName = JSONObject.quote(lobby.winnerCallsign?.takeIf { it.isNotBlank() } ?: "Rival")
      webView.evaluateJavascript(
        "window.RustbeltEngine && window.RustbeltEngine.onRemoteWinner && window.RustbeltEngine.onRemoteWinner($safeId, $safeName);",
        null,
      )
    }
  }

  DisposableEffect(lifecycleOwner, webView) {
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_PAUSE -> {
          telemetry.breadcrumb("lifecycle pause")
          // JS setPaused(true): stops the rAF step, suspends the AudioContext, logs abandon_stage.
          webView.evaluateJavascript(
            "window.RustbeltEngine && window.RustbeltEngine.setPaused(true);",
            null,
          )
          webView.onPause()
        }
        Lifecycle.Event.ON_RESUME -> {
          telemetry.breadcrumb("lifecycle resume")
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

    val memoryCallbacks =
      object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
          telemetry.logEvent("trim_memory", mapOf("level" to level.toLong()))
        }

        override fun onConfigurationChanged(newConfig: Configuration) = Unit

        @Deprecated("Deprecated in Java")
        override fun onLowMemory() {
          telemetry.logEvent("low_memory")
        }
      }
    context.applicationContext.registerComponentCallbacks(memoryCallbacks)

    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val focusChangeListener = AudioManager.OnAudioFocusChangeListener { change ->
      when (change) {
        AudioManager.AUDIOFOCUS_LOSS,
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
          webView.evaluateJavascript(
            "window.RustbeltEngine && window.RustbeltEngine.setAudioFocusMuted && window.RustbeltEngine.setAudioFocusMuted(true);",
            null,
          )
        }
        AudioManager.AUDIOFOCUS_GAIN -> {
          webView.evaluateJavascript(
            "window.RustbeltEngine && window.RustbeltEngine.setAudioFocusMuted && window.RustbeltEngine.setAudioFocusMuted(false);",
            null,
          )
        }
      }
    }
    val focusRequest =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioManager != null) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_GAME)
              .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
              .build()
          )
          .setOnAudioFocusChangeListener(focusChangeListener)
          .build()
          .also { audioManager.requestAudioFocus(it) }
      } else {
        @Suppress("DEPRECATION")
        audioManager?.requestAudioFocus(
          focusChangeListener,
          AudioManager.STREAM_MUSIC,
          AudioManager.AUDIOFOCUS_GAIN,
        )
        null
      }

    onDispose {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
        audioManager?.abandonAudioFocusRequest(focusRequest)
      } else {
        @Suppress("DEPRECATION")
        audioManager?.abandonAudioFocus(focusChangeListener)
      }
      lifecycleOwner.lifecycle.removeObserver(observer)
      context.applicationContext.unregisterComponentCallbacks(memoryCallbacks)
      if (webView.tag != RENDER_GONE_TAG) {
        webView.evaluateJavascript(
          "window.RustbeltEngine && window.RustbeltEngine.dispose();",
          null,
        )
      }
      webView.stopLoading()
      webView.removeJavascriptInterface("AndroidBridge")
      webView.destroy()
    }
  }

  Box(modifier = Modifier.fillMaxSize()) {
    key(webView) {
      AndroidView(
        factory = { webView },
        modifier = Modifier.fillMaxSize(),
      )
    }

    if (!engineReady) {
      LoadingScreen(progress = loadProgress)
    }

    if (showInGameSettings) {
      SettingsScreen(
        settings = settings,
        onUpdateSettings = onUpdateSettings,
        onResetDefaults = onResetSettings,
        onClose = { showInGameSettings = false },
      )
    }
  }

  if (showExitDialog) {
    AlertDialog(
      onDismissRequest = { showExitDialog = false },
      title = { Text("Leave Race?") },
      text = { Text("Exit the current Deadline Drive race and return to the cloud lobby?") },
      confirmButton = {
        Button(
          onClick = {
            showExitDialog = false
            // Let JS log abandon_stage + a final perf summary before the WebView is destroyed;
            // fall back after 400 ms if the page is hung.
            var left = false
            val finish = {
              if (!left) {
                left = true
                onLeaveMatch()
              }
            }
            try {
              webView.evaluateJavascript(
                "(window.RustbeltEngine && window.RustbeltEngine.notifyLeaving) ? window.RustbeltEngine.notifyLeaving('exit_dialog') : false;"
              ) {
                finish()
              }
            } catch (_: RuntimeException) {
              finish()
            }
            Handler(Looper.getMainLooper()).postDelayed({ finish() }, 400L)
          },
          colors =
            ButtonDefaults.buttonColors(
              containerColor = SafetyAmber,
              contentColor = GreaseObsidian,
            ),
        ) {
          Text("LEAVE")
        }
      },
      dismissButton = {
        TextButton(onClick = { showExitDialog = false }) { Text("KEEP DRIVING") }
      },
    )
  }
}
