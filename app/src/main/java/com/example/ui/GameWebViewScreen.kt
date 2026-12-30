package com.example.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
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
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import com.example.data.GameSettings
import com.example.data.LobbyPlayerState
import com.example.data.MatchLobby
import com.example.ui.theme.GreaseObsidian
import com.example.ui.theme.SafetyAmber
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
) {
  private val mainHandler = Handler(Looper.getMainLooper())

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
  }
}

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
    remember(context, lobby.id) {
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
            onEngineReadyCallback = { engineReady = true },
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

            override fun onPageFinished(view: WebView, url: String?) {
              super.onPageFinished(view, url)
              pageLoaded = true
              val initJson =
                JSONObject().apply {
                  put("lobbyId", lobby.id)
                  put("seed", lobby.seed)
                  put("playerUid", currentUserId)
                  put("callsign", callsign)
                  put("humanCount", lobby.playerCount.coerceAtLeast(1L))
                  put("matchStartAtMs", lobby.matchStartAt?.toDate()?.time ?: 0L)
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
      webView.evaluateJavascript(
        "window.RustbeltEngine && window.RustbeltEngine.dispose();",
        null,
      )
      webView.stopLoading()
      webView.removeJavascriptInterface("AndroidBridge")
      webView.destroy()
    }
  }

  Box(modifier = Modifier.fillMaxSize()) {
    AndroidView(
      factory = { webView },
      modifier = Modifier.fillMaxSize(),
    )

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
            onLeaveMatch()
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
