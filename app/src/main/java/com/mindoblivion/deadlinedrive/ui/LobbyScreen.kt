package com.mindoblivion.deadlinedrive.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.DirectionsCar
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mindoblivion.deadlinedrive.auth.signOut
import com.mindoblivion.deadlinedrive.data.GameSettings
import com.mindoblivion.deadlinedrive.data.LobbyPlayerState
import com.mindoblivion.deadlinedrive.data.MatchLobby
import com.mindoblivion.deadlinedrive.data.UiState
import com.mindoblivion.deadlinedrive.data.UserProfile
import com.mindoblivion.deadlinedrive.data.VEHICLE_ROSTER
import com.mindoblivion.deadlinedrive.data.VehicleShowcase
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.OxidizedRust
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal

@Composable
fun LobbyScreen(
  viewModel: LobbyViewModel,
  settings: GameSettings,
  onUpdateSettings: (GameSettings) -> Unit,
  onResetSettings: () -> Unit,
  onOpenSettings: () -> Unit,
  onOpenShowroom: (String) -> Unit,
  onBackToTitle: (() -> Unit)? = null,
) {
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val credentialManager = remember(context) { CredentialManager.create(context) }

  val profileState by viewModel.profileState.collectAsStateWithLifecycle()
  val waitingLobbiesState by viewModel.waitingLobbiesState.collectAsStateWithLifecycle()
  val currentLobby by viewModel.currentLobby.collectAsStateWithLifecycle()
  val lobbyPlayers by viewModel.lobbyPlayers.collectAsStateWithLifecycle()
  val isBusy by viewModel.isBusy.collectAsStateWithLifecycle()
  val actionMessage by viewModel.actionMessage.collectAsStateWithLifecycle()

  val snackbarHostState = remember { SnackbarHostState() }
  LaunchedEffect(actionMessage) {
    val msg = actionMessage
    if (msg != null) {
      snackbarHostState.showSnackbar(msg)
      viewModel.clearMessage()
    }
  }

  val activeLobby = currentLobby
  if (activeLobby != null && (activeLobby.status == "active" || activeLobby.status == "finished")) {
    GameWebViewScreen(
      lobby = activeLobby,
      currentUserId = viewModel.currentUserId,
      callsign = (profileState as? UiState.Success)?.data?.callsign ?: "Driver",
      remotePlayers = lobbyPlayers,
      settings = settings,
      onUpdateSettings = onUpdateSettings,
      onResetSettings = onResetSettings,
      onSendPlayerState = viewModel::pushWebPlayerState,
      onMatchEnded = viewModel::handleMatchEnded,
      onLeaveMatch = viewModel::leaveCurrentLobby,
    )
    return
  }

  Scaffold(
    containerColor = GreaseObsidian,
    contentWindowInsets = WindowInsets.safeDrawing,
    snackbarHost = { SnackbarHost(snackbarHostState) },
  ) { innerPadding ->
    if (activeLobby != null && activeLobby.status == "waiting") {
      StagingRoomContent(
        lobby = activeLobby,
        players = lobbyPlayers,
        currentUserId = viewModel.currentUserId,
        isBusy = isBusy,
        onStartMatch = viewModel::startCurrentLobby,
        onLeaveLobby = viewModel::leaveCurrentLobby,
        modifier = Modifier.fillMaxSize().padding(innerPadding),
      )
      return@Scaffold
    }

    if (onBackToTitle != null) {
      BackHandler { onBackToTitle() }
    }

    val profile = (profileState as? UiState.Success)?.data
    var callsignInput by remember(profile?.callsign) { mutableStateOf(profile?.callsign ?: "Driver") }
    var lobbyNameInput by remember { mutableStateOf("Deadline Highway #1") }
    var selectedChassis by
      remember(profile?.preferredChassis) {
        mutableStateOf(profile?.preferredChassis ?: "ranger_raptor")
      }

    Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
      LazyColumn(
        modifier = Modifier.fillMaxSize().widthIn(max = 680.dp).align(Alignment.TopCenter),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
      ) {
        item {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              if (onBackToTitle != null) {
                IconButton(
                  onClick = onBackToTitle,
                  modifier = Modifier.testTag("lobby_back_title_button"),
                ) {
                  Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Back to title",
                    tint = MaterialTheme.colorScheme.onSurface,
                  )
                }
              }
              Column {
                Text(
                  text = "DEADLINE DRIVE",
                  style = MaterialTheme.typography.headlineMedium,
                  color = SafetyAmber,
                )
                Text(
                  text = "Cloud Lobbies & Career Garage",
                  style = MaterialTheme.typography.bodyMedium,
                  color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
              }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
              IconButton(
                onClick = onOpenSettings,
                modifier = Modifier.testTag("lobby_settings_button"),
              ) {
                Icon(
                  imageVector = Icons.Filled.Settings,
                  contentDescription = "Game settings",
                  tint = SafetyAmber,
                )
              }
              IconButton(
                onClick = { signOut(credentialManager, scope) },
                modifier = Modifier.testTag("sign_out_button"),
              ) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ExitToApp,
                  contentDescription = "Sign out",
                  tint = MaterialTheme.colorScheme.onSurface,
                )
              }
            }
          }
        }

        item {
          DriverCareerCard(
            profile = profile,
            callsignInput = callsignInput,
            onCallsignChange = { callsignInput = it },
            onSaveProfile = {
              viewModel.updateDriverPreferences(callsignInput, selectedChassis)
            },
            isBusy = isBusy,
          )
        }

        item {
          Card(
            colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
            shape = RoundedCornerShape(18.dp),
          ) {
            Column(modifier = Modifier.padding(16.dp)) {
              Text(
                text = "DROP INTO THE DESERT",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
              )
              Spacer(modifier = Modifier.height(6.dp))
              Text(
                text =
                  "Spawn in Starter Garage #01, bolt 4 starter parts onto your truck, and raid highways & depots ahead of the storm.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
              Spacer(modifier = Modifier.height(12.dp))
              OutlinedTextField(
                value = lobbyNameInput,
                onValueChange = { lobbyNameInput = it.take(40) },
                label = { Text("Cloud Lobby Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("lobby_name_input"),
              )
              Spacer(modifier = Modifier.height(12.dp))
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                Button(
                  onClick = { viewModel.hostLobby(lobbyNameInput, autoStartSolo = true) },
                  enabled = !isBusy,
                  colors =
                    ButtonDefaults.buttonColors(
                      containerColor = SafetyAmber,
                      contentColor = GreaseObsidian,
                    ),
                  shape = RoundedCornerShape(14.dp),
                  modifier =
                    Modifier.weight(1f).height(52.dp).testTag("quick_drop_button"),
                ) {
                  Icon(Icons.Filled.PlayArrow, contentDescription = null)
                  Spacer(modifier = Modifier.width(6.dp))
                  Text("QUICK DROP", style = MaterialTheme.typography.labelLarge)
                }
                OutlinedButton(
                  onClick = { viewModel.hostLobby(lobbyNameInput, autoStartSolo = false) },
                  enabled = !isBusy,
                  border = BorderStroke(1.dp, SafetyAmber),
                  shape = RoundedCornerShape(14.dp),
                  modifier =
                    Modifier.weight(1f).height(52.dp).testTag("host_lobby_button"),
                ) {
                  Icon(Icons.Filled.Groups, contentDescription = null, tint = SafetyAmber)
                  Spacer(modifier = Modifier.width(6.dp))
                  Text(
                    "HOST LOBBY",
                    style = MaterialTheme.typography.labelLarge,
                    color = SafetyAmber,
                  )
                }
              }
            }
          }
        }

        item {
          Column {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(
                text = "REAL-WORLD ENGINEERING ROSTER",
                style = MaterialTheme.typography.labelLarge,
                color = SafetyAmber,
              )
              OutlinedButton(
                onClick = { onOpenShowroom(selectedChassis) },
                border = BorderStroke(1.dp, TelemetryTeal),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp),
                modifier = Modifier.height(48.dp).testTag("lobby_showroom_button"),
              ) {
                Icon(
                  imageVector = Icons.Filled.DirectionsCar,
                  contentDescription = null,
                  tint = TelemetryTeal,
                  modifier = Modifier.size(16.dp),
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text("3D VIEW", style = MaterialTheme.typography.labelSmall, color = TelemetryTeal)
              }
            }
            Spacer(modifier = Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
              items(VEHICLE_ROSTER, key = { it.id }) { vehicle ->
                VehicleBlueprintCard(
                  vehicle = vehicle,
                  selected = vehicle.id == selectedChassis,
                  onSelect = {
                    selectedChassis = vehicle.id
                    viewModel.updateDriverPreferences(callsignInput, vehicle.id)
                  },
                )
              }
            }
          }
        }

        item {
          Text(
            text = "OPEN CLOUD LOBBIES",
            style = MaterialTheme.typography.labelLarge,
            color = SafetyAmber,
          )
        }

        when (val state = waitingLobbiesState) {
          is UiState.Loading -> {
            item {
              Box(
                modifier = Modifier.fillMaxWidth().padding(24.dp),
                contentAlignment = Alignment.Center,
              ) {
                CircularProgressIndicator(color = SafetyAmber)
              }
            }
          }
          is UiState.Error -> {
            item {
              Card(colors = CardDefaults.cardColors(containerColor = SteelPanel)) {
                Text(
                  text = state.message,
                  color = MaterialTheme.colorScheme.error,
                  modifier = Modifier.padding(16.dp),
                )
              }
            }
          }
          is UiState.Success -> {
            if (state.data.isEmpty()) {
              item {
                Card(
                  colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
                  shape = RoundedCornerShape(14.dp),
                ) {
                  Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                  ) {
                    Icon(
                      imageVector = Icons.Filled.DirectionsCar,
                      contentDescription = null,
                      tint = OxidizedRust,
                    )
                    Text(
                      text =
                        "No open lobbies waiting right now. Tap HOST LOBBY for multiplayer or QUICK DROP to race AI scavengers immediately.",
                      style = MaterialTheme.typography.bodyMedium,
                      color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                  }
                }
              }
            } else {
              items(state.data, key = { it.id }) { lobby ->
                OpenLobbyRow(
                  lobby = lobby,
                  isBusy = isBusy,
                  onJoin = { viewModel.joinLobby(lobby.id) },
                )
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun DriverCareerCard(
  profile: UserProfile?,
  callsignInput: String,
  onCallsignChange: (String) -> Unit,
  onSaveProfile: () -> Unit,
  isBusy: Boolean,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(18.dp),
  ) {
    Column(modifier = Modifier.padding(16.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = "CAREER GARAGE",
          style = MaterialTheme.typography.labelLarge,
          color = SafetyAmber,
        )
        Surface(color = SteelPanel, shape = RoundedCornerShape(8.dp)) {
          Text(
            text = "${profile?.wins ?: 0} WINS",
            style = MaterialTheme.typography.labelSmall,
            color = TelemetryTeal,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
          )
        }
      }
      Spacer(modifier = Modifier.height(10.dp))
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        StatBox("MATCHES", "${profile?.matchesPlayed ?: 0}", Modifier.weight(1f))
        StatBox(
          "BEST RANK",
          if ((profile?.bestPlacement ?: 0L) > 0L) "#${profile?.bestPlacement}" else "--",
          Modifier.weight(1f),
        )
        StatBox("PARTS FITTED", "${profile?.partsInstalled ?: 0}", Modifier.weight(1f))
      }
      Spacer(modifier = Modifier.height(12.dp))
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        OutlinedTextField(
          value = callsignInput,
          onValueChange = { onCallsignChange(it.take(24)) },
          label = { Text("Driver Callsign") },
          singleLine = true,
          modifier = Modifier.weight(1f).testTag("callsign_input"),
        )
        Button(
          onClick = onSaveProfile,
          enabled = !isBusy && callsignInput.trim().length >= 2,
          colors = ButtonDefaults.buttonColors(containerColor = SteelPanel),
          shape = RoundedCornerShape(12.dp),
          modifier = Modifier.height(52.dp).testTag("save_callsign_button"),
        ) {
          Text("SAVE", color = SafetyAmber)
        }
      }
    }
  }
}

@Composable
private fun StatBox(label: String, value: String, modifier: Modifier = Modifier) {
  Surface(
    color = SteelPanel,
    shape = RoundedCornerShape(12.dp),
    modifier = modifier,
  ) {
    Column(
      modifier = Modifier.padding(vertical = 8.dp, horizontal = 10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      Spacer(modifier = Modifier.height(2.dp))
      Text(value, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurface)
    }
  }
}

@Composable
private fun VehicleBlueprintCard(
  vehicle: VehicleShowcase,
  selected: Boolean,
  onSelect: () -> Unit,
) {
  Card(
    onClick = onSelect,
    colors = CardDefaults.cardColors(containerColor = if (selected) SteelPanel else AsphaltSlate),
    border = BorderStroke(1.dp, if (selected) SafetyAmber else SteelPanel),
    shape = RoundedCornerShape(16.dp),
    modifier = Modifier.width(228.dp).testTag("vehicle_card_${vehicle.id}"),
  ) {
    Column(modifier = Modifier.padding(12.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Icon(
          imageVector = Icons.Filled.Speed,
          contentDescription = null,
          tint = if (selected) SafetyAmber else OxidizedRust,
          modifier = Modifier.size(18.dp),
        )
        Text(
          text = vehicle.drivetrain,
          style = MaterialTheme.typography.labelSmall,
          color = SafetyAmber,
        )
      }
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = vehicle.name,
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.onSurface,
      )
      Text(
        text = "Class: ${vehicle.vehicleClass}",
        style = MaterialTheme.typography.labelSmall,
        color = TelemetryTeal,
      )
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = vehicle.summary,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        minLines = 2,
      )
    }
  }
}

@Composable
private fun OpenLobbyRow(
  lobby: MatchLobby,
  isBusy: Boolean,
  onJoin: () -> Unit,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    shape = RoundedCornerShape(14.dp),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().padding(14.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = lobby.lobbyName,
          style = MaterialTheme.typography.titleMedium,
          color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
          text = "Host: ${lobby.hostCallsign} • ${lobby.playerCount}/${lobby.maxPlayers} Drivers (+AI Fill)",
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Button(
        onClick = onJoin,
        enabled = !isBusy,
        colors =
          ButtonDefaults.buttonColors(
            containerColor = OxidizedRust,
            contentColor = MaterialTheme.colorScheme.onSecondary,
          ),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.height(48.dp).testTag("join_lobby_${lobby.id}"),
      ) {
        Text("JOIN", fontWeight = FontWeight.Bold)
      }
    }
  }
}

@Composable
private fun StagingRoomContent(
  lobby: MatchLobby,
  players: List<LobbyPlayerState>,
  currentUserId: String,
  isBusy: Boolean,
  onStartMatch: () -> Unit,
  onLeaveLobby: () -> Unit,
  modifier: Modifier = Modifier,
) {
  BackHandler { onLeaveLobby() }

  val isHost = lobby.hostId == currentUserId
  Column(
    modifier = modifier.padding(18.dp).widthIn(max = 560.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Text(
      text = "STAGING BAY: ${lobby.lobbyName}",
      style = MaterialTheme.typography.headlineMedium,
      color = SafetyAmber,
    )
    Text(
      text =
        "Waiting for drivers (${lobby.playerCount}/${lobby.maxPlayers}). Empty seats automatically backfill with AI Scavengers when launched.",
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    Card(
      colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
      shape = RoundedCornerShape(16.dp),
      modifier = Modifier.weight(1f).fillMaxWidth(),
    ) {
      LazyColumn(
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        items(players, key = { it.userId }) { player ->
          Surface(color = SteelPanel, shape = RoundedCornerShape(12.dp)) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(12.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Filled.Build, contentDescription = null, tint = SafetyAmber, modifier = Modifier.size(18.dp))
                Text(player.callsign, style = MaterialTheme.typography.titleMedium)
              }
              Text(
                text = if (player.userId == lobby.hostId) "HOST" else "READY",
                style = MaterialTheme.typography.labelSmall,
                color = TelemetryTeal,
              )
            }
          }
        }
      }
    }

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      OutlinedButton(
        onClick = onLeaveLobby,
        enabled = !isBusy,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.weight(0.45f).height(52.dp).testTag("leave_staging_button"),
      ) {
        Text("LEAVE")
      }
      if (isHost) {
        Button(
          onClick = onStartMatch,
          enabled = !isBusy,
          colors =
            ButtonDefaults.buttonColors(
              containerColor = SafetyAmber,
              contentColor = GreaseObsidian,
            ),
          shape = RoundedCornerShape(14.dp),
          modifier = Modifier.weight(0.55f).height(52.dp).testTag("launch_match_button"),
        ) {
          Text("LAUNCH MATCH", style = MaterialTheme.typography.labelLarge)
        }
      } else {
        Surface(
          color = SteelPanel,
          shape = RoundedCornerShape(14.dp),
          modifier = Modifier.weight(0.55f).height(52.dp),
        ) {
          Box(contentAlignment = Alignment.Center) {
            Text("WAITING FOR HOST...", style = MaterialTheme.typography.labelLarge, color = SafetyAmber)
          }
        }
      }
    }
  }
}
