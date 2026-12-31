const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");
const withDevLauncherStripPhase = require("./plugins/withDevLauncherStripPhase");
const withNotificationService = require("./plugins/withNotificationService");
const withPushKeys = require("./plugins/withPushKeys");

// R8 rules a release build needs on top of the template's, written into
// the generated android/app/proguard-rules.pro.
//
// LiveKit's WebRTC library keeps livekit.org.jni_zero.JniZero, whose
// setJniClassLoader names a JniZeroJni class the library does not ship.
// R8 stops a release build on the missing class; this is the rule it
// asks for.
const PROGUARD_RULES = ["-dontwarn livekit.org.jni_zero.JniZeroJni"];

const withProguardRules = (config) =>
  withDangerousMod(config, [
    "android",
    (mod) => {
      const file = path.join(
        mod.modRequest.platformProjectRoot,
        "app",
        "proguard-rules.pro",
      );
      const had = fs.readFileSync(file, "utf8");
      const missing = PROGUARD_RULES.filter((rule) => !had.includes(rule));
      if (missing.length > 0) {
        fs.writeFileSync(file, `${had.trimEnd()}\n\n${missing.join("\n")}\n`);
      }
      return mod;
    },
  ]);

// Per-machine signing settings, read from mobile/.env.local (gitignored).
//
// STOOP_IOS_BUNDLE_ID builds iOS under another bundle ID, so a developer
// build doesn't register org.getstoop.app to whichever Apple team signs
// it first. STOOP_APPLE_TEAM_ID picks the team Xcode signs with. Neither
// is a secret; both stay out of the repo because they belong to one
// developer's account.
//
// STOOP_PUSH_RELAY_URL is the push relay the app subscribes at
// (src/push), its origin with the scheme: https://relay.example.org.
// Without it the app registers for no push at all. It is carried in the
// config's extra, which a release build embeds and a development build
// reads from Metro, so changing it needs Metro restarted, not a rebuild.
//
// mobile/google-services.json (gitignored) is the Android app's Firebase
// config, which a push to an Android phone needs: with the file there,
// the build is given it (android.googleServicesFile, which applies the
// Google services Gradle plugin). Without it the build is the same app
// with no push. It is one Firebase project's, so it is each machine's to
// add: mobile/README.md → Firebase config for Android.
//
// STOOP_ANDROID_CLEARTEXT=1 lets an Android release build speak plain
// HTTP, which only the debug manifests allow otherwise. make
// mobile-android-release sets it, so a release build on a developer's
// phone can reach the dev server; nothing else does.
const GOOGLE_SERVICES_FILE = "./google-services.json";

module.exports = ({ config }) => {
  // withPushKeys names the app group after the bundle ID, so it goes on
  // once that is settled.
  const next = withPushKeys(
    withProguardRules({
      ...config,
      extra: {
        ...config.extra,
        pushRelayUrl: process.env.STOOP_PUSH_RELAY_URL || null,
      },
      android: {
        ...config.android,
        ...(fs.existsSync(path.join(__dirname, GOOGLE_SERVICES_FILE)) && {
          googleServicesFile: GOOGLE_SERVICES_FILE,
        }),
      },
      ios: {
        ...config.ios,
        bundleIdentifier:
          process.env.STOOP_IOS_BUNDLE_ID ?? config.ios.bundleIdentifier,
        ...(process.env.STOOP_APPLE_TEAM_ID && {
          appleTeamId: process.env.STOOP_APPLE_TEAM_ID,
        }),
      },
    }),
  );
  // The notification service extension is named after the bundle ID
  // too, and shares the app group withPushKeys set up. The launcher's
  // strip phase is put in its place once the extension is in the
  // project, which is why it is applied first
  // (plugins/withDevLauncherStripPhase.js).
  const built = withNotificationService(withDevLauncherStripPhase(next));
  if (process.env.STOOP_ANDROID_CLEARTEXT !== "1") return built;
  return withAndroidManifest(built, (mod) => {
    mod.modResults.manifest.application[0].$["android:usesCleartextTraffic"] =
      "true";
    return mod;
  });
};
