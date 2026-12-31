package com.mindoblivion.deadlinedrive.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.mindoblivion.deadlinedrive.R
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.BrushedIron
import com.mindoblivion.deadlinedrive.ui.theme.DesertSand
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.HazardRed
import com.mindoblivion.deadlinedrive.ui.theme.HotAmber
import com.mindoblivion.deadlinedrive.ui.theme.MutedChrome
import com.mindoblivion.deadlinedrive.ui.theme.OxidizedRust
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SocketBlue
import com.mindoblivion.deadlinedrive.ui.theme.SocketPurple
import com.mindoblivion.deadlinedrive.ui.theme.SocketYellow
import com.mindoblivion.deadlinedrive.ui.theme.SteelPanel
import com.mindoblivion.deadlinedrive.ui.theme.SteelTrim
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal

private data class BlueprintSheet(
  val tabLabel: String,
  val title: String,
  val subtitle: String,
  val drawableRes: Int,
)

private val BLUEPRINT_SHEETS =
  listOf(
    BlueprintSheet(
      tabLabel = "8-RIG ROSTER",
      title = "8-Vehicle Universal Socket Grid",
      subtitle = "All 8 chassis share identical mechanical socket points (LVL 01–05).",
      drawableRes = R.drawable.img_bp_roster,
    ),
    BlueprintSheet(
      tabLabel = "PARTS CATALOG",
      title = "Universal Parts Catalog (Sheet 1/3)",
      subtitle = "Tiers 1–3 upgrade performance without locking fitment.",
      drawableRes = R.drawable.img_bp_catalog,
    ),
    BlueprintSheet(
      tabLabel = "ONE WHEEL FITS ALL",
      title = "Cross-Chassis Compatibility (Sheet 2/3)",
      subtitle = "Scavenge any wheel, battery, or headlight—bolt straight onto any rig.",
      drawableRes = R.drawable.img_bp_wheels,
    ),
    BlueprintSheet(
      tabLabel = "SOCKET STANDARD",
      title = "Technical Socket Standard (Sheet 3/3)",
      subtitle = "Color-coded snap-on/snap-off hub, tray, engine, light, and fuel specs.",
      drawableRes = R.drawable.img_bp_sockets,
    ),
  )

private data class SocketLegendItem(
  val code: String,
  val part: String,
  val color: Color,
)

private val SOCKET_LEGEND =
  listOf(
    SocketLegendItem("U-01", "Wheel", SocketBlue),
    SocketLegendItem("U-02", "Battery", HazardRed),
    SocketLegendItem("U-03", "Engine", OxidizedRust),
    SocketLegendItem("U-04", "Headlight", SocketYellow),
    SocketLegendItem("U-05", "Fuel Tank", TelemetryTeal),
    SocketLegendItem("U-06", "Radiator", SocketPurple),
    SocketLegendItem("U-07", "Seat", TelemetryTeal),
  )

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BlueprintManualDialog(onDismiss: () -> Unit) {
  var selectedIndex by remember { mutableIntStateOf(0) }
  var scale by remember(selectedIndex) { mutableFloatStateOf(1f) }
  var pan by remember(selectedIndex) { mutableStateOf(Offset.Zero) }
  val activeSheet = BLUEPRINT_SHEETS[selectedIndex]

  val previewPainter =
    if (LocalInspectionMode.current) painterResource(activeSheet.drawableRes) else null

  Dialog(
    onDismissRequest = onDismiss,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    Surface(
      color = AsphaltSlate,
      shape = RoundedCornerShape(18.dp),
      border = BorderStroke(1.dp, SafetyAmber.copy(alpha = 0.45f)),
      modifier = Modifier.fillMaxWidth(0.95f).widthIn(max = 780.dp).padding(vertical = 12.dp),
    ) {
      Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // Header
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = "GARAGE ENGINEERING BLUEPRINTS",
              style = MaterialTheme.typography.titleMedium,
              color = HotAmber,
            )
            Text(
              text = activeSheet.title,
              style = MaterialTheme.typography.bodyMedium,
              color = DesertSand,
            )
          }
          Row(verticalAlignment = Alignment.CenterVertically) {
            if (scale > 1.05f) {
              IconButton(
                onClick = {
                  scale = 1f
                  pan = Offset.Zero
                },
                modifier = Modifier.testTag("blueprint_reset_zoom"),
              ) {
                Icon(Icons.Filled.RestartAlt, contentDescription = "Reset zoom", tint = TelemetryTeal)
              }
            }
            IconButton(
              onClick = onDismiss,
              modifier = Modifier.testTag("blueprint_close_button"),
            ) {
              Icon(Icons.Filled.Close, contentDescription = "Close blueprints", tint = DesertSand)
            }
          }
        }

        // Sheet Tabs
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          itemsIndexed(BLUEPRINT_SHEETS) { index, sheet ->
            val selected = index == selectedIndex
            Button(
              onClick = { selectedIndex = index },
              colors =
                ButtonDefaults.buttonColors(
                  containerColor = if (selected) SafetyAmber else BrushedIron,
                  contentColor = if (selected) GreaseObsidian else DesertSand,
                ),
              border = if (selected) null else BorderStroke(1.dp, SteelTrim),
              shape = RoundedCornerShape(10.dp),
              contentPadding = PaddingValues(horizontal = 12.dp),
              modifier = Modifier.height(48.dp).testTag("blueprint_tab_$index"),
            ) {
              Text(sheet.tabLabel, style = MaterialTheme.typography.labelSmall)
            }
          }
        }

        // Zoomable 16:9 Blueprint Viewport
        Box(
          modifier =
            Modifier.fillMaxWidth()
              .aspectRatio(16f / 9f)
              .clip(RoundedCornerShape(12.dp))
              .background(GreaseObsidian)
              .pointerInput(selectedIndex) {
                detectTransformGestures { _, panChange, zoomChange, _ ->
                  val nextScale = (scale * zoomChange).coerceIn(1f, 3.2f)
                  scale = nextScale
                  if (nextScale > 1f) {
                    val maxOffsetX = (size.width * (nextScale - 1f)) * 0.5f
                    val maxOffsetY = (size.height * (nextScale - 1f)) * 0.5f
                    pan =
                      Offset(
                        x = (pan.x + panChange.x).coerceIn(-maxOffsetX, maxOffsetX),
                        y = (pan.y + panChange.y).coerceIn(-maxOffsetY, maxOffsetY),
                      )
                  } else {
                    pan = Offset.Zero
                  }
                }
              },
          contentAlignment = Alignment.Center,
        ) {
          AsyncImage(
            model = activeSheet.drawableRes,
            contentDescription = activeSheet.title,
            placeholder = previewPainter,
            error = previewPainter,
            contentScale = ContentScale.Fit,
            modifier =
              Modifier.fillMaxSize().graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = pan.x
                translationY = pan.y
              },
          )
        }

        Text(
          text = "${activeSheet.subtitle} Pinch to zoom blueprint details.",
          style = MaterialTheme.typography.bodyMedium,
          color = MutedChrome,
        )

        // Color-Coded Universal Socket Standard Legend
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
          modifier = Modifier.fillMaxWidth(),
        ) {
          SOCKET_LEGEND.forEach { item ->
            Surface(
              color = SteelPanel,
              shape = RoundedCornerShape(8.dp),
              border = BorderStroke(1.dp, item.color.copy(alpha = 0.65f)),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
              ) {
                Surface(color = item.color, shape = RoundedCornerShape(3.dp)) {
                  Spacer(modifier = Modifier.padding(4.dp))
                }
                Text(
                  text = "${item.code} ${item.part}",
                  style = MaterialTheme.typography.labelSmall,
                  color = DesertSand,
                )
              }
            }
          }
        }
      }
    }
  }
}
