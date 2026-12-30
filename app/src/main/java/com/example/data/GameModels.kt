package com.example.data

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp

@Keep
@IgnoreExtraProperties
data class UserProfile(
  @DocumentId val id: String = "",
  val userId: String = "",
  val callsign: String = "Driver",
  val preferredChassis: String = "ranger_raptor",
  val wins: Long = 0L,
  val matchesPlayed: Long = 0L,
  val bestPlacement: Long = 0L,
  val partsInstalled: Long = 0L,
  val scrapCredits: Long = 250L,
  val unlockedVehiclesCsv: String = "starter_truck,ranger_raptor,bronco_raptor,wrx_rally",
  val selectedLivery: String = "stock",
  val selectedRimStyle: String = "stock_steel",
  val selectedDecal: String = "none",
  val tuningPreset: String = "balanced",
  @ServerTimestamp val createdAt: Timestamp? = null,
  @ServerTimestamp val updatedAt: Timestamp? = null,
)

@Keep
@IgnoreExtraProperties
data class MatchLobby(
  @DocumentId val id: String = "",
  val hostId: String = "",
  val hostCallsign: String = "",
  val lobbyName: String = "",
  val status: String = "waiting",
  val seed: Long = 424242L,
  val playerCount: Long = 1L,
  val maxPlayers: Long = 25L,
  val memberUids: List<String> = emptyList(),
  val stormPhase: Long = 0L,
  val winnerId: String? = null,
  val winnerCallsign: String? = null,
  val matchStartAt: Timestamp? = null,
  @ServerTimestamp val createdAt: Timestamp? = null,
  @ServerTimestamp val updatedAt: Timestamp? = null,
)

@Keep
@IgnoreExtraProperties
data class LobbyPlayerState(
  @DocumentId val id: String = "",
  val userId: String = "",
  val lobbyId: String = "",
  val callsign: String = "",
  val chassisType: String = "starter_truck",
  val memberUids: List<String> = emptyList(),
  val x: Double = 0.0,
  val y: Double = 0.0,
  val z: Double = 0.0,
  val yaw: Double = 0.0,
  val speed: Double = 0.0,
  val health: Long = 100L,
  val partsLevel: Long = 0L,
  val alive: Boolean = true,
  val placement: Long = 0L,
  val checkpointsCrossed: Long = 0L,
  /** Presence heartbeat (server time); host migration treats a doc as stale when this is old. */
  val lastSeen: Timestamp? = null,
  @ServerTimestamp val createdAt: Timestamp? = null,
  @ServerTimestamp val updatedAt: Timestamp? = null,
)

data class VehicleShowcase(
  val id: String,
  val name: String,
  val realBasis: String,
  val drivetrain: String,
  val summary: String,
  val unlockCost: Int = 0,
)

val DEFAULT_UNLOCKED_VEHICLES =
  setOf("starter_truck", "ranger_raptor", "bronco_raptor", "wrx_rally")

val VEHICLE_ROSTER =
  listOf(
    VehicleShowcase(
      id = "starter_truck",
      name = "1994 Rustbelt Hauler",
      realBasis = "Hilux / Classic Ranger",
      drivetrain = "4WD Ladder Frame",
      summary = "Stripped garage starter truck with leaf-sprung solid rear axle.",
      unlockCost = 0,
    ),
    VehicleShowcase(
      id = "ranger_raptor",
      name = "Apex Desert Pickup",
      realBasis = "2024 Ford Ranger Raptor",
      drivetrain = "4WD Live-Valve",
      summary = "Double A-arm front + Watts-link rear with 2.5\" FOX bypass shocks.",
      unlockCost = 0,
    ),
    VehicleShowcase(
      id = "bronco_raptor",
      name = "Ultra4 Trophy SUV",
      realBasis = "Ford Bronco Raptor",
      drivetrain = "4WD Ultra4",
      summary = "7-crossmember ladder frame, Dana axles, and 37\" mud-terrains.",
      unlockCost = 0,
    ),
    VehicleShowcase(
      id = "wrx_rally",
      name = "Stage Rally Boxer",
      realBasis = "Subaru WRX ARA Rally",
      drivetrain = "AWD Boxer",
      summary = "Seam-welded unibody, FIA roll cage, and symmetrical gravel grip.",
      unlockCost = 0,
    ),
    VehicleShowcase(
      id = "challenger_widebody",
      name = "Widebody V8 Interceptor",
      realBasis = "Dodge Challenger Widebody",
      drivetrain = "RWD Muscle",
      summary = "Longitudinal V8, 5-link rear cradle, and unmatched highway top speed.",
      unlockCost = 250,
    ),
    VehicleShowcase(
      id = "dakar_coupe",
      name = "Safari Hydraulic Coupe",
      realBasis = "Porsche 911 Dakar",
      drivetrain = "Rear-Engine AWD",
      summary = "Rear twin-turbo flat-six, underbody skid plates, and hydraulic lift.",
      unlockCost = 350,
    ),
    VehicleShowcase(
      id = "cargo_van",
      name = "Outback Cargo Van",
      realBasis = "Heavy Panel Van",
      drivetrain = "RWD Utility",
      summary = "High-roof cargo body with dual 110° swinging rear barn doors and deep loot bay.",
      unlockCost = 200,
    ),
    VehicleShowcase(
      id = "desert_buggy",
      name = "Dune Sand Buggy",
      realBasis = "Tubular Sand Rail",
      drivetrain = "Rear-Engine RWD",
      summary = "Open-frame roll-cage chassis with ultra-light acceleration and long-travel suspension.",
      unlockCost = 300,
    ),
  )

sealed interface UiState<out T> {
  data object Loading : UiState<Nothing>

  data class Success<T>(val data: T) : UiState<T>

  data class Error(val message: String) : UiState<Nothing>
}
