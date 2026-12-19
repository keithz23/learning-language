import test from "node:test";
import assert from "node:assert/strict";
import {
  parseManifest,
  parseQuery,
  isSafeName,
  uuid4,
  PackImportError,
} from "../src/lib/logic.ts";

const good = {
  formatVersion: 1,
  packId: "phase0-real-device",
  packVersion: "20261218",
  profile: "device",
  fixture: false,
  schemaVersion: 2,
  artifacts: [
    { path: "content.sqlite", bytes: 278908928, sha256: "a".repeat(64) },
  ],
};

test("manifest accepts a device pack", () => {
  const m = parseManifest(JSON.stringify(good));
  assert.equal(m.packId, "phase0-real-device");
  assert.equal(m.file.bytes, 278908928);
});

for (const [name, patch] of Object.entries({
  fixture: { fixture: true },
  full: { profile: undefined },
  traversal: { packId: "../x" },
  slash: { packVersion: "a/b" },
  badhash: { artifacts: [{ path: "content.sqlite", bytes: 1, sha256: "xyz" }] },
  other: {
    artifacts: [{ path: "other.sqlite", bytes: 1, sha256: "a".repeat(64) }],
  },
  two: { artifacts: [good.artifacts[0], good.artifacts[0]] },
  zero: {
    artifacts: [{ path: "content.sqlite", bytes: 0, sha256: "a".repeat(64) }],
  },
  version: { formatVersion: 2 },
})) {
  test(`manifest rejects ${name}`, () => {
    assert.throws(
      () => parseManifest(JSON.stringify({ ...good, ...patch })),
      PackImportError,
    );
  });
}
test("manifest rejects non-JSON", () =>
  assert.throws(() => parseManifest("{"), PackImportError));

test("safe names", () => {
  for (const s of ["a", "phase0-real-device", "20261218", "a.b_c"])
    assert.ok(isSafeName(s), s);
  for (const s of ["", ".hidden", "../x", "a/b", "a b", "a..b", 7, null])
    assert.ok(!isSafeName(s as any), String(s));
});

test("query: NFC, trim, case key", () => {
  assert.equal(parseQuery("  Apple ").key, "apple");
  assert.equal(parseQuery("e\u0301").raw, "\u00e9");
  assert.equal(parseQuery("蘋果").key, "蘋果");
  assert.deepEqual(parseQuery("蘋果").pinyinCandidates, []);
  assert.deepEqual(parseQuery("apple").pinyinCandidates, []);
});

test("query: numbered pinyin candidates", () => {
  const c = parseQuery("ping2guo3").pinyinCandidates;
  assert.ok(c.includes("ping2 guo3") && c.includes("Ping2 guo3"));
  assert.ok(parseQuery("Ping2 guo3").pinyinCandidates.includes("Ping2 guo3"));
});

test("uuid4 shape", () =>
  assert.match(
    uuid4(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  ));

import { readFileSync } from "node:fs";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
test("embedded user schema matches data/schema/user.sql", () => {
  assert.equal(
    USER_SCHEMA_SQL,
    readFileSync(
      new URL("../../data/schema/user.sql", import.meta.url),
      "utf8",
    ),
  );
});

import { DEFAULT_SETTINGS, parseSettings, serializeSetting } from "../src/lib/logic.ts";
test("parseSettings: empty store gives defaults, not onboarded", () => {
  assert.deepEqual(parseSettings({}), DEFAULT_SETTINGS);
  assert.equal(DEFAULT_SETTINGS.onboarded, false);
});
test("parseSettings: valid values round-trip through serializeSetting", () => {
  const kv = { theme: "dark", mode: "en", dailyGoal: serializeSetting(40), newPerDay: serializeSetting(0), onboarded: serializeSetting(true) };
  assert.deepEqual(parseSettings(kv), { theme: "dark", mode: "en", dailyGoal: 40, newPerDay: 0, onboarded: true, langPrefs: { en: { dailyGoal: 40, newPerDay: 0 }, zh: { dailyGoal: 40, newPerDay: 0 } }, levelEn: "A1" });
});
test("parseSettings: invalid, out-of-range or hostile values fall back to defaults", () => {
  const r = parseSettings({ theme: "neon", mode: "fr", dailyGoal: "-3", newPerDay: "1e9", onboarded: "yes" });
  assert.deepEqual(r, DEFAULT_SETTINGS);
  assert.equal(parseSettings({ dailyGoal: "20.5" }).dailyGoal, DEFAULT_SETTINGS.dailyGoal);
});

import { langKey, prefsFor } from "../src/lib/logic.ts";
test("per-language prefs: fall back to the shared value, override independently, reject bad values", () => {
  const base = { dailyGoal: "30", newPerDay: "7" };
  const r = parseSettings({ ...base, [langKey("dailyGoal", "zh")]: "80", [langKey("newPerDay", "en")]: "0", level_en: "B1" });
  assert.deepEqual(prefsFor(r, "en"), { dailyGoal: 30, newPerDay: 0 });
  assert.deepEqual(prefsFor(r, "zh"), { dailyGoal: 80, newPerDay: 7 });
  assert.equal(r.levelEn, "B1");
  const bad = parseSettings({ ...base, dailyGoal_en: "1", newPerDay_zh: "999", level_en: "Z9" });
  assert.deepEqual(prefsFor(bad, "en"), { dailyGoal: 30, newPerDay: 7 });
  assert.deepEqual(prefsFor(bad, "zh"), { dailyGoal: 30, newPerDay: 7 });
  assert.equal(bad.levelEn, "A1");
  assert.equal(parseSettings({ level_en: "C2" }).levelEn, "C2");
  assert.equal(parseSettings({ level_zh: "HSK3" } as any).levelEn, "A1"); // no Chinese level exists
});

import { USER_MIGRATIONS } from "../src/lib/userMigrations.ts";
import { readdirSync } from "node:fs";
test("embedded migrations match data/schema/user_migrations", () => {
  const dir = new URL("../../data/schema/user_migrations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  assert.equal(USER_MIGRATIONS.length, files.length);
  files.forEach((f, i) => {
    assert.equal(USER_MIGRATIONS[i].version, Number(f.slice(0, 3)));
    assert.equal(USER_MIGRATIONS[i].sql, readFileSync(new URL(f, dir), "utf8"));
  });
});

import { shouldInstallBundled } from "../src/lib/logic.ts";
test("shouldInstallBundled: first launch, app update, never over a different imported pack", () => {
  const b = { packId: "p", packVersion: "20261218" };
  assert.equal(shouldInstallBundled(null, b), true);
  assert.equal(shouldInstallBundled(null, null), false);
  assert.equal(shouldInstallBundled({ packId: "p", packVersion: "20261218" }, b), false, "same version");
  assert.equal(shouldInstallBundled({ packId: "p", packVersion: "20270101" }, b), false, "never downgrade");
  assert.equal(shouldInstallBundled({ packId: "p", packVersion: "20261101" }, b), true, "older version of the bundled pack");
  assert.equal(shouldInstallBundled({ packId: "other", packVersion: "1" }, b), false, "user imported a different pack");
  assert.equal(shouldInstallBundled({ packId: "p", packVersion: "1" }, null), false);
});

import { staleVersionsToDelete } from "../src/lib/logic.ts";
test("staleVersionsToDelete: old versions go only once the pointer names the new one (S6 upgrade regression)", () => {
  assert.deepEqual(staleVersionsToDelete(["20261218", "20261219"], "20261219", { packVersion: "20261219" }), ["20261218"]);
  // pointer still names the old version: delete nothing, or the active pack vanishes and the dictionary is empty
  assert.deepEqual(staleVersionsToDelete(["20261218", "20261219"], "20261219", { packVersion: "20261218" }), []);
  assert.deepEqual(staleVersionsToDelete(["20261218", "20261219"], "20261219", null), []);
  assert.deepEqual(staleVersionsToDelete(["20261219"], "20261219", { packVersion: "20261219" }), []);
});
