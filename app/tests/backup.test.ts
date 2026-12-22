import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const { expo } = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));
const plugin = createRequire(import.meta.url)("../plugins/withNoCloudBackup.js") as { DOMAINS: string[]; RULES: string };

test("Android backup is off and the cloud exclusion rules are registered", () => {
  assert.equal(expo.android.allowBackup, false);
  assert.ok(expo.plugins.includes("./plugins/withNoCloudBackup"));
});

test("cloud rules exclude every place where the app can keep data and include nothing", () => {
  const cloud = /<cloud-backup>([\s\S]*)<\/cloud-backup>/.exec(plugin.RULES)![1];
  for (const d of ["root", "file", "database", "sharedpref", "external"]) assert.ok(cloud.includes(`<exclude domain="${d}" path="."/>`), d);
  assert.ok(!plugin.RULES.includes("<include"));
});
