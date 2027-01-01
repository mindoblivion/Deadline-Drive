package com.mindoblivion.deadlinedrive.telemetry

// ─────────────────────────────────────────────────────────────────────────────────────────
// TODO(telemetry): Firebase Crashlytics + Analytics sink — intentionally commented out.
//
// Blocked on (owned outside this PR):
//   1. app/google-services.json for applicationId com.mindoblivion.deadlinedrive
//   2. Gradle: com.google.firebase.crashlytics plugin + firebase-crashlytics / firebase-analytics
//      dependencies (app/build.gradle.kts and gradle/libs.versions.toml are owned by the
//      build/CI agent).
// Exact steps are in docs/TELEMETRY.md. Once both land:
//   - uncomment this file,
//   - call TelemetryHub.install(FirebaseTelemetry()) in MainActivity.onCreate (before setContent).
// No NDK Crashlytics is needed: the game has no native code of its own (WebView/Three.js).
// ─────────────────────────────────────────────────────────────────────────────────────────

/*
import android.os.Bundle
import com.google.firebase.Firebase
import com.google.firebase.analytics.analytics
import com.google.firebase.crashlytics.crashlytics

class FirebaseTelemetry : Telemetry {
  private val analytics = Firebase.analytics
  private val crashlytics = Firebase.crashlytics

  override fun logEvent(name: String, params: Map<String, Any?>) {
    // JS already enforces Firebase limits (name <= 40 chars, <= 25 params, strings <= 100).
    val bundle = Bundle()
    params.forEach { (k, v) ->
      when (v) {
        is Long -> bundle.putLong(k, v)
        is Int -> bundle.putLong(k, v.toLong())
        is Double -> bundle.putDouble(k, v)
        is Float -> bundle.putDouble(k, v.toDouble())
        is Boolean -> bundle.putLong(k, if (v) 1L else 0L)
        null -> Unit
        else -> bundle.putString(k, v.toString().take(100))
      }
    }
    // perf_summary is high-volume (every 30 s) — keep it in Crashlytics logs, not Analytics.
    if (name == "perf_summary") {
      crashlytics.log("perf_summary $params")
    } else {
      analytics.logEvent(name, bundle)
      crashlytics.log("event $name")
    }
    if (name == "device_fps_bucket") {
      (params["bucket"] as? String)?.let { analytics.setUserProperty("device_fps_bucket", it) }
    }
  }

  override fun recordError(message: String, stack: String, source: String, fatal: Boolean) {
    crashlytics.setCustomKey("error_source", source.take(100))
    crashlytics.recordException(JsException(message, stack))
  }

  override fun breadcrumb(message: String) = crashlytics.log(message)

  override fun setCustomKey(key: String, value: String) = crashlytics.setCustomKey(key, value)
}

/** Groups JS errors in Crashlytics by message + first JS frame instead of by this Kotlin site. */
class JsException(message: String, jsStack: String) : RuntimeException(message) {
  init {
    stackTrace =
      jsStack
        .lineSequence()
        .map { it.trim() }
        .filter { it.startsWith("at ") || it.contains("@") }
        .take(30)
        .map { frame -> StackTraceElement("js", frame.removePrefix("at ").take(200), "game.js", -1) }
        .toList()
        .toTypedArray()
        .ifEmpty { arrayOf(StackTraceElement("js", "unknown", "game.js", -1)) }
  }
}
*/
