# android health app by claude
#it wanted it to be called baseline so yea
#heres what claude says about it

An Apple Health-style dashboard for Android 14+, including GrapheneOS. It reads and writes
Health Connect, and compares each reading with your own last 28 days. GPL-3.0-only.

- No internet permission, accounts, ads, analytics or third-party libraries
- 19 data types: activity, workouts, sleep, heart, breathing and body
- Manual entry for 11 of them, saved to Health Connect so other apps can use them
- Material 3 interface coloured from your wallpaper (Material You), with a themed icon
- Today's shape: a circle when everything is as usual, bulging or denting where it isn't
- Day tags, before-and-after experiments, and a search for patterns between readings
- CSV export

## Install

Copy `baseline.apk` to the phone and open it, or run `adb install baseline.apk`. Open the app,
tap **Choose what to share**, and allow the types you want.

Baseline doesn't talk to a tracker itself. Turn on Health Connect in the tracker's own app
(Google Health, Garmin Connect and so on), installed in the same Android user profile.

## Build

Without Gradle or the Google SDK, on Debian or Ubuntu:

    sudo apt install default-jdk-headless aapt apksigner zipalign dalvik-exchange libandroid-23-java
    ./build.sh

`stubs/` declares the Health Connect signatures missing from that old `android.jar`. They are for
the compiler only and never end up in the APK. The app avoids lambdas because `dalvik-exchange`
can't compile them.

With Android Studio or Gradle: `gradle assembleDebug`. These files are provided for F-Droid and
Android Studio but haven't been run yet.

`build.sh` creates `debug.keystore` on first use, with the standard public password. Android only
installs an update signed with the same key, so keep that file. Before publishing, make a private
key and pass it in with `KEYSTORE=... KEYPASS=...`.

## Layout

| Path | What it does |
| --- | --- |
| `app/src/main/java/.../HealthStore.java` | Health Connect in, JSON out |
| `app/src/main/java/.../MainActivity.java` | Permissions, file export, hosts the UI in a WebView |
| `app/src/main/assets/metrics.js` | The list of data types, units and limits |
| `app/src/main/assets/insights.js` | Statistics for Insights, and the shape |
| `app/src/main/assets/theme.js` | Material You colour roles and fallbacks |
| `app/src/main/assets/app.js` | Screens, charts, usual-range calculation |
| `tools/test_ui.py` | UI tests in Chromium against a fake Health Connect |

## How "usual range" works

The 5th to 95th percentile of the 28 days before your latest reading, once 7 of those days have
data. Daily totals are judged on the last finished day. It is not a medical reference range.
Expect about one reading in ten to fall outside it by chance.

## How Insights works

For each candidate cause (a tag, a workout, a long night, a late bedtime, a high-step day) it splits
the last 90 days in two and compares sleep, resting heart rate, HRV or steps with a Mann-Whitney
rank test. Only differences with |z| of 2.8 or more are shown, which keeps chance findings under 1%
per comparison on unrelated data. Real days aren't independent, so treat results as hints.
Experiments compare your chosen days with the same number before, and call a change clear at |z| 2.3.

## License

Code: GPL-3.0-only, see `LICENSE`. Icons: Material Symbols Rounded, Apache-2.0, see
`app/src/main/assets/icons-LICENSE.txt`. Fallback colours were generated with Google's
material-color-utilities.
