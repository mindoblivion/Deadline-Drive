package com.mindoblivion.deadlinedrive.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TelemetryRingBufferTest {
  @Test
  fun keepsNewestRecordsAndCountsDropped() {
    val buf = TelemetryRingBuffer(capacity = 3)
    (1..5).forEach { buf.add(TelemetryRecord(it.toLong(), "event", "e$it", "")) }
    assertEquals(listOf("e3", "e4", "e5"), buf.snapshot().map { it.name })
    assertEquals(2L, buf.dropped())
  }

  @Test
  fun truncatesLongDetailAndExportsHeaderFirst() {
    val buf = TelemetryRingBuffer(capacity = 10, maxDetailChars = 8)
    buf.add(TelemetryRecord(0L, "error", "non_fatal", "0123456789ABCDEF"))
    val out = buf.export("HEADER")
    val lines = out.lines()
    assertEquals("HEADER", lines[0])
    assertTrue(lines[1].startsWith("records=1"))
    assertTrue(out.contains("1970-01-01T00:00:00.000Z [error] non_fatal 01234567…"))
  }

  @Test
  fun logcatTelemetryWritesToBufferWithoutAndroidRuntime() {
    val buf = TelemetryRingBuffer(capacity = 10)
    val t = LogcatTelemetry(buf, clock = { 42L }, logcatEnabled = false)
    t.logEvent("match_finished", mapOf("placement" to 3L))
    t.recordError("TypeError: x", "at a\nat b", "game.js:1:1")
    val snap = buf.snapshot()
    assertEquals(2, snap.size)
    assertEquals("{placement=3}", snap[0].detail)
    assertTrue(snap[1].detail.contains("stack=at a|at b"))
  }

  @Test
  fun compositeSurvivesFailingSink() {
    val buf = TelemetryRingBuffer(capacity = 10)
    val boom =
      object : Telemetry {
        override fun logEvent(name: String, params: Map<String, Any?>) {
          throw IllegalStateException("sink down")
        }
        override fun recordError(message: String, stack: String, source: String, fatal: Boolean) = Unit
        override fun breadcrumb(message: String) = Unit
      }
    CompositeTelemetry(listOf(boom, LogcatTelemetry(buf, logcatEnabled = false))).logEvent("x")
    assertEquals(1, buf.size())
  }
}
