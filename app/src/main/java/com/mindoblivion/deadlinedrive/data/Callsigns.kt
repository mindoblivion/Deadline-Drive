package com.mindoblivion.deadlinedrive.data

import kotlin.random.Random

/**
 * Privacy-safe driver callsigns ("Rust-7741"). The Google account display name is never used as a
 * callsign and is never written to Firestore; players can still pick their own callsign in the
 * garage profile.
 */
object Callsigns {
  /** Season 01: Dustfall flavoured, all ≤ 7 chars so "Word-0000" fits the 24-char rules limit. */
  val WORDS: List<String> =
    listOf(
      "Rust", "Dust", "Grit", "Mesa", "Scrap", "Ember", "Sable", "Cinder", "Gravel", "Diesel",
      "Torque", "Piston", "Rattler", "Coyote", "Haboob", "Canyon", "Arroyo", "Caliche", "Yucca",
      "Static", "Ash", "Flint", "Rivet", "Clutch", "Nitro", "Bolt", "Crank", "Tumble", "Vulture",
      "Mojave", "Sage", "Cactus",
    )

  private val PATTERN = Regex("^[A-Za-z]{2,7}-\\d{4}$")

  /** Stable callsign derived from the Firebase uid, so the pre-profile fallback is consistent. */
  fun forSeed(seed: String): String {
    // FNV-1a 32-bit: stable across JVMs/devices (String.hashCode would also be, but be explicit).
    var h = 0x811c9dc5.toInt()
    for (ch in seed) {
      h = h xor ch.code
      h *= 0x01000193
    }
    val u = h.toLong() and 0xffffffffL
    val word = WORDS[(u % WORDS.size).toInt()]
    val digits = ((u / WORDS.size) % 10_000L).toInt()
    return format(word, digits)
  }

  fun random(rng: Random = Random.Default): String =
    format(WORDS[rng.nextInt(WORDS.size)], rng.nextInt(10_000))

  fun isGenerated(callsign: String): Boolean = PATTERN.matches(callsign)

  /**
   * True when a stored callsign is (a sanitized copy of) the user's Google display name. Older
   * builds defaulted the callsign to it; such profiles are migrated to a generated callsign.
   */
  fun matchesDisplayName(callsign: String?, displayName: String?): Boolean {
    if (callsign.isNullOrBlank() || displayName.isNullOrBlank()) return false
    val stored = callsign.trim()
    val name = displayName.trim()
    return stored.equals(name.take(24), ignoreCase = true) || stored.equals(name, ignoreCase = true)
  }

  private fun format(word: String, digits: Int): String = "$word-" + digits.toString().padStart(4, '0')
}
