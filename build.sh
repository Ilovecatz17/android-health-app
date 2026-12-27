#!/usr/bin/env bash
# Builds Baseline without Gradle or the Google SDK, using only distro packages:
#   sudo apt install default-jdk-headless aapt apksigner zipalign dalvik-exchange libandroid-23-java
# Health Connect classes are newer than the packaged android.jar, so stubs/ declares
# their signatures for the compiler. Stubs are never packed into the APK.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
VERSION_CODE=6; VERSION_NAME=2.0.0
S=app/src/main; O=build/manual
rm -rf "$O"; mkdir -p "$O"/{gen,stubs,classes}
# Gradle wants the package name in build.gradle, aapt wants it in the manifest.
sed 's/<manifest /<manifest package="app.baseline.health" /' $S/AndroidManifest.xml > $O/AndroidManifest.xml
aapt package -f -m -M $O/AndroidManifest.xml -S $S/res -A $S/assets -I "$SDK" -J $O/gen -F $O/app.zip \
  --min-sdk-version 34 --target-sdk-version 35 --version-code $VERSION_CODE --version-name $VERSION_NAME
J="javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -g:source,lines"
$J -d $O/stubs $(find stubs -name '*.java')
$J -Xlint:-deprecation -cp "$O/stubs:$SDK" -d $O/classes $(find $S/java $O/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=$O/classes.dex $O/classes
(cd $O && aapt add app.zip classes.dex >/dev/null)
zipalign -f -p 4 $O/app.zip $O/aligned.apk
KEY=${KEYSTORE:-debug.keystore}
[ -f "$KEY" ] || keytool -genkeypair -keystore "$KEY" -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" 2>/dev/null
apksigner sign --ks "$KEY" --ks-pass "pass:${KEYPASS:-android}" --min-sdk-version 34 --out build/baseline.apk $O/aligned.apk
rm -f build/baseline.apk.idsig
echo "build/baseline.apk"
