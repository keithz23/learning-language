import test from "node:test";
import assert from "node:assert/strict";
import { AudioPackError, chooseClips, LOCALE_PREFERENCE, parseAudioManifest, provenanceText, type ClipRow } from "../src/lib/audioPack.ts";

const man = (o: object = {}) => JSON.stringify({ artifacts: [{ path: "audio.sqlite", sha256: "a".repeat(64), bytes: 10 }], fixture: false, formatVersion: 1, locales: ["en-US"], packId: "audio-original",
  packKind: "audio", packVersion: "1", readingPack: { packId: "reading-original", minPackVersion: "1" }, redistributable: false, schemaVersion: 1, ...o });
const clip = (o: Partial<ClipRow>): ClipRow => ({ id: "c", sentenceOrd: 0, locale: "en-US", format: "wav", durationMs: 1000, startMs: null, endMs: null, sha256: "0".repeat(64), bytes: 1,
  origin: "recorded", reviewStatus: "approved", voice: null, license: "CC0", ...o });

test("manifest: accepts a valid audio manifest and rejects wrong kind, version, locale, extra keys and bad artifacts", () => {
  assert.equal(parseAudioManifest(man()).packId, "audio-original");
  const bad = (o: object, re: RegExp) => assert.throws(() => parseAudioManifest(man(o)), (e: any) => e instanceof AudioPackError && re.test(e.message));
  bad({ packKind: "reading" }, /not an audio pack/);
  bad({ formatVersion: 2 }, /unsupported/);
  bad({ locales: ["zh-CN"] }, /unsupported locale/);
  bad({ locales: ["en-US", "zh-CN"] }, /unsupported locale/);
  bad({ packId: "../x" }, /unsafe/);
  bad({ extra: 1 }, /keys/);
  bad({ artifacts: [{ path: "x.sqlite", sha256: "a".repeat(64), bytes: 1 }] }, /exactly one artifact/);
  bad({ artifacts: [{ path: "audio.sqlite", sha256: "a".repeat(64), bytes: 300 * 1024 * 1024 }] }, /too large/);
  assert.throws(() => parseAudioManifest("nope"), AudioPackError);
});

test("chooseClips: per sentence, preferred locale first; passage-level clips are not used; availability is honest", () => {
  const rows = [clip({ sentenceOrd: 0 }), clip({ id: "b", sentenceOrd: 1, locale: "en-GB" }), clip({ id: "w", sentenceOrd: null }), clip({ id: "z", sentenceOrd: 2, locale: "zh-TW" })];
  const r = chooseClips(rows, 3, LOCALE_PREFERENCE.en);
  assert.deepEqual(r.clips.map((c) => c?.id ?? null), ["c", "b", null]);
  assert.equal(r.availability, "partial");
  assert.equal(chooseClips(rows, 2, LOCALE_PREFERENCE.en).availability, "full");
  assert.equal(chooseClips(rows, 3, LOCALE_PREFERENCE.zh).clips[2]?.id, "z");
  assert.equal(chooseClips([clip({ sentenceOrd: null })], 2, LOCALE_PREFERENCE.en).availability, "none");
  assert.equal(chooseClips([], 0, ["en-US"]).availability, "none");
});

test("zh never falls back to another Chinese locale", () => {
  assert.deepEqual(LOCALE_PREFERENCE.zh, ["zh-TW"]);
  assert.equal(chooseClips([clip({ locale: "zh-CN" as any })], 1, LOCALE_PREFERENCE.zh).availability, "none");
});

test("provenance text never presents generated or unreviewed audio as recorded and reviewed", () => {
  assert.equal(provenanceText([]), "");
  assert.match(provenanceText([clip({ origin: "tts-generated", reviewStatus: "preview" })]), /PREVIEW.*machine-generated.*not reviewed/);
  assert.match(provenanceText([clip({ reviewStatus: "preview" })]), /not yet reviewed/);
  assert.match(provenanceText([clip({})]), /Recorded audio, reviewed/);
  assert.match(provenanceText([clip({}), clip({ origin: "tts-generated" })]), /PREVIEW/);
});
