# Keep JavascriptInterface bridges used by Three.js WebView game engine
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.example.ui.RustbeltJsBridge { *; }
-keep class com.example.ui.ShowroomBridge { *; }

# Keep @Keep-annotated Firestore data models for release minification
-keep @androidx.annotation.Keep class * {
    <init>(...);
    *;
}
-keep class com.example.data.** { *; }

# Preserve source line numbers for Crashlytics / Play Vitals stack traces
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
