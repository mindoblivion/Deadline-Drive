package com.mindoblivion.deadlinedrive.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

private val RustbeltColorScheme =
  darkColorScheme(
    primary = SafetyAmber,
    onPrimary = GreaseObsidian,
    secondary = OxidizedRust,
    onSecondary = DesertSand,
    tertiary = TelemetryTeal,
    onTertiary = GreaseObsidian,
    background = GreaseObsidian,
    onBackground = DesertSand,
    surface = AsphaltSlate,
    onSurface = DesertSand,
    surfaceVariant = SteelPanel,
    onSurfaceVariant = MutedChrome,
    outline = DividerSteel,
    error = HazardRed,
    onError = DesertSand,
  )

@Composable
fun RustbeltTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = RustbeltColorScheme, typography = Typography, content = content)
}
