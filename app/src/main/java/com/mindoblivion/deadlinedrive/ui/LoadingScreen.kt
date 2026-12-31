package com.mindoblivion.deadlinedrive.ui

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.mindoblivion.deadlinedrive.R
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.BrushedIron
import com.mindoblivion.deadlinedrive.ui.theme.DesertSand
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.HotAmber
import com.mindoblivion.deadlinedrive.ui.theme.MutedChrome
import com.mindoblivion.deadlinedrive.ui.theme.OxidizedRust
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.SteelTrim
import kotlinx.coroutines.delay

private val LOADING_TIPS =
  listOf(
    "UNIVERSAL SOCKETS: Any U-01 wheel, U-02 battery, or U-03 engine fits every vehicle on the map.",
    "NIGHT DRAIN: Keep your U-04 headlights ready—running beams through midnight canyons drains battery reserve.",
    "VICTORY LINE: Push through 4 highway checkpoints ahead of up to 25 rivals before the storm collapses.",
    "LADDER FRAME VS UNIBODY: Trophy pickups hold speed over loose sand; muscle interceptors rule clean asphalt.",
    "KINETIC RAMMING: Steel bull bars and bash plates boost chassis HP and collision impact against rivals.",
  )

private val LOADING_SCENES =
  listOf(
    R.drawable.img_loading_garage,
    R.drawable.img_loading_convoy,
    R.drawable.img_loading_night,
  )

private val LOADING_STAGES =
  listOf(
    "GRADING DESERT HIGHWAYS...",
    "PREPPING UNIVERSAL SOCKET BAYS...",
    "CALIBRATING ELECTROMAGNETIC STORM RING...",
    "SYNCING DRIVERS TO VICTORY LINE...",
  )

@Composable
fun LoadingScreen(
  progress: Float,
  statusLabel: String? = null,
  isPreviewMode: Boolean = false,
  onClosePreview: (() -> Unit)? = null,
) {
  val animatedProgress by
    animateFloatAsState(
      targetValue = progress.coerceIn(0f, 1f),
      animationSpec = tween(durationMillis = 320),
      label = "loadingProgress",
    )

  var tipIndex by remember { mutableIntStateOf(0) }
  var sceneIndex by remember {
    mutableIntStateOf((System.currentTimeMillis() / 5000L % LOADING_SCENES.size).toInt().coerceAtLeast(0))
  }

  LaunchedEffect(Unit) {
    while (true) {
      delay(3600L)
      tipIndex = (tipIndex + 1) % LOADING_TIPS.size
    }
  }

  LaunchedEffect(isPreviewMode) {
    while (true) {
      delay(4800L)
      sceneIndex = (sceneIndex + 1) % LOADING_SCENES.size
    }
  }

  val stageText =
    statusLabel
      ?: LOADING_STAGES[(animatedProgress * (LOADING_STAGES.size - 1)).toInt().coerceIn(0, LOADING_STAGES.lastIndex)]

  BoxWithConstraints(modifier = Modifier.fillMaxSize().background(GreaseObsidian)) {
    val isLandscape = maxWidth > maxHeight

    // Subtle dark fallback backdrop in landscape
    val heroPreviewPainter =
      if (LocalInspectionMode.current) painterResource(LOADING_SCENES[sceneIndex]) else null

    if (isLandscape) {
      AsyncImage(
        model = R.drawable.img_hero_banner,
        contentDescription = null,
        placeholder = heroPreviewPainter,
        error = heroPreviewPainter,
        contentScale = ContentScale.Crop,
        alpha = 0.2f,
        modifier = Modifier.fillMaxSize(),
      )
    }

    // Full-bleed cropped bundle loading scene (free of baked-in static progress bar)
    Crossfade(
      targetState = LOADING_SCENES[sceneIndex],
      animationSpec = tween(durationMillis = 550),
      label = "loadingSceneCrossfade",
      modifier = Modifier.fillMaxSize(),
    ) { sceneRes ->
      val previewPainter = if (LocalInspectionMode.current) painterResource(sceneRes) else null
      AsyncImage(
        model = sceneRes,
        contentDescription = "Deadline Drive loading scene",
        placeholder = previewPainter,
        error = previewPainter,
        alignment = Alignment.TopCenter,
        contentScale = if (isLandscape) ContentScale.Fit else ContentScale.Crop,
        modifier = Modifier.fillMaxSize(),
      )
    }

    // Edge vignettes for crisp status & progress readability
    Box(
      modifier =
        Modifier.fillMaxSize()
          .background(
            Brush.verticalGradient(
              0.0f to GreaseObsidian.copy(alpha = 0.72f),
              0.12f to Color.Transparent,
              0.62f to Color.Transparent,
              0.78f to GreaseObsidian.copy(alpha = 0.86f),
              0.92f to GreaseObsidian,
              1.0f to GreaseObsidian,
            )
          )
    )

    Column(
      modifier =
        Modifier.fillMaxSize()
          .widthIn(max = 560.dp)
          .align(Alignment.Center)
          .windowInsetsPadding(WindowInsets.safeDrawing)
          .padding(horizontal = 20.dp, vertical = 14.dp),
      verticalArrangement = Arrangement.SpaceBetween,
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      // Top Compact Status Strip
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Surface(
          color = BrushedIron.copy(alpha = 0.9f),
          shape = CutCornerShape(topStart = 4.dp, bottomEnd = 10.dp, topEnd = 4.dp, bottomStart = 4.dp),
          border = BorderStroke(1.dp, SafetyAmber.copy(alpha = 0.65f)),
        ) {
          Text(
            text = if (isPreviewMode) "LOADING SCENE PREVIEW" else "DEPLOYING TO GARAGE #01",
            style = MaterialTheme.typography.labelSmall,
            color = HotAmber,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
          )
        }
        Surface(
          color = BrushedIron.copy(alpha = 0.9f),
          shape = CutCornerShape(topStart = 4.dp, bottomEnd = 10.dp, topEnd = 4.dp, bottomStart = 4.dp),
          border = BorderStroke(1.dp, SteelTrim),
        ) {
          Text(
            text = "${(animatedProgress * 100).toInt()}%",
            style = MaterialTheme.typography.titleMedium,
            color = HotAmber,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
          )
        }
      }

      // Open center showcase for the bundle's "DEADLINE DRIVE" artwork & scene
      Spacer(modifier = Modifier.weight(1f))

      // Bottom Live Progress Gauge + Rotating Tip Card
      Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(
            text = stageText,
            style = MaterialTheme.typography.labelSmall,
            color = HotAmber,
          )
          Text(
            text = "5–25 DRIVERS",
            style = MaterialTheme.typography.labelSmall,
            color = MutedChrome,
          )
        }

        LinearProgressIndicator(
          progress = { animatedProgress },
          color = SafetyAmber,
          trackColor = SteelPanel,
          modifier = Modifier.fillMaxWidth().height(9.dp).clip(RoundedCornerShape(999.dp)),
        )

        Card(
          colors = CardDefaults.cardColors(containerColor = AsphaltSlate.copy(alpha = 0.94f)),
          border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.7f)),
          shape = RoundedCornerShape(14.dp),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Column(modifier = Modifier.padding(12.dp)) {
            Text(
              text = "MECHANIC & SURVIVAL BRIEFING",
              style = MaterialTheme.typography.labelSmall,
              color = OxidizedRust,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = LOADING_TIPS[tipIndex],
              style = MaterialTheme.typography.bodyMedium,
              color = DesertSand,
            )
          }
        }

        if (isPreviewMode && onClosePreview != null) {
          Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
              onClick = { tipIndex = (tipIndex + 1) % LOADING_TIPS.size },
              shape = RoundedCornerShape(12.dp),
              modifier = Modifier.weight(1f).height(48.dp).testTag("next_tip_button"),
            ) {
              Text("NEXT TIP", style = MaterialTheme.typography.labelSmall)
            }
            OutlinedButton(
              onClick = { sceneIndex = (sceneIndex + 1) % LOADING_SCENES.size },
              shape = RoundedCornerShape(12.dp),
              modifier = Modifier.weight(1f).height(48.dp).testTag("next_scene_button"),
            ) {
              Text("SCENE", style = MaterialTheme.typography.labelSmall)
            }
            Button(
              onClick = onClosePreview,
              colors =
                ButtonDefaults.buttonColors(
                  containerColor = SafetyAmber,
                  contentColor = GreaseObsidian,
                ),
              shape = RoundedCornerShape(12.dp),
              modifier = Modifier.weight(1.1f).height(48.dp).testTag("close_loading_preview_button"),
            ) {
              Text("MENU", style = MaterialTheme.typography.labelSmall)
            }
          }
        }
      }
    }
  }
}
