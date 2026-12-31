package com.mindoblivion.deadlinedrive.telemetry

import android.util.Log
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * App-wide telemetry sink. JS funnel events, perf summaries, JS errors and native lifecycle
 * signals (WebView render-process death, trim-memory) all flow through this interface.
 *
 * Implementations:
 *  - [LogcatTelemetry]   always on; mirrors everything to Logcat + the QA ring buffer.
 *  - FirebaseTelemetry   prepared in FirebaseTelemetry.kt, commented out until
 *                        google-services.json + Gradle deps land (see docs/TELEMETRY.md).
 *
 * All methods must be thread-safe: @JavascriptInterface calls arrive on the WebView's
 * JavaBridge thread, lifecycle callbacks on the main thread.
 */
interface Telemetry {
  /** Analytics event. [params] values are String / Long / Double (already sanitized by JS). */
  fun logEvent(name: String, params: Map<String, Any?> = emptyMap())

  /** Non-fatal error (JS error, recovered WebView crash, etc.). */
  fun recordError(message: String, stack: String = "", source: String = "", fatal: Boolean = false)

  /** Free-form breadcrumb kept for diagnostics export / crash context. */
  fun breadcrumb(message: String)

  /** Key/value that should be attached to future crash reports (device tier, quality level…). */
  fun setCustomKey(key: String, value: String) {}
}

/** One line in the QA ring buffer. */
data class TelemetryRecord(
  val timestampMs: Long,
  val kind: String, // "event" | "error" | "crumb"
  val name: String,
  val detail: String,
) {
  fun format(): String {
    val ts = ISO.get()!!.format(Date(timestampMs))
    return "$ts [$kind] $name${if (detail.isNotEmpty()) " $detail" else ""}"
  }

  private companion object {
    val ISO =
      object : ThreadLocal<SimpleDateFormat>() {
        override fun initialValue() =
          SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
          }
      }
  }
}

/** Bounded, thread-safe FIFO of the most recent telemetry records (pure JVM, unit-tested). */
class TelemetryRingBuffer(private val capacity: Int = 500, private val maxDetailChars: Int = 1500) {
  private val items = ArrayDeque<TelemetryRecord>(capacity)
  private var droppedCount = 0L

  init {
    require(capacity > 0) { "capacity must be > 0" }
  }

  @Synchronized
  fun add(record: TelemetryRecord) {
    if (items.size >= capacity) {
      items.removeFirst()
      droppedCount++
    }
    val detail = record.detail
    items.addLast(
      if (detail.length > maxDetailChars) record.copy(detail = detail.take(maxDetailChars) + "…") else record
    )
  }

  @Synchronized fun snapshot(): List<TelemetryRecord> = items.toList()

  @Synchronized fun size(): Int = items.size

  @Synchronized fun dropped(): Long = droppedCount

  @Synchronized
  fun clear() {
    items.clear()
    droppedCount = 0
  }

  /** Plain-text export for QA ("Copy diagnostics"): header, then oldest → newest. */
  fun export(header: String = ""): String {
    val snap: List<TelemetryRecord>
    val dropped: Long
    synchronized(this) {
      snap = items.toList()
      dropped = droppedCount
    }
    return buildString {
      if (header.isNotBlank()) appendLine(header.trimEnd())
      appendLine("records=${snap.size} dropped_older=$dropped")
      appendLine("----")
      snap.forEach { appendLine(it.format()) }
    }
  }
}

/** Logcat + ring buffer. Tag "DDTelemetry" — filter with `adb logcat -s DDTelemetry`. */
class LogcatTelemetry(
  private val buffer: TelemetryRingBuffer,
  private val clock: () -> Long = System::currentTimeMillis,
  private val logcatEnabled: Boolean = true,
) : Telemetry {
  override fun logEvent(name: String, params: Map<String, Any?>) {
    val detail = params.entries.joinToString(prefix = "{", postfix = "}") { "${it.key}=${it.value}" }
    buffer.add(TelemetryRecord(clock(), "event", name, detail))
    if (logcatEnabled) safeLog { Log.i(TAG, "event $name $detail") }
  }

  override fun recordError(message: String, stack: String, source: String, fatal: Boolean) {
    val detail = buildString {
      append("msg=").append(message.take(500))
      if (source.isNotBlank()) append(" src=").append(source.take(300))
      if (fatal) append(" FATAL")
      if (stack.isNotBlank()) append(" stack=").append(stack.replace('\n', '|').take(800))
    }
    buffer.add(TelemetryRecord(clock(), "error", if (fatal) "fatal" else "non_fatal", detail))
    if (logcatEnabled) safeLog { Log.e(TAG, "error $detail") }
  }

  override fun breadcrumb(message: String) {
    buffer.add(TelemetryRecord(clock(), "crumb", "log", message))
    if (logcatEnabled) safeLog { Log.d(TAG, message) }
  }

  override fun setCustomKey(key: String, value: String) {
    breadcrumb("key $key=$value")
  }

  private inline fun safeLog(block: () -> Unit) {
    try {
      block()
    } catch (_: RuntimeException) {
      // android.util.Log is a stub in plain JVM unit tests
    }
  }

  companion object {
    const val TAG = "DDTelemetry"
  }
}

/** Fans out to several sinks; one failing sink never blocks the others. */
class CompositeTelemetry(private val sinks: List<Telemetry>) : Telemetry {
  override fun logEvent(name: String, params: Map<String, Any?>) = each { it.logEvent(name, params) }

  override fun recordError(message: String, stack: String, source: String, fatal: Boolean) =
    each { it.recordError(message, stack, source, fatal) }

  override fun breadcrumb(message: String) = each { it.breadcrumb(message) }

  override fun setCustomKey(key: String, value: String) = each { it.setCustomKey(key, value) }

  private inline fun each(block: (Telemetry) -> Unit) {
    sinks.forEach {
      try {
        block(it)
      } catch (_: Throwable) {
        // swallow: telemetry must never crash the game
      }
    }
  }
}

/**
 * Process-wide access point. Defaults to Logcat + ring buffer; [install] swaps in a composite
 * (e.g. Logcat + Firebase) from Application/MainActivity once Firebase is configured.
 */
object TelemetryHub {
  val buffer = TelemetryRingBuffer(capacity = 500)

  @Volatile
  var telemetry: Telemetry = LogcatTelemetry(buffer)
    private set

  fun install(vararg extraSinks: Telemetry) {
    telemetry = CompositeTelemetry(listOf(LogcatTelemetry(buffer)) + extraSinks)
  }

  fun exportDiagnostics(header: String = ""): String = buffer.export(header)
}
