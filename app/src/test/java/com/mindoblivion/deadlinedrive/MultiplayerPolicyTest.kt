package com.mindoblivion.deadlinedrive

import com.mindoblivion.deadlinedrive.data.LatestWinsGate
import com.mindoblivion.deadlinedrive.data.MultiplayerPolicy
import com.mindoblivion.deadlinedrive.data.MultiplayerPolicy.Presence
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MultiplayerPolicyTest {
  private val now = 1_000_000_000L
  private val fresh = now - 2_000L
  private val stale = now - 120_000L
  private val members = listOf("host", "a", "b", "c")

  @Test
  fun freshHost_noClaim() {
    val p = listOf(Presence("host", fresh), Presence("a", fresh), Presence("b", fresh))
    assertNull(MultiplayerPolicy.hostClaimDelayMs("a", "host", members, p, now, null))
  }

  @Test
  fun staleHost_lowestJoinedFreshClaimsFirst_othersStaggered() {
    val p = listOf(Presence("host", stale), Presence("a", fresh), Presence("b", fresh), Presence("c", fresh))
    assertEquals(0L, MultiplayerPolicy.hostClaimDelayMs("a", "host", members, p, now, null))
    assertEquals(5_000L, MultiplayerPolicy.hostClaimDelayMs("b", "host", members, p, now, null))
    assertEquals(10_000L, MultiplayerPolicy.hostClaimDelayMs("c", "host", members, p, now, null))
  }

  @Test
  fun staleEarlierMembersAreSkipped() {
    val p = listOf(Presence("host", stale), Presence("a", stale), Presence("b", fresh))
    assertEquals(0L, MultiplayerPolicy.hostClaimDelayMs("b", "host", members, p, now, null))
  }

  @Test
  fun missingHostDoc_waitsForStaleWindow() {
    val p = listOf(Presence("a", fresh))
    assertNull(MultiplayerPolicy.hostClaimDelayMs("a", "host", members, p, now, now - 10_000L))
    assertNull(MultiplayerPolicy.hostClaimDelayMs("a", "host", members, p, now, null))
    assertEquals(0L, MultiplayerPolicy.hostClaimDelayMs("a", "host", members, p, now, now - 60_000L))
  }

  @Test
  fun hostAndNonMembersNeverClaim() {
    val p = listOf(Presence("host", stale), Presence("a", fresh))
    assertNull(MultiplayerPolicy.hostClaimDelayMs("host", "host", members, p, now, null))
    assertNull(MultiplayerPolicy.hostClaimDelayMs("intruder", "host", members, p, now, null))
  }

  @Test
  fun waitingLobbyStaleness() {
    assertFalse(MultiplayerPolicy.isWaitingLobbyStale(null, null, now))
    assertFalse(MultiplayerPolicy.isWaitingLobbyStale(now - 60_000L, null, now))
    assertTrue(MultiplayerPolicy.isWaitingLobbyStale(now - 4 * 60_000L, null, now))
    assertTrue(MultiplayerPolicy.isWaitingLobbyStale(null, now - 10 * 60_000L, now))
  }

  @Test
  fun nextHostOnLeave_isNextInJoinOrder() {
    assertEquals("a", MultiplayerPolicy.nextHostOnLeave("host", members))
    assertNull(MultiplayerPolicy.nextHostOnLeave("host", listOf("host")))
  }

  @Test
  fun latestWinsGate_dropsIntermediateKeepsLatest() {
    val gate = LatestWinsGate<Int>()
    assertTrue(gate.offer(1)) // caller owns the slot and writes 1
    assertFalse(gate.offer(2)) // in flight -> parked
    assertFalse(gate.offer(3)) // replaces 2
    assertEquals(3, gate.next()) // writer flushes the latest only
    assertNull(gate.next()) // nothing pending -> slot released
    assertFalse(gate.isBusy)
    assertTrue(gate.offer(4))
    gate.reset()
    assertTrue(gate.offer(5))
  }
}
