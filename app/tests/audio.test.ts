import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseVoice, parseLocale, usableLocale, voiceStatusText, canSpeakOffline } from "../src/lib/audio/voices.ts";
import { SentencePlayer, type Item } from "../src/lib/audio/player.ts";
import type { AudioNative, AudioEventName, VoiceInfo, TtsResult } from "../src/lib/audio/types.ts";

const V = (name: string, locale: string, o: Partial<VoiceInfo> = {}): VoiceInfo => ({ name, locale, quality: 300, latency: 200, networkRequired: false, notInstalled: false, ...o });

test("parseLocale handles Android forms and maps Mandarin 'cmn' to zh", () => {
  assert.deepEqual(parseLocale("zh_TW"), { lang: "zh", region: "TW", script: "" });
  assert.deepEqual(parseLocale("cmn-TW"), { lang: "zh", region: "TW", script: "" });
  assert.deepEqual(parseLocale("zh-Hant-TW"), { lang: "zh", region: "TW", script: "Hant" });
  assert.equal(parseLocale("yue-HK").lang, "yue");
});

test("English prefers en-US, then en-GB; other English only as a labelled fallback", () => {
  const vs = [V("gb", "en-GB"), V("us", "en-US"), V("au", "en-AU")];
  assert.equal(chooseVoice(vs, "en").voice?.name, "us");
  assert.equal(chooseVoice(vs.filter((v) => v.name !== "us"), "en").voice?.name, "gb");
  const only = chooseVoice([V("au", "en-AU")], "en");
  assert.equal(only.voice?.name, "au");
  assert.equal(only.preferred, false);
  assert.match(voiceStatusText(only, "en"), /not en-US\/en-GB/);
});

test("Traditional Chinese uses zh-TW only: zh-CN, zh-HK, Hans and Cantonese are never substituted", () => {
  const others = [V("cn", "zh-CN"), V("hk", "zh-HK"), V("hans", "zh-Hans-CN"), V("yue", "yue-HK"), V("en", "en-US")];
  const c = chooseVoice(others, "zh");
  assert.equal(c.voice, null);
  assert.equal(c.ignoredOtherChinese, 4);
  assert.match(voiceStatusText(c, "zh"), /No Traditional Chinese \(Taiwan\) voice is installed\. 4 other Chinese voice/);
  assert.equal(chooseVoice([...others, V("tw", "cmn-TW")], "zh").voice?.name, "tw");
  assert.equal(usableLocale(V("x", "zh-Hant-TW"), "zh"), "zh-TW");
});

test("offline is only claimed when the platform reports an installed, non-network voice", () => {
  const net = chooseVoice([V("n", "en-US", { networkRequired: true })], "en");
  assert.equal(net.offline, "network-required");
  assert.equal(canSpeakOffline(net), false);
  assert.match(voiceStatusText(net, "en"), /will not work offline/);
  const miss = chooseVoice([V("m", "en-US", { notInstalled: true })], "en");
  assert.equal(miss.offline, "not-installed");
  assert.equal(canSpeakOffline(miss), false);
  assert.equal(canSpeakOffline(chooseVoice([V("l", "en-US")], "en")), true);
  // an installed offline voice beats a nicer-quality network one
  assert.equal(chooseVoice([V("net", "en-US", { networkRequired: true, quality: 500 }), V("loc", "en-GB", { quality: 100 })], "en").voice?.name, "loc");
  // a wanted voice wins when usable, and is ignored when it is not a usable voice for the language
  assert.equal(chooseVoice([V("a", "en-US"), V("b", "en-GB")], "en", "b").voice?.name, "b");
  assert.equal(chooseVoice([V("a", "en-US"), V("cn", "zh-CN")], "en", "cn").voice?.name, "a");
});

test("engine lists no voices but supports the language: honest status, no offline claim", () => {
  const c = chooseVoice([], "en");
  assert.match(voiceStatusText(c, "en", 0), /not known/);
  assert.match(voiceStatusText(c, "en", -2), /No English voice is installed/);
});

// ---- the sentence player against a fake engine
class Fake implements AudioNative {
  log: string[] = [];
  handlers = new Map<string, Array<(e: any) => void>>();
  speakResult: TtsResult = "ok";
  pos = 0; active = true;
  async ttsInfo() { return { available: true }; }
  async ttsVoices() { return []; }
  async ttsLanguageStatus() { return 0; }
  async ttsSpeak(id: string, text: string, tag: string, voice: string | null, rate: number, _strict: boolean) { this.log.push(`speak ${id} ${text} ${tag} ${voice} ${rate}`); return this.speakResult; }
  async ttsStop() { this.log.push("ttsStop"); }
  async ttsSynthesize() { return "ok" as TtsResult; }
  async playFile(path: string, rate: number, start: number) { this.log.push(`play ${path} ${rate} ${start}`); this.pos = start; return 1000; }
  async playerPause() { this.log.push("pause"); }
  async playerResume() { this.log.push("resume"); }
  async playerSeek(ms: number) { this.log.push(`seek ${ms}`); }
  async playerSetRate(r: number) { this.log.push(`rate ${r}`); }
  async playerStop() { this.log.push("playerStop"); }
  async playerStatus() { return { active: this.active, playing: true, positionMs: this.pos, durationMs: 5000 }; }
  async micStatus() { return {}; } async micRequest() { return {}; }
  async recStart() {} async recStop() { return { durationMs: 0, path: null }; } async recStatus() { return { recording: false, elapsedMs: 0 }; }
  on(name: AudioEventName, cb: (e: any) => void) { const l = this.handlers.get(name) ?? []; l.push(cb); this.handlers.set(name, l); return () => {}; }
  fire(name: string, e: any) { (this.handlers.get(name) ?? []).forEach((f) => f(e)); }
}
const items = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ ord: i, text: `S${i}` }));
const make = (n = 3) => { const f = new Fake(); const p = new SentencePlayer(f, { lang: "en", tag: "en-US", rate: 1, scheduler: { every: () => () => {} } }); p.setItems(items(n)); const seen: string[] = []; p.subscribe((e) => seen.push(`${e.state}@${e.index}`)); return { f, p, seen }; };
const lastId = (f: Fake) => f.log.filter((l) => l.startsWith("speak")).at(-1)!.split(" ")[1];

test("continuous playback goes through every sentence and ends", async () => {
  const { f, p, seen } = make();
  await p.playFrom(0);
  for (let i = 0; i < 3; i++) { f.fire("onTtsDone", { id: lastId(f) }); await new Promise((r) => setImmediate(r)); }
  assert.equal(p.state, "ended");
  assert.deepEqual(f.log.filter((l) => l.startsWith("speak")).map((l) => l.split(" ")[2]), ["S0", "S1", "S2"]);
  assert.equal(seen.at(-1), "ended@2");
});

test("single-sentence play stops after one sentence; repeat-one loops it", async () => {
  const { f, p } = make();
  await p.playSentence(1);
  f.fire("onTtsDone", { id: lastId(f) });
  assert.equal(p.state, "ended");
  p.setRepeat({ mode: "one" });
  await p.playSentence(1);
  for (let i = 0; i < 3; i++) { f.fire("onTtsDone", { id: lastId(f) }); await new Promise((r) => setImmediate(r)); }
  assert.equal(p.state, "playing");
  assert.equal(f.log.filter((l) => l.includes(" S1 ")).length, 5); // 1 single play + 1 play + 3 repeats
});

test("A-B repeat loops the range and a stale event from a sentence already left is ignored", async () => {
  const { f, p } = make(5);
  p.setRepeat({ mode: "range", a: 1, b: 2 });
  await p.playFrom(1);
  const first = lastId(f);
  f.fire("onTtsDone", { id: first }); await new Promise((r) => setImmediate(r));
  f.fire("onTtsDone", { id: first }); await new Promise((r) => setImmediate(r)); // stale: same id again
  f.fire("onTtsDone", { id: lastId(f) }); await new Promise((r) => setImmediate(r));
  const spoken = f.log.filter((l) => l.startsWith("speak")).map((l) => l.split(" ")[2]);
  assert.deepEqual(spoken, ["S1", "S2", "S1"]);
  p.setRepeat({ mode: "range", a: 4, b: 2 }); // reversed bounds are normalised
  assert.deepEqual(p.repeat, { mode: "range", a: 2, b: 4 });
});

test("pause stops TTS and resume re-speaks the same sentence; stop returns to idle", async () => {
  const { f, p } = make();
  await p.playFrom(1);
  await p.pause();
  assert.equal(p.state, "paused");
  f.fire("onTtsDone", { id: "stale" });
  assert.equal(p.state, "paused");
  await p.resume();
  assert.equal(p.state, "playing");
  assert.equal(f.log.filter((l) => l.includes(" S1 ")).length, 2);
  await p.stop();
  assert.equal(p.state, "idle");
});

test("rate change restarts a spoken sentence at the new speed", async () => {
  const { f, p } = make();
  await p.playFrom(0);
  await p.setRate(1.5);
  assert.match(f.log.filter((l) => l.startsWith("speak")).at(-1)!, / 1\.5$/);
});

test("a missing voice or engine becomes 'unavailable' with a reason, never a silent success", async () => {
  const { f, p } = make();
  f.speakResult = "no-voice";
  await p.playFrom(0);
  assert.equal(p.state, "unavailable");
  assert.match(p.reason!, /no voice/);
  f.speakResult = "unavailable";
  await p.playFrom(0);
  assert.match(p.reason!, /no speech engine/);
});

test("clips: a sentence file plays natively; a passage segment ends when the position reaches its end", async () => {
  const f = new Fake();
  let tick: () => void = () => {};
  const p = new SentencePlayer(f, { lang: "en", tag: "en-US", rate: 1, scheduler: { every: (_ms, fn) => { tick = fn; return () => {}; } } });
  p.setItems([{ ord: 0, text: "a", clip: { path: "/x/0.wav" } }, { ord: 1, text: "b", clip: { path: "/x/all.m4a", startMs: 1000, endMs: 2000 } }]);
  await p.playFrom(0);
  assert.ok(f.log.includes("play /x/0.wav 1 0"));
  f.fire("onPlayerDone", {}); await new Promise((r) => setImmediate(r));
  assert.ok(f.log.includes("play /x/all.m4a 1 1000"));
  f.pos = 1500; tick(); await new Promise((r) => setImmediate(r));
  assert.equal(p.state, "playing");
  f.pos = 2000; tick(); await new Promise((r) => setImmediate(r));
  assert.equal(p.state, "ended");
});
