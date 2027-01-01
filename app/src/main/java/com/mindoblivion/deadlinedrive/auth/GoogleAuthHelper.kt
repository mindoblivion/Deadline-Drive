package com.mindoblivion.deadlinedrive.auth

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.util.Log
import android.webkit.WebStorage
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import com.mindoblivion.deadlinedrive.R
import com.mindoblivion.deadlinedrive.store.StorePlatform
import com.mindoblivion.deadlinedrive.data.RustbeltRepository
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential.Companion.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuthRecentLoginRequiredException
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

private tailrec fun Context?.findActivity(): Activity? =
  when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
  }

fun attemptAutoSignIn(
  context: Context,
  credentialManager: CredentialManager,
  onAuthSuccess: () -> Unit,
  onUnauthenticated: () -> Unit,
  scope: CoroutineScope,
) {
  if (!StorePlatform.detect(context).supportsGoogleSignIn) {
    onUnauthenticated()
    return
  }
  val auth = runCatching { Firebase.auth }.getOrNull()
  if (auth == null) {
    onUnauthenticated()
    return
  }
  if (auth.currentUser != null) {
    onAuthSuccess()
    return
  }
  val activity =
    context.findActivity()
      ?: run {
        onUnauthenticated()
        return
      }
  val clientId =
    try {
      context.getString(R.string.default_web_client_id)
    } catch (_: Exception) {
      onUnauthenticated()
      return
    }
  val googleIdOption =
    GetGoogleIdOption.Builder()
      .setFilterByAuthorizedAccounts(true)
      .setServerClientId(clientId)
      .setAutoSelectEnabled(true)
      .build()
  val request = GetCredentialRequest.Builder().addCredentialOption(googleIdOption).build()
  scope.launch {
    try {
      val cred = credentialManager.getCredential(activity, request).credential
      if (cred is CustomCredential && cred.type == TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        val token = GoogleIdTokenCredential.createFrom(cred.data).idToken
        auth.signInWithCredential(GoogleAuthProvider.getCredential(token, null)).await()
        onAuthSuccess()
      } else {
        onUnauthenticated()
      }
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      onUnauthenticated()
    }
  }
}

fun onGoogleSignInClicked(
  context: Context,
  credentialManager: CredentialManager,
  onAuthSuccess: () -> Unit,
  onAuthError: (String) -> Unit,
  scope: CoroutineScope,
  onAuthCancelled: () -> Unit = {},
) {
  if (!StorePlatform.detect(context).supportsGoogleSignIn) {
    onAuthError("Google Sign-In is unavailable on this store edition. Use offline racing & garage instead.")
    return
  }
  val auth = runCatching { Firebase.auth }.getOrNull()
  if (auth == null) {
    onAuthError("Cloud sign-in is not configured in this build. Use offline racing & garage instead.")
    return
  }
  val activity =
    context.findActivity()
      ?: run {
        onAuthError("Unable to launch Google Sign-In without an Activity context")
        return
      }
  val clientId =
    try {
      context.getString(R.string.default_web_client_id)
    } catch (_: Exception) {
      onAuthError("Google Sign-In configuration missing: default_web_client_id not found")
      return
    }
  val signInOption = GetSignInWithGoogleOption.Builder(serverClientId = clientId).build()
  val request = GetCredentialRequest.Builder().addCredentialOption(signInOption).build()
  scope.launch {
    try {
      val cred = credentialManager.getCredential(activity, request).credential
      if (cred is CustomCredential && cred.type == TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        val token = GoogleIdTokenCredential.createFrom(cred.data).idToken
        auth.signInWithCredential(GoogleAuthProvider.getCredential(token, null)).await()
        onAuthSuccess()
      } else {
        onAuthError("Unexpected credential type")
      }
    } catch (e: GetCredentialCancellationException) {
      Log.w("Auth", "Google Sign-In flow cancelled or dismissed: ${e.message}", e)
      onAuthCancelled()
    } catch (e: GetCredentialProviderConfigurationException) {
      Log.w("Auth", "Google Sign-In provider unavailable: ${e.message}", e)
      onAuthError("Google Play Services is unavailable on this device. Play offline with full garage access.")
    } catch (e: NoCredentialException) {
      Log.w("Auth", "No Google credential available: ${e.message}", e)
      onAuthError("No Google account found on this device. You can still play offline with full garage access.")
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Log.e("Auth", "Google Sign-In failed", e)
      onAuthError(e.localizedMessage ?: "Sign in failed")
    }
  }
}

fun signOut(
  credentialManager: CredentialManager,
  scope: CoroutineScope,
  onSignOutComplete: () -> Unit = {},
) {
  scope.launch {
    withContext(NonCancellable) {
      try {
        credentialManager.clearCredentialState(ClearCredentialStateRequest())
      } catch (e: Exception) {
        Log.w("Auth", "Failed to clear credential state: ${e.message}")
      } finally {
        Firebase.auth.signOut()
        onSignOutComplete()
      }
    }
  }
}

fun deleteCurrentAccount(
  context: Context,
  credentialManager: CredentialManager,
  scope: CoroutineScope,
  onSuccess: () -> Unit,
  onError: (String) -> Unit,
) {
  val user = Firebase.auth.currentUser
  if (user == null) {
    onError("No signed-in account found.")
    return
  }
  // Firebase only deletes an Auth user signed in within the last ~5 minutes. Check up front so we
  // never wipe cloud data and then fail on user.delete() with RecentLoginRequired.
  val lastSignIn = user.metadata?.lastSignInTimestamp ?: 0L
  if (System.currentTimeMillis() - lastSignIn > 4 * 60_000L) {
    onError("For your security, sign out, sign back in, then delete your account again.")
    return
  }
  scope.launch {
    try {
      // Cloud data first, while Firestore rules still see this uid: leave/clean up lobbies
      // (players/{uid}, host hand-off) and delete users/{uid}.
      // If this fails we stop: deleting the Auth user anyway would orphan a profile the player
      // could no longer reach or delete.
      val dbId = context.getString(R.string.firestore_database_id)
      val cloud = RustbeltRepository(FirebaseFirestore.getInstance(dbId)).deleteMyCloudData()
      if (cloud.isFailure) {
        Log.w("Auth", "Cloud data deletion failed; account kept", cloud.exceptionOrNull())
        onError("Couldn't delete your cloud data. Check your connection and try again.")
        return@launch
      }
      user.delete().await()
      // Local data tied to the account: WebView storage (ghost lines, onboarding flags, game prefs).
      runCatching { WebStorage.getInstance().deleteAllData() }
      try {
        credentialManager.clearCredentialState(ClearCredentialStateRequest())
      } catch (e: Exception) {
        Log.w("Auth", "Failed to clear credential state after delete: ${e.message}")
      }
      Firebase.auth.signOut()
      onSuccess()
    } catch (e: CancellationException) {
      throw e
    } catch (e: FirebaseAuthRecentLoginRequiredException) {
      Log.w("Auth", "Account deletion needs a recent sign-in", e)
      onError("For your security, sign out, sign back in, then delete your account again.")
    } catch (e: Exception) {
      Log.e("Auth", "Account deletion failed", e)
      onError(
        e.localizedMessage
          ?: "Please sign out and sign back in before deleting your account."
      )
    }
  }
}
