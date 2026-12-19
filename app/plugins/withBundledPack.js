// Expo config plugin: stage the bundled dictionary pack into android/app/src/main/assets/pack during prebuild.
const { withDangerousMod } = require("expo/config-plugins");
const path = require("node:path");
const { stagePack, stageLearningPacks } = require("./stagePack");

module.exports = (config) =>
  withDangerousMod(config, ["android", (cfg) => {
    stagePack(path.join(cfg.modRequest.platformProjectRoot, "app"));
    stageLearningPacks(path.join(cfg.modRequest.platformProjectRoot, "app"));
    return cfg;
  }]);
