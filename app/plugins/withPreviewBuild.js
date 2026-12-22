// Expo config plugin: a separate Android build type, `preview`, that carries UNREVIEWED draft lessons so the owner can try them without importing anything.
//   ./gradlew assemblePreview     vn.local.learninglanguage.preview     no network permission, separate data, its own name on the home screen
// For the owner's own phone only: the drafts are not reviewed and the packs are marked "not redistributable". Do not publish or share this APK.
// The drafts stay in dist/preview-assets/ (not in git, not in android/) and belong to this build type alone; assembleRelease never sees them.
//   python3 -m etl.cli bundle --preview --out dist/preview-assets/preview-packs.zip <pack folder> ...
const { withAppBuildGradle, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const MARK = "// @preview-build";
const GRADLE = `
${MARK}
android {
    buildTypes {
        preview {
            initWith release
            matchingFallbacks = ['release']
            applicationIdSuffix '.preview'
            versionNameSuffix '-preview'
        }
    }
    sourceSets { preview { assets.srcDirs += ['../../../dist/preview-assets'] } }
}
tasks.matching { it.name == 'mergePreviewAssets' }.configureEach {
    doFirst { if (!file('../../../dist/preview-assets/preview-packs.zip').exists()) throw new GradleException('dist/preview-assets/preview-packs.zip is missing. Create it with: python3 -m etl.cli bundle --preview ...') }
}
`;
const STRINGS = `<resources>
  <string name="app_name">Learning Language (preview)</string>
</resources>
`;
module.exports = (config) => {
  config = withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(MARK)) cfg.modResults.contents += GRADLE;
    return cfg;
  });
  return withDangerousMod(config, ["android", (cfg) => {
    const dir = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "preview", "res", "values");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "strings.xml"), STRINGS);
    return cfg;
  }]);
};
