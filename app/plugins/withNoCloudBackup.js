// Expo config plugin: learning data is never copied to a Google account or another cloud backup.
//   Android 11 and older: android:allowBackup="false" (set in app.json) turns every backup off.
//   Android 12 and newer: allowBackup alone does not cover every backup path, so the rules below exclude all app data from cloud backup as well.
// Phone-to-phone transfer is deliberately left alone: the owner starts it, it goes directly to the new phone, and the app has no export of its own yet.
// Policy: docs/PRIVACY.md. Checked by tests/backup.test.ts.
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const DOMAINS = ["root", "file", "database", "sharedpref", "external", "device_root", "device_file", "device_database", "device_sharedpref"];
const RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${DOMAINS.map((d) => `    <exclude domain="${d}" path="."/>`).join("\n")}
  </cloud-backup>
</data-extraction-rules>
`;
module.exports = (config) => {
  config = withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$["android:allowBackup"] = "false";
    app.$["android:dataExtractionRules"] = "@xml/data_extraction_rules";
    return cfg;
  });
  return withDangerousMod(config, ["android", (cfg) => {
    const dir = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "data_extraction_rules.xml"), RULES);
    return cfg;
  }]);
};
module.exports.DOMAINS = DOMAINS;
module.exports.RULES = RULES;
