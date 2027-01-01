package com.mindoblivion.deadlinedrive

import com.mindoblivion.deadlinedrive.data.Callsigns
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CallsignsTest {
  @Test
  fun forSeed_isStableAndGenerated() {
    val a = Callsigns.forSeed("uid_abc123")
    assertEquals(a, Callsigns.forSeed("uid_abc123"))
    assertTrue(a, Callsigns.isGenerated(a))
    assertNotEquals(a, Callsigns.forSeed("uid_abc124"))
  }

  @Test
  fun generated_fitFirestoreRules() {
    val rng = Random(7)
    repeat(500) {
      val c = Callsigns.random(rng)
      assertTrue(c, c.length in 2..24)
      assertTrue(c, Callsigns.isGenerated(c))
    }
    Callsigns.WORDS.forEach { assertTrue(it, it.length in 2..7) }
  }

  @Test
  fun matchesDisplayName_detectsLegacyDefault() {
    assertTrue(Callsigns.matchesDisplayName("Jane Doe", "Jane Doe"))
    assertTrue(Callsigns.matchesDisplayName("jane doe ", "Jane Doe"))
    val longName = "Alexandria Catherine Montgomery-Smith"
    assertTrue(Callsigns.matchesDisplayName(longName.take(24), longName))
    assertFalse(Callsigns.matchesDisplayName("Dust-0412", "Jane Doe"))
    assertFalse(Callsigns.matchesDisplayName("Jane Doe", null))
    assertFalse(Callsigns.matchesDisplayName(null, "Jane Doe"))
  }
}
