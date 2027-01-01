package com.mindoblivion.deadlinedrive.store

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.mindoblivion.deadlinedrive.BuildConfig

enum class StoreTarget {
  GOOGLE_PLAY,
  AMAZON,
  OTHER,
}

data class StoreInfo(
  val target: StoreTarget,
  val installerPackage: String?,
  val hasGooglePlayServices: Boolean,
  val isAmazonDevice: Boolean,
  val buildTarget: String = "auto",
) {
  /**
   * Google Sign-In and Firestore cloud lobbies require Google Play Services and are intentionally
   * disabled on Amazon Appstore builds (including `-PstoreTarget=amazon` QA builds on GMS devices).
   */
  val supportsGoogleSignIn: Boolean
    get() = target != StoreTarget.AMAZON && hasGooglePlayServices

  val supportsCloudLobbies: Boolean
    get() = supportsGoogleSignIn

  val storeLabel: String
    get() =
      when (target) {
        StoreTarget.AMAZON -> "Amazon Appstore"
        StoreTarget.GOOGLE_PLAY -> "Google Play"
        StoreTarget.OTHER -> if (hasGooglePlayServices) "Android" else "Offline Edition"
      }

  val editionBadge: String
    get() =
      when (target) {
        StoreTarget.AMAZON -> "AMAZON"
        StoreTarget.GOOGLE_PLAY -> "PLAY"
        StoreTarget.OTHER -> if (hasGooglePlayServices) "DIRECT" else "OFFLINE"
      }
}

object StorePlatform {
  const val AMAZON_APPSTORE_PACKAGE = "com.amazon.venezuela"
  const val GOOGLE_PLAY_PACKAGE = "com.android.vending"
  const val GOOGLE_PLAY_SERVICES_PACKAGE = "com.google.android.gms"

  fun resolveStoreInfo(
    buildTarget: String,
    installerPackage: String?,
    manufacturer: String,
    hasGooglePlayServices: Boolean,
  ): StoreInfo {
    val normalizedBuild = buildTarget.trim().lowercase()
    val cleanInstaller = installerPackage?.trim()?.takeIf { it.isNotEmpty() }
    val isAmazonDevice = manufacturer.equals("Amazon", ignoreCase = true)

    val target =
      when {
        normalizedBuild == "amazon" -> StoreTarget.AMAZON
        normalizedBuild == "google" -> StoreTarget.GOOGLE_PLAY
        cleanInstaller == AMAZON_APPSTORE_PACKAGE -> StoreTarget.AMAZON
        isAmazonDevice && !hasGooglePlayServices -> StoreTarget.AMAZON
        cleanInstaller == GOOGLE_PLAY_PACKAGE -> StoreTarget.GOOGLE_PLAY
        hasGooglePlayServices -> StoreTarget.GOOGLE_PLAY
        else -> StoreTarget.OTHER
      }

    return StoreInfo(
      target = target,
      installerPackage = cleanInstaller,
      hasGooglePlayServices = hasGooglePlayServices,
      isAmazonDevice = isAmazonDevice,
      buildTarget = normalizedBuild.ifEmpty { "auto" },
    )
  }

  fun detect(context: Context): StoreInfo =
    resolveStoreInfo(
      buildTarget = BuildConfig.STORE_TARGET,
      installerPackage = getInstallerPackage(context),
      manufacturer = Build.MANUFACTURER.orEmpty(),
      hasGooglePlayServices = hasEnabledGooglePlayServices(context),
    )

  private fun getInstallerPackage(context: Context): String? =
    runCatching {
      val pm = context.packageManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        pm.getInstallSourceInfo(context.packageName).installingPackageName
      } else {
        @Suppress("DEPRECATION")
        pm.getInstallerPackageName(context.packageName)
      }
    }.getOrNull()

  private fun hasEnabledGooglePlayServices(context: Context): Boolean =
    runCatching {
      val info =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          context.packageManager.getPackageInfo(
            GOOGLE_PLAY_SERVICES_PACKAGE,
            PackageManager.PackageInfoFlags.of(0),
          )
        } else {
          @Suppress("DEPRECATION")
          context.packageManager.getPackageInfo(GOOGLE_PLAY_SERVICES_PACKAGE, 0)
        }
      info.applicationInfo?.enabled == true
    }.getOrDefault(false)
}
