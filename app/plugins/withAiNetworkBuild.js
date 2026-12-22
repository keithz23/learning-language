// Expo config plugin: a separate Android build type, `aiNetwork`, that may reach an AI server on the learner's own network.
// The default `release` build is not touched and keeps no INTERNET permission. The two install side by side as different apps with separate data:
//   ./gradlew assembleRelease     vn.local.learninglanguage        no network permission
//   ./gradlew assembleAiNetwork   vn.local.learninglanguage.ainet  INTERNET + cleartext HTTP (home servers such as Ollama have no certificate)
// Addresses are limited to private networks in src/lib/ai/urls.ts; Android's own cleartext rules cannot express an address range.
const { withAppBuildGradle, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const MARK = "// @ai-network-build";
const GRADLE = `
${MARK}
android {
    buildTypes {
        aiNetwork {
            initWith release
            matchingFallbacks = ['release']
            applicationIdSuffix '.ainet'
            versionNameSuffix '-ainet'
        }
    }
}
`;
const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" tools:node="replace"/>
  <application android:usesCleartextTraffic="true" tools:replace="android:usesCleartextTraffic"/>
</manifest>
`;
const STRINGS = `<resources>
  <string name="app_name">Learning Language (AI network)</string>
</resources>
`;
module.exports = (config) => {
  config = withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(MARK)) cfg.modResults.contents += GRADLE;
    return cfg;
  });
  return withDangerousMod(config, ["android", (cfg) => {
    const dir = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "aiNetwork");
    fs.mkdirSync(path.join(dir, "res", "values"), { recursive: true });
    fs.writeFileSync(path.join(dir, "AndroidManifest.xml"), MANIFEST);
    fs.writeFileSync(path.join(dir, "res", "values", "strings.xml"), STRINGS);
    return cfg;
  }]);
};
