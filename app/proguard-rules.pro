# Deadline Drive – R8 rules for release builds (isMinifyEnabled + isShrinkResources).
# Default rules come from proguard-android-optimize.txt plus each library's consumer rules
# (Firebase, AndroidX, Compose, credentials ship their own).

# ---------------------------------------------------------------------------
# Attributes
# ---------------------------------------------------------------------------
# Runtime annotations (@JavascriptInterface, Firestore @DocumentId/@ServerTimestamp/
# @IgnoreExtraProperties, @Keep), generic signatures (List<String> fields read by Firestore),
# and inner-class info.
-keepattributes *Annotation*,RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,AnnotationDefault
-keepattributes Signature,InnerClasses,EnclosingMethod,Exceptions

# Readable stack traces in Play Vitals / Crashlytics (deobfuscate with mapping.txt).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# ---------------------------------------------------------------------------
# WebView JavaScript bridges (window.AndroidBridge.* in assets/game)
# ---------------------------------------------------------------------------
# Any method annotated @JavascriptInterface must keep its exact name, or the JS call
# silently becomes "undefined is not a function" in release only.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# The two bridge objects passed to addJavascriptInterface(...) as "AndroidBridge".
# (Private top-level Kotlin classes: ui/GameWebViewScreen.kt, ui/VehicleShowroomScreen.kt.)
-keep class com.mindoblivion.deadlinedrive.ui.RustbeltJsBridge { *; }
-keep class com.mindoblivion.deadlinedrive.ui.ShowroomBridge { *; }

# ---------------------------------------------------------------------------
# Firestore data models (data/GameModels.kt)
# ---------------------------------------------------------------------------
# Firestore's CustomClassMapper reflects over getters/fields and needs the public
# no-arg constructor (Kotlin generates it because every param has a default).
-keep class com.mindoblivion.deadlinedrive.data.UserProfile { <init>(); <init>(...); *; }
-keep class com.mindoblivion.deadlinedrive.data.MatchLobby { <init>(); <init>(...); *; }
-keep class com.mindoblivion.deadlinedrive.data.LobbyPlayerState { <init>(); <init>(...); *; }
# Belt-and-braces: anything else annotated @Keep or @IgnoreExtraProperties.
-keep @androidx.annotation.Keep class * { <init>(...); *; }
-keep @com.google.firebase.firestore.IgnoreExtraProperties class * { <init>(...); *; }
-keepclassmembers class * {
    @com.google.firebase.firestore.DocumentId <fields>;
    @com.google.firebase.firestore.DocumentId <methods>;
    @com.google.firebase.firestore.ServerTimestamp <fields>;
    @com.google.firebase.firestore.ServerTimestamp <methods>;
    @com.google.firebase.firestore.PropertyName <fields>;
    @com.google.firebase.firestore.PropertyName <methods>;
}

# ---------------------------------------------------------------------------
# Kotlin
# ---------------------------------------------------------------------------
# No kotlin-reflect / kotlinx.serialization in the app, so kotlin.Metadata need not be kept
# for app classes.
-dontwarn kotlinx.coroutines.debug.**

# ---------------------------------------------------------------------------
# Credential Manager + Sign in with Google (auth/GoogleAuthHelper.kt)
# ---------------------------------------------------------------------------
# Per androidx.credentials docs: the Play Services provider is loaded reflectively.
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-dontwarn com.google.android.libraries.identity.googleid.**
