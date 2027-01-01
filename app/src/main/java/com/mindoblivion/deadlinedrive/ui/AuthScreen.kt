package com.mindoblivion.deadlinedrive.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CutCornerShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.DirectionsCar
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import coil.compose.AsyncImage
import com.mindoblivion.deadlinedrive.R
import com.mindoblivion.deadlinedrive.auth.attemptAutoSignIn
import com.mindoblivion.deadlinedrive.auth.onGoogleSignInClicked
import com.mindoblivion.deadlinedrive.store.StorePlatform
import com.mindoblivion.deadlinedrive.ui.theme.AsphaltSlate
import com.mindoblivion.deadlinedrive.ui.theme.BrushedIron
import com.mindoblivion.deadlinedrive.ui.theme.BurntSiennaBorder
import com.mindoblivion.deadlinedrive.ui.theme.DesertSand
import com.mindoblivion.deadlinedrive.ui.theme.EmberOrange
import com.mindoblivion.deadlinedrive.ui.theme.GreaseObsidian
import com.mindoblivion.deadlinedrive.ui.theme.HotAmber
import com.mindoblivion.deadlinedrive.ui.theme.MutedChrome
import com.mindoblivion.deadlinedrive.ui.theme.SafetyAmber
import com.mindoblivion.deadlinedrive.ui.theme.SteelTrim
import com.mindoblivion.deadlinedrive.ui.theme.TelemetryTeal

@Composable
fun AuthScreen(
  onAuthSuccess: () -> Unit,
  onQuickRace: () -> Unit = {},
  onEnterOfflineGarage: () -> Unit = onQuickRace,
) {
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val storeInfo = remember(context) { StorePlatform.detect(context) }
  val credentialManager = remember(context) { CredentialManager.create(context) }

  var isLoading by remember { mutableStateOf(false) }
  var errorMessage by remember { mutableStateOf<String?>(null) }

  LaunchedEffect(storeInfo.supportsGoogleSignIn) {
    if (storeInfo.supportsGoogleSignIn) {
      attemptAutoSignIn(
        context = context,
        credentialManager = credentialManager,
        onAuthSuccess = onAuthSuccess,
        onUnauthenticated = {},
        scope = scope,
      )
    }
  }

  Box(
    modifier =
      Modifier.fillMaxSize()
        .background(
          Brush.verticalGradient(listOf(GreaseObsidian, BrushedIron, GreaseObsidian))
        )
        .windowInsetsPadding(WindowInsets.safeDrawing)
  ) {
    Column(
      modifier =
        Modifier.fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(20.dp)
          .widthIn(max = 560.dp)
          .align(Alignment.Center),
      verticalArrangement = Arrangement.Center,
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      val posterShape = CutCornerShape(topStart = 8.dp, topEnd = 20.dp, bottomEnd = 8.dp, bottomStart = 20.dp)
      Box(
        modifier =
          Modifier.fillMaxWidth()
            .aspectRatio(16f / 10f)
            .clip(posterShape)
            .border(1.5.dp, BurntSiennaBorder, posterShape)
      ) {
        val previewPainter =
          if (LocalInspectionMode.current) painterResource(R.drawable.img_title_poster) else null
        AsyncImage(
          model = R.drawable.img_title_poster,
          contentDescription = "Deadline Drive Dustfall key art",
          placeholder = previewPainter,
          error = previewPainter,
          alignment = Alignment.TopCenter,
          contentScale = ContentScale.Crop,
          modifier = Modifier.fillMaxSize(),
        )
        Box(
          modifier =
            Modifier.fillMaxSize()
              .background(
                Brush.verticalGradient(
                  listOf(Color.Transparent, GreaseObsidian.copy(alpha = 0.25f), GreaseObsidian.copy(alpha = 0.92f))
                )
              )
        )
        Column(modifier = Modifier.align(Alignment.BottomStart).padding(16.dp)) {
          Surface(
            color = BrushedIron.copy(alpha = 0.92f),
            shape = CutCornerShape(topStart = 4.dp, bottomEnd = 10.dp, topEnd = 4.dp, bottomStart = 4.dp),
            border = BorderStroke(1.dp, SafetyAmber),
          ) {
            Text(
              text = "SEASON 01: DUSTFALL • UP TO 25 DRIVERS",
              style = MaterialTheme.typography.labelSmall,
              color = HotAmber,
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            )
          }
          Spacer(modifier = Modifier.height(6.dp))
          Text(
            text = "DEADLINE DRIVE",
            style = MaterialTheme.typography.displaySmall,
            color = DesertSand,
          )
        }
      }

      Spacer(modifier = Modifier.height(14.dp))

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        FeatureBadgeCard(
          icon = Icons.Filled.Build,
          title = "Universal Sockets",
          subtitle = "Snap U-01..U-08 parts on any rig",
          modifier = Modifier.weight(1f),
        )
        FeatureBadgeCard(
          icon = Icons.Filled.DirectionsCar,
          title = "8 Off-Road Rigs",
          subtitle = "Hauler, Sidewinder, Dust Devil, Dune Coupe & Skeeter",
          modifier = Modifier.weight(1f),
        )
        FeatureBadgeCard(
          icon = Icons.Filled.FlashOn,
          title = "25-Driver Grid",
          subtitle =
            if (storeInfo.supportsCloudLobbies) "Cloud squads + AI scavengers"
            else "Solo vs 24 AI scavengers",
          modifier = Modifier.weight(1f),
        )
      }

      Spacer(modifier = Modifier.height(16.dp))

      Card(
        colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
        border = BorderStroke(1.dp, SteelTrim),
        shape = CutCornerShape(topStart = 6.dp, topEnd = 16.dp, bottomEnd = 6.dp, bottomStart = 16.dp),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(18.dp)) {
          Text(
            text = if (storeInfo.supportsGoogleSignIn) "Driver Garage Sign-In" else "Deadline Drive • ${storeInfo.storeLabel}",
            style = MaterialTheme.typography.titleLarge,
            color = DesertSand,
          )
          Spacer(modifier = Modifier.height(6.dp))
          Text(
            text =
              if (storeInfo.supportsGoogleSignIn)
                "Sign in with Google to join 25-driver cloud lobbies, save your career wins, and drop into Season 01: Dustfall."
              else
                "Full 25-driver racing, Daily Time Trials, 3D Garage Showroom, liveries, and local progress are ready without a Google account.",
            style = MaterialTheme.typography.bodyMedium,
            color = MutedChrome,
          )
          if (errorMessage != null) {
            Spacer(modifier = Modifier.height(10.dp))
            Text(
              text = errorMessage!!,
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.error,
            )
          }
          Spacer(modifier = Modifier.height(16.dp))
          if (storeInfo.supportsGoogleSignIn) {
            Button(
              onClick = {
                errorMessage = null
                isLoading = true
                onGoogleSignInClicked(
                  context = context,
                  credentialManager = credentialManager,
                  onAuthSuccess = {
                    isLoading = false
                    onAuthSuccess()
                  },
                  onAuthError = { msg ->
                    isLoading = false
                    errorMessage = msg
                  },
                  scope = scope,
                  onAuthCancelled = { isLoading = false },
                )
              },
              enabled = !isLoading,
              colors =
                ButtonDefaults.buttonColors(
                  containerColor = SafetyAmber,
                  contentColor = GreaseObsidian,
                ),
              shape = CutCornerShape(topStart = 4.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
              modifier =
                Modifier.fillMaxWidth().height(54.dp).testTag("google_signin_button"),
            ) {
              if (isLoading) {
                CircularProgressIndicator(
                  modifier = Modifier.size(22.dp),
                  color = GreaseObsidian,
                  strokeWidth = 2.5.dp,
                )
              } else {
                Text(
                  text = "SIGN IN WITH GOOGLE",
                  style = MaterialTheme.typography.labelLarge,
                  fontWeight = FontWeight.Bold,
                )
              }
            }
            Spacer(modifier = Modifier.height(10.dp))
            OutlinedButton(
              onClick = onQuickRace,
              shape = CutCornerShape(topStart = 4.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
              border = BorderStroke(1.5.dp, TelemetryTeal),
              modifier =
                Modifier.fillMaxWidth().height(50.dp).testTag("auth_quick_race_button"),
            ) {
              Text(
                text = "QUICK RACE (25 DRIVERS • AI)",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                color = TelemetryTeal,
              )
            }
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedButton(
              onClick = onEnterOfflineGarage,
              shape = CutCornerShape(topStart = 4.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
              border = BorderStroke(1.dp, SteelTrim),
              modifier =
                Modifier.fillMaxWidth().height(48.dp).testTag("auth_offline_garage_button"),
            ) {
              Text(
                text = "GARAGE & DAILY TRIAL (OFFLINE)",
                style = MaterialTheme.typography.labelLarge,
                color = DesertSand,
              )
            }
          } else {
            Button(
              onClick = onEnterOfflineGarage,
              colors =
                ButtonDefaults.buttonColors(
                  containerColor = SafetyAmber,
                  contentColor = GreaseObsidian,
                ),
              shape = CutCornerShape(topStart = 4.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
              modifier =
                Modifier.fillMaxWidth().height(54.dp).testTag("auth_offline_garage_button"),
            ) {
              Text(
                text = "ENTER GARAGE & PLAY",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
              )
            }
            Spacer(modifier = Modifier.height(10.dp))
            OutlinedButton(
              onClick = onQuickRace,
              shape = CutCornerShape(topStart = 4.dp, topEnd = 14.dp, bottomEnd = 4.dp, bottomStart = 14.dp),
              border = BorderStroke(1.5.dp, TelemetryTeal),
              modifier =
                Modifier.fillMaxWidth().height(50.dp).testTag("auth_quick_race_button"),
            ) {
              Text(
                text = "QUICK RACE (25 DRIVERS • AI)",
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.Bold,
                color = TelemetryTeal,
              )
            }
          }
        }
      }
    }
  }
}

@Composable
private fun FeatureBadgeCard(
  icon: ImageVector,
  title: String,
  subtitle: String,
  modifier: Modifier = Modifier,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = AsphaltSlate),
    border = BorderStroke(1.dp, SteelTrim.copy(alpha = 0.65f)),
    shape = RoundedCornerShape(12.dp),
    modifier = modifier,
  ) {
    Column(modifier = Modifier.padding(10.dp)) {
      Icon(
        imageVector = icon,
        contentDescription = title,
        tint = EmberOrange,
        modifier = Modifier.size(22.dp),
      )
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = title,
        style = MaterialTheme.typography.labelLarge,
        color = DesertSand,
      )
      Spacer(modifier = Modifier.height(2.dp))
      Text(
        text = subtitle,
        style = MaterialTheme.typography.bodyMedium,
        color = MutedChrome,
      )
    }
  }
}
