package com.mindoblivion.deadlinedrive.data

/**
 * Pure (Android/Firebase-free) multiplayer policy helpers so they can be unit tested on the JVM.
 *
 * Timing contract (keep in sync with firestore.rules and docs/MULTIPLAYER-SCALING.md):
 *  - every player writes `lastSeen` at least every [PLAYER_HEARTBEAT_MS] while in a lobby
 *    (transform writes count as heartbeats; the JS keepalive is <= 3 s during a match);
 *  - the rules let a member claim host only when the host's player doc is missing or its
 *    lastSeen/updatedAt is older than 45 s server time; clients wait [PLAYER_STALE_MS] (50 s)
 *    so small clock skew does not produce rejected claims.
 */
object MultiplayerPolicy {
  const val PLAYER_HEARTBEAT_MS = 15_000L
  const val LOBBY_HEARTBEAT_MS = 30_000L
  const val PRESENCE_TICK_MS = 5_000L
  const val PLAYER_STALE_MS = 50_000L
  const val HOST_CLAIM_STAGGER_MS = 5_000L
  const val HOST_CLAIM_RETRY_MS = 15_000L
  /** A waiting lobby whose host stopped heart-beating this long ago is hidden from the browser. */
  const val WAITING_LOBBY_STALE_MS = 3 * 60_000L

  data class Presence(val uid: String, val lastSeenMs: Long?)

  fun isStale(lastSeenMs: Long?, nowMs: Long, staleMs: Long = PLAYER_STALE_MS): Boolean =
    lastSeenMs == null || nowMs - lastSeenMs > staleMs

  /** Null timestamps mean a pending server write (just created) -> not stale. */
  fun isWaitingLobbyStale(updatedAtMs: Long?, createdAtMs: Long?, nowMs: Long): Boolean {
    val t = updatedAtMs ?: createdAtMs ?: return false
    return nowMs - t > WAITING_LOBBY_STALE_MS
  }

  /**
   * Deterministic host election. Returns how long (ms) this client should wait, once the host is
   * considered gone, before trying to claim host; null when it should not claim at all.
   *
   * Candidates are the remaining members whose presence is fresh, in join order (memberUids order).
   * The lowest-joined candidate claims immediately; the k-th waits k * stagger, so a live earlier
   * candidate always wins and the transaction makes later attempts no-ops (hostId already changed).
   *
   * @param hostAbsentSinceMs when the host's player doc stopped appearing in our snapshot (the doc
   *   was deleted or is not visible to us yet); null while it is visible.
   */
  fun hostClaimDelayMs(
    myUid: String,
    hostId: String,
    memberUids: List<String>,
    presences: List<Presence>,
    nowMs: Long,
    hostAbsentSinceMs: Long?,
    staleMs: Long = PLAYER_STALE_MS,
    staggerMs: Long = HOST_CLAIM_STAGGER_MS,
  ): Long? {
    if (hostId.isBlank() || myUid == hostId || myUid !in memberUids) return null
    val byUid = presences.associateBy { it.uid }
    val hostPresence = byUid[hostId]
    val hostGone =
      if (hostPresence != null) isStale(hostPresence.lastSeenMs, nowMs, staleMs)
      else hostAbsentSinceMs != null && nowMs - hostAbsentSinceMs > staleMs
    if (!hostGone) return null
    val candidates =
      memberUids.distinct().filter { uid ->
        uid != hostId && (uid == myUid || !isStale(byUid[uid]?.lastSeenMs, nowMs, staleMs))
      }
    val rank = candidates.indexOf(myUid)
    return if (rank < 0) null else rank * staggerMs
  }

  /** When the current host leaves voluntarily: the next member in join order takes over. */
  fun nextHostOnLeave(leavingUid: String, memberUids: List<String>): String? =
    memberUids.distinct().firstOrNull { it != leavingUid }
}

/**
 * "Drop if a write is in flight, keep the latest" gate for high-frequency writes.
 *
 * offer(v) returns true when the caller now owns the writer slot and must write v, then keep
 * calling next() and writing what it returns until it returns null. While a write is in flight,
 * offer(v) returns false and v replaces any older pending value (older ones are dropped).
 */
class LatestWinsGate<T : Any> {
  private var inFlight = false
  private var pending: T? = null

  @Synchronized
  fun offer(value: T): Boolean {
    if (inFlight) {
      pending = value
      return false
    }
    inFlight = true
    return true
  }

  @Synchronized
  fun next(): T? {
    val p = pending
    pending = null
    if (p == null) inFlight = false
    return p
  }

  @Synchronized
  fun reset() {
    pending = null
    inFlight = false
  }

  @get:Synchronized
  val isBusy: Boolean
    get() = inFlight
}
