package com.mindoblivion.deadlinedrive.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.HourglassTop
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.mindoblivion.deadlinedrive.R
import com.mindoblivion.deadlinedrive.data.UserProfile
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.BrushedIron
import com.mindoblivion.deadlinedrive.ui.theme.BurntSiennaBorder
import com.mindoblivion.deadlinedrive.ui.theme.DeepRustInset
import com.mindoblivion.deadlinedrive.ui.theme.DesertSand
import com.mindoblivion.deadlinedrive.ui.theme.EmberOrange
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.HotAmber
import com.mindoblivion.deadlinedrive.ui.theme.JetBrainsMonoFamily
import com.mindoblivion.deadlinedrive.ui.theme.MutedChrome
import com.mindoblivion.deadlinedrive.ui.theme.OxidizedRust
import com.mindoblivion.deadlinedrive.ui.theme.RacingSansOneFamily
import com.mindoblivion.deadlinedrive.ui.theme.RussoOneFamily
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.SteelTrim
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal

private val ChamferBadgeShape =
  CutCornerShape(topStart = 4.dp, bottomEnd = 10.dp, topEnd = 4.dp, bottomStart = 4.dp)
private val ChamferPlayShape =
  CutCornerShape(topStart = 16.dp, bottomEnd = 16.dp, topEnd = 6.dp, bottomStart = 6.dp)
private val ChamferIronShape =
  CutCornerShape(topStart = 10.dp, bottomEnd = 10.dp, topEnd = 4.dp, bottomStart = 4.dp)

@Composable
fun TitleScreen(
  profile: UserProfile?,
  fallbackCallsign: String,
  scrapCredits: Int = 250,
  dailyChallengeLabel: String = "",
  dailyModifierLabel: String = "",
  dailyTargetSec: Int = 0,
  dailyRewardScrap: Int = 0,
  dailyCompleted: Boolean = false,
  onStartDailyChallenge: () -> Unit = {},
  onQuickRace: () -> Unit = {},
  onEnterLobby: () -> Unit,
  onOpenShowroom: () -> Unit,
  onOpenSettings: () -> Unit,
  onPreviewLoading: () -> Unit,
  onSignOut: () -> Unit,
  showCloudLobbyButton: Boolean = true,
  showSignOutButton: Boolean = true,
  editionLabel: String = "",
  localMatchesPlayed: Int = 0,
  localWins: Int = 0,
) {
  val callsign = profile?.callsign?.ifBlank { fallbackCallsign } ?: fallbackCallsign
  var showLoreDialog by remember { mutableStateOf(false) }
  var showBlueprintsDialog by remember { mutableStateOf(false) }

  val posterPreviewPainter =
    if (LocalInspectionMode.current) painterResource(R.drawable.img_title_poster) else null
  val heroPreviewPainter =
    if (LocalInspectionMode.current) painterResource(R.drawable.img_hero_banner) else null

  BoxWithConstraints(modifier = Modifier.fillMaxSize().background(GreaseObsidian)) {
    val isLandscape = maxWidth > maxHeight

    if (!isLandscape) {
      // Portrait: Full-bleed cropped poster artwork anchored at top-center, fading cleanly behind bottom dock
      AsyncImage(
        model = R.drawable.img_title_poster,
        contentDescription = "Deadline Drive title poster",
        placeholder = posterPreviewPainter,
        error = posterPreviewPainter,
        alignment = Alignment.TopCenter,
        contentScale = ContentScale.Crop,
        modifier = Modifier.fillMaxWidth().fillMaxHeight(0.84f).align(Alignment.TopCenter),
      )

      Box(
        modifier =
          Modifier.fillMaxSize()
            .background(
              Brush.verticalGradient(
                0.0f to GreaseObsidian.copy(alpha = 0.72f),
                0.09f to Color.Transparent,
                0.56f to Color.Transparent,
                0.72f to GreaseObsidian.copy(alpha = 0.88f),
                0.82f to GreaseObsidian,
                1.0f to GreaseObsidian,
              )
            )
      )

      Column(
        modifier =
          Modifier.fillMaxWidth()
            .widthIn(max = 540.dp)
            .align(Alignment.TopCenter)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .verticalScroll(rememberScrollState())
            .heightIn(min = maxHeight - 48.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.SpaceBetween,
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        TitleTopBar(
          callsign = callsign,
          scrapCredits = scrapCredits,
          showSignOutButton = showSignOutButton,
          onOpenSettings = onOpenSettings,
          onSignOut = onSignOut,
        )

        // Open middle showcase so DEADLINE DRIVE logo, 25 DRIVERS. 1 VICTORY LINE., highway convoy, and rig #07 shine
        Spacer(modifier = Modifier.height(220.dp))

        TitleBottomActionDock(
          profile = profile,
          dailyChallengeLabel = dailyChallengeLabel,
          dailyModifierLabel = dailyModifierLabel,
          dailyTargetSec = dailyTargetSec,
          dailyRewardScrap = dailyRewardScrap,
          dailyCompleted = dailyCompleted,
          showCloudLobbyButton = showCloudLobbyButton,
          editionLabel = editionLabel,
          localMatchesPlayed = localMatchesPlayed,
          localWins = localWins,
          onStartDailyChallenge = onStartDailyChallenge,
          onQuickRace = onQuickRace,
          onOpenShowroom = onOpenShowroom,
          onOpenSettings = onOpenSettings,
          onEnterLobby = onEnterLobby,
          onOpenBlueprints = { showBlueprintsDialog = true },
          onOpenLore = { showLoreDialog = true },
          onPreviewLoading = onPreviewLoading,
        )
      }
    } else {
      // Landscape / Tablet: Subtle desert backdrop + Framed full poster left + Action Dock right
      AsyncImage(
        model = R.drawable.img_hero_banner,
        contentDescription = null,
        placeholder = heroPreviewPainter,
        error = heroPreviewPainter,
        contentScale = ContentScale.Crop,
        alpha = 0.28f,
        modifier = Modifier.fillMaxSize(),
      )
      Box(
        modifier =
          Modifier.fillMaxSize()
            .background(
              Brush.horizontalGradient(
                listOf(GreaseObsidian.copy(alpha = 0.68f), GreaseObsidian.copy(alpha = 0.92f))
              )
            )
      )

      Column(
        modifier =
          Modifier.fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        TitleTopBar(
          callsign = callsign,
          scrapCredits = scrapCredits,
          showSignOutButton = showSignOutButton,
          onOpenSettings = onOpenSettings,
          onSignOut = onSignOut,
        )

        Row(
          modifier = Modifier.fillMaxSize(),
          horizontalArrangement = Arrangement.spacedBy(18.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Box(
            modifier =
              Modifier.weight(1f)
                .fillMaxHeight()
                .clip(RoundedCornerShape(18.dp))
                .border(1.dp, SafetyAmber.copy(alpha = 0.4f), RoundedCornerShape(18.dp)),
            contentAlignment = Alignment.Center,
          ) {
            AsyncImage(
              model = R.drawable.img_title_poster,
              contentDescription = "Deadline Drive title poster",
              placeholder = posterPreviewPainter,
              error = posterPreviewPainter,
              contentScale = ContentScale.Crop,
              alignment = Alignment.TopCenter,
              modifier = Modifier.fillMaxSize(),
            )
          }

          Column(
            modifier = Modifier.weight(1.1f).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.Center,
          ) {
            TitleBottomActionDock(
              profile = profile,
              dailyChallengeLabel = dailyChallengeLabel,
              dailyModifierLabel = dailyModifierLabel,
              dailyTargetSec = dailyTargetSec,
              dailyRewardScrap = dailyRewardScrap,
              dailyCompleted = dailyCompleted,
              showCloudLobbyButton = showCloudLobbyButton,
              editionLabel = editionLabel,
              localMatchesPlayed = localMatchesPlayed,
              localWins = localWins,
              onStartDailyChallenge = onStartDailyChallenge,
              onQuickRace = onQuickRace,
              onOpenShowroom = onOpenShowroom,
              onOpenSettings = onOpenSettings,
              onEnterLobby = onEnterLobby,
              onOpenBlueprints = { showBlueprintsDialog = true },
              onOpenLore = { showLoreDialog = true },
              onPreviewLoading = onPreviewLoading,
            )
          }
        }
      }
    }

    if (showBlueprintsDialog) {
      BlueprintManualDialog(onDismiss = { showBlueprintsDialog = false })
    }

    if (showLoreDialog) {
      AlertDialog(
        onDismissRequest = { showLoreDialog = false },
        title = { Text("The Dustfall Chronicle & Lore", color = SafetyAmber) },
        text = {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
              "THE GRID EMP COLLAPSE (2042)",
              style = MaterialTheme.typography.labelMedium,
              color = TelemetryTeal,
            )
            Text(
              "Experimental deep-earth geothermal drilling into the Permian Basin's basalt crust ruptured a subterranean fault line, interacting with severe solar radiation. Modern computers, ECUs, and digital infrastructure were instantly vaporized across West Texas.",
              style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(modifier = Modifier.height(2.dp))
            Text(
              "THE MAGNETO-STORM",
              style = MaterialTheme.typography.labelMedium,
              color = SafetyAmber,
            )
            Text(
              "The cataclysm birthed the 'Electromagnetic Titan'—a rolling, high-voltage atmospheric vortex that slowly collapses inward. It fuses engine blocks, scrambles wiring, and vaporizes anything caught outside its shrinking containment perimeter.",
              style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(modifier = Modifier.height(2.dp))
            Text(
              "THE DEADLINE DRIVE",
              style = MaterialTheme.typography.labelMedium,
              color = OxidizedRust,
            )
            Text(
              "With digital tech dead, survival belongs to mechanical mechanics. Up to 25 drivers wrench universal-socket iron horses—from diesel utility trucks to rally boxers and dune buggies—scavenging garages along FM-170 and US-385 to reach the Victory Line ahead of the storm.",
              style = MaterialTheme.typography.bodyMedium,
            )
          }
        },
        confirmButton = {
          Button(
            onClick = { showLoreDialog = false },
            colors = ButtonDefaults.buttonColors(containerColor = SafetyAmber, contentColor = GreaseObsidian),
          ) {
            Text("CLOSE CODEX")
          }
        },
        containerColor = AsphaltSlate,
        shape = RoundedCornerShape(18.dp),
      )
    }
  }
}

@Composable
private fun TitleTopBar(
  callsign: String,
  scrapCredits: Int,
  showSignOutButton: Boolean,
  onOpenSettings: () -> Unit,
  onSignOut: () -> Unit,
) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Surface(
      color = BrushedIron.copy(alpha = 0.92f),
      shape = ChamferBadgeShape,
      border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.9f)),
    ) {
      Row(
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Surface(color = TelemetryTeal, shape = CircleShape, modifier = Modifier.size(8.dp)) {}
        Text(
          text = "${callsign.uppercase()} • $scrapCredits SCRAP",
          style = MaterialTheme.typography.labelSmall,
          color = DesertSand,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }

    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
      Surface(
        color = BrushedIron.copy(alpha = 0.92f),
        shape = ChamferBadgeShape,
        border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.9f)),
      ) {
        IconButton(
          onClick = onOpenSettings,
          modifier = Modifier.testTag("title_top_settings_button"),
        ) {
          Icon(
            imageVector = Icons.Filled.Settings,
            contentDescription = "Open settings menu",
            tint = SafetyAmber,
            modifier = Modifier.size(21.dp),
          )
        }
      }
      if (showSignOutButton) {
        Surface(
          color = BrushedIron.copy(alpha = 0.92f),
          shape = ChamferBadgeShape,
          border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.9f)),
        ) {
          IconButton(
            onClick = onSignOut,
            modifier = Modifier.testTag("title_sign_out_button"),
          ) {
            Icon(
              imageVector = Icons.AutoMirrored.Filled.ExitToApp,
              contentDescription = "Sign out",
              tint = DesertSand,
              modifier = Modifier.size(21.dp),
            )
          }
        }
      }
    }
  }
}

@Composable
private fun TitleBottomActionDock(
  profile: UserProfile?,
  dailyChallengeLabel: String,
  dailyModifierLabel: String,
  dailyTargetSec: Int,
  dailyRewardScrap: Int,
  dailyCompleted: Boolean,
  showCloudLobbyButton: Boolean,
  editionLabel: String,
  localMatchesPlayed: Int,
  localWins: Int,
  onStartDailyChallenge: () -> Unit,
  onQuickRace: () -> Unit,
  onOpenShowroom: () -> Unit,
  onOpenSettings: () -> Unit,
  onEnterLobby: () -> Unit,
  onOpenBlueprints: () -> Unit,
  onOpenLore: () -> Unit,
  onPreviewLoading: () -> Unit,
) {
  Column(
    modifier = Modifier.fillMaxWidth(),
    verticalArrangement = Arrangement.spacedBy(9.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // Compact Career Strip
    Surface(
      color = BrushedIron.copy(alpha = 0.9f),
      border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.75f)),
      shape = ChamferIronShape,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 7.dp, horizontal = 12.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
      ) {
        TitleStatItem("MATCHES", "${profile?.matchesPlayed ?: localMatchesPlayed}")
        TitleStatItem("WINS", "${profile?.wins ?: localWins}", highlight = true)
        TitleStatItem(
          "BEST",
          if ((profile?.bestPlacement ?: 0L) > 0L) "#${profile?.bestPlacement}" else "--",
        )
        TitleStatItem("PARTS", "${profile?.partsInstalled ?: 0}")
      }
    }

    // Daily Time Trial Card
    if (dailyChallengeLabel.isNotBlank() && dailyTargetSec > 0) {
      val mm = dailyTargetSec / 60
      val ss = (dailyTargetSec % 60).toString().padStart(2, '0')
      Surface(
        color = BrushedIron.copy(alpha = 0.94f),
        shape = ChamferIronShape,
        border =
          BorderStroke(
            1.2.dp,
            if (dailyCompleted) TelemetryTeal.copy(alpha = 0.85f) else SafetyAmber.copy(alpha = 0.72f),
          ),
        onClick = onStartDailyChallenge,
        modifier = Modifier.fillMaxWidth().testTag("title_daily_challenge_card"),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(modifier = Modifier.weight(1f)) {
            val modSuffix =
              if (dailyModifierLabel.isNotBlank() && dailyModifierLabel != "STANDARD")
                " • $dailyModifierLabel"
              else ""
            Text(
              text =
                if (dailyCompleted) "DAILY TRIAL COMPLETE"
                else "DAILY TRIAL • $dailyChallengeLabel$modSuffix",
              style = MaterialTheme.typography.labelSmall,
              color = if (dailyCompleted) TelemetryTeal else HotAmber,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            Text(
              text = "Target $mm:$ss • Beat the ghost for bonus scrap",
              style = MaterialTheme.typography.bodyMedium,
              color = MutedChrome,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          Spacer(modifier = Modifier.width(8.dp))
          Surface(
            color =
              if (dailyCompleted) TelemetryTeal.copy(alpha = 0.22f)
              else SafetyAmber.copy(alpha = 0.22f),
            shape = RoundedCornerShape(6.dp),
          ) {
            Text(
              text = if (dailyCompleted) "DONE" else "+$dailyRewardScrap",
              style = MaterialTheme.typography.labelSmall,
              color = if (dailyCompleted) TelemetryTeal else HotAmber,
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
            )
          }
        }
      }
    }

    // Hero CTA: PLAY
    HeroPlayButton(
      onClick = onQuickRace,
      modifier = Modifier.fillMaxWidth().testTag("title_quick_race_button"),
    )

    // Twin Beveled Steel Row: GARAGE & SETTINGS
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      BeveledSteelButton(
        label = "GARAGE",
        icon = Icons.Filled.Build,
        accentColor = SafetyAmber,
        onClick = onOpenShowroom,
        modifier = Modifier.weight(1f).testTag("title_showroom_button"),
      )
      BeveledSteelButton(
        label = "SETTINGS",
        icon = Icons.Filled.Settings,
        accentColor = MutedChrome,
        onClick = onOpenSettings,
        modifier = Modifier.weight(1f).testTag("title_settings_button"),
      )
    }

    // Secondary Utility Row: optional CLOUD LOBBIES + BLUEPRINTS + LORE + LOAD
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      if (showCloudLobbyButton) {
        BeveledSteelButton(
          label = "LOBBIES",
          icon = Icons.Filled.Groups,
          accentColor = TelemetryTeal,
          borderColor = TelemetryTeal.copy(alpha = 0.65f),
          heightDp = 48,
          onClick = onEnterLobby,
          modifier = Modifier.weight(1.15f).testTag("title_enter_lobby_button"),
        )
      }
      BeveledSteelButton(
        label = "SPECS",
        icon = Icons.Filled.Description,
        accentColor = HotAmber,
        borderColor = HotAmber.copy(alpha = 0.55f),
        heightDp = 48,
        onClick = onOpenBlueprints,
        modifier = Modifier.weight(1f).testTag("title_blueprints_button"),
      )
      BeveledSteelButton(
        label = "LORE",
        icon = Icons.Filled.Info,
        accentColor = MutedChrome,
        heightDp = 48,
        onClick = onOpenLore,
        modifier = Modifier.weight(0.85f).testTag("title_lore_button"),
      )
      BeveledSteelButton(
        label = "LOAD",
        icon = Icons.Filled.HourglassTop,
        accentColor = MutedChrome,
        heightDp = 48,
        onClick = onPreviewLoading,
        modifier = Modifier.weight(0.85f).testTag("title_loading_preview_button"),
      )
    }

    val footerText =
      if (editionLabel.isNotBlank()) "v1.0.0  •  SEASON 01 : DUSTFALL  •  $editionLabel"
      else "v1.0.0  •  SEASON 01 : DUSTFALL"
    Text(
      text = footerText,
      style =
        TextStyle(
          fontFamily = JetBrainsMonoFamily,
          fontWeight = FontWeight.Bold,
          fontSize = 10.sp,
          letterSpacing = 1.6.sp,
          color = MutedChrome.copy(alpha = 0.78f),
        ),
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 2.dp),
    )
  }
}

@Composable
private fun HeroPlayButton(
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val borderGradient = Brush.linearGradient(listOf(HotAmber, BurntSiennaBorder, HotAmber))
  val fillGradient = Brush.horizontalGradient(listOf(HotAmber, SafetyAmber, EmberOrange))

  Box(
    modifier =
      modifier
        .height(62.dp)
        .clip(ChamferPlayShape)
        .background(fillGradient)
        .border(BorderStroke(2.dp, borderGradient), ChamferPlayShape)
        .drawBehind {
          val tickW = 7.dp.toPx()
          val tickH = 8.dp.toPx()
          val gap = 4.dp.toPx()
          for (i in 0 until 4) {
            val leftX = 16.dp.toPx() + i * (tickW + gap)
            drawLine(
              color = Color.Black.copy(alpha = 0.42f),
              start = Offset(leftX, size.height - 3.dp.toPx()),
              end = Offset(leftX + tickW, size.height - tickH - 3.dp.toPx()),
              strokeWidth = 3.dp.toPx(),
            )
            val rightX = size.width - 22.dp.toPx() - i * (tickW + gap)
            drawLine(
              color = Color.Black.copy(alpha = 0.42f),
              start = Offset(rightX, size.height - 3.dp.toPx()),
              end = Offset(rightX + tickW, size.height - tickH - 3.dp.toPx()),
              strokeWidth = 3.dp.toPx(),
            )
          }
        }
        .clickable(onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.Center,
      modifier = Modifier.padding(horizontal = 20.dp),
    ) {
      Surface(
        color = DeepRustInset.copy(alpha = 0.85f),
        shape = CutCornerShape(6.dp),
        border = BorderStroke(1.dp, HotAmber.copy(alpha = 0.55f)),
      ) {
        Icon(
          imageVector = Icons.Filled.PlayArrow,
          contentDescription = null,
          tint = Color.White,
          modifier = Modifier.padding(horizontal = 7.dp, vertical = 5.dp).size(26.dp),
        )
      }
      Spacer(modifier = Modifier.width(14.dp))
      Text(
        text = "PLAY",
        style =
          TextStyle(
            fontFamily = RacingSansOneFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 29.sp,
            letterSpacing = 3.sp,
            color = Color.White,
            shadow = Shadow(color = Color.Black.copy(alpha = 0.6f), offset = Offset(0f, 3f), blurRadius = 6f),
          ),
      )
      Spacer(modifier = Modifier.width(12.dp))
      Surface(
        color = Color.Black.copy(alpha = 0.28f),
        shape = RoundedCornerShape(4.dp),
      ) {
        Text(
          text = "SOLO vs AI",
          style =
            TextStyle(
              fontFamily = JetBrainsMonoFamily,
              fontWeight = FontWeight.Bold,
              fontSize = 10.sp,
              letterSpacing = 0.8.sp,
              color = Color.White.copy(alpha = 0.92f),
            ),
          modifier = Modifier.padding(horizontal = 7.dp, vertical = 4.dp),
        )
      }
    }
  }
}

@Composable
private fun BeveledSteelButton(
  label: String,
  icon: ImageVector,
  accentColor: Color,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  borderColor: Color = SteelTrim.copy(alpha = 0.9f),
  heightDp: Int = 52,
) {
  Surface(
    onClick = onClick,
    color = Color.Transparent,
    shape = ChamferIronShape,
    border = BorderStroke(1.2.dp, borderColor),
    modifier = modifier.height(heightDp.dp),
  ) {
    Box(
      modifier =
        Modifier.fillMaxSize()
          .background(
            Brush.verticalGradient(listOf(SteelPanel.copy(alpha = 0.95f), BrushedIron.copy(alpha = 0.96f)))
          ),
      contentAlignment = Alignment.Center,
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
        modifier = Modifier.padding(PaddingValues(horizontal = 8.dp)),
      ) {
        Icon(
          imageVector = icon,
          contentDescription = null,
          tint = accentColor,
          modifier = Modifier.size(17.dp),
        )
        Spacer(modifier = Modifier.width(5.dp))
        Text(
          text = label,
          style =
            TextStyle(
              fontFamily = RussoOneFamily,
              fontSize = 12.sp,
              letterSpacing = 0.8.sp,
              color = DesertSand,
            ),
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
    }
  }
}

@Composable
private fun TitleStatItem(label: String, value: String, highlight: Boolean = false) {
  Column(horizontalAlignment = Alignment.CenterHorizontally) {
    Text(
      text = label,
      style = MaterialTheme.typography.labelSmall,
      color = MutedChrome,
    )
    Spacer(modifier = Modifier.height(1.dp))
    Text(
      text = value,
      style = MaterialTheme.typography.titleLarge,
      color = if (highlight) TelemetryTeal else HotAmber,
    )
  }
}
