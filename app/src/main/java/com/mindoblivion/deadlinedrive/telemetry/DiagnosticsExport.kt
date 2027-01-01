package com.mindoblivion.deadlinedrive.telemetry

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.webkit.WebView

/** Device header + ring buffer, for Settings → "Copy diagnostics" and QA bug reports. */
object DiagnosticsExport {
  fun header(context: Context): String {
    val pkg =
      try {
        val pi = context.packageManager.getPackageInfo(context.packageName, 0)
        val code = if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
        "${pi.versionName} ($code)"
      } catch (_: Exception) {
        "unknown"
      }
    val webView =
      if (Build.VERSION.SDK_INT >= 26) {
        WebView.getCurrentWebViewPackage()?.let { "${it.packageName} ${it.versionName}" } ?: "unknown"
      } else {
        "n/a (API < 26)"
      }
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
    val mem = android.app.ActivityManager.MemoryInfo().also { am?.getMemoryInfo(it) }
    val store = com.mindoblivion.deadlinedrive.store.StorePlatform.detect(context)
    return buildString {
      appendLine("Deadline Drive diagnostics")
      appendLine("app=${context.packageName} $pkg")
      appendLine("store=${store.target.name} build_target=${store.buildTarget} has_gms=${store.hasGooglePlayServices} installer=${store.installerPackage ?: "none"}")
      appendLine("device=${Build.MANUFACTURER} ${Build.MODEL} (${Build.DEVICE}) soc=${if (Build.VERSION.SDK_INT >= 31) Build.SOC_MODEL else "?"}")
      appendLine("android=${Build.VERSION.RELEASE} sdk=${Build.VERSION.SDK_INT}")
      appendLine("webview=$webView")
      appendLine("ram_total_mb=${mem.totalMem / 1_048_576} low_ram=${am?.isLowRamDevice} mem_class_mb=${am?.memoryClass}")
    }
  }

  fun export(context: Context): String = TelemetryHub.exportDiagnostics(header(context))

  /** Copies the export to the clipboard; returns the number of characters copied. */
  fun copyToClipboard(context: Context): Int {
    val text = export(context)
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return 0
    cm.setPrimaryClip(ClipData.newPlainText("Deadline Drive diagnostics", text))
    TelemetryHub.telemetry.breadcrumb("diagnostics_copied chars=${text.length}")
    return text.length
  }
}
