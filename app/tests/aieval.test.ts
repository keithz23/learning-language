import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
// @ts-ignore plain JavaScript tools
import { CATEGORIES, CRITERIA, HEAD, makeSheet, parseCsv, parseRatings, score, toCsv, upperBoundIfNone, validateSet } from "../scripts/ai-eval-lib.mjs";
// @ts-ignore plain JavaScript tools
import { fits, parseBattery, parseDfFreeMB, parseFrames, parseMeminfo, parseProc, parseThermal, stopReason, summarizeRun } from "../scripts/ai-phone-lib.mjs";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../ai-eval/${f}`, import.meta.url), "utf8"));
const set = read("heldout-v1.json");
const result = (name: string, status = "ok") => ({ name, setSha256: "s", rows: set.cases.map((c: any) => ({ id: c.id, status, warnings: [], data: { summary_vi: `=1+1 "${name === "A" ? "x" : "y"}",\ndòng 2` } })) });
/** Fills every row of a sheet the way a rater would. */
const fill = (csv: string, value: string, critical: (item: string) => boolean) => { const [h, ...rows] = parseCsv(csv); return toCsv([h, ...rows.map((r: string[]) => r.map((v, i) => (CRITERIA.includes(h[i]) ? value : h[i] === "critical_error" ? (critical(r[0]) ? "yes" : "no") : v)))]); };

test("held-out set: complete, balanced and separate from the development cases", () => {
  assert.deepEqual(validateSet(set), []);
  for (const k of CATEGORIES) assert.equal(set.cases.filter((c: any) => c.cat === k).length, 8, k);
  const key = (c: any) => JSON.stringify(c.input), dev = new Set(read("cases.json").cases.map(key));
  assert.deepEqual(set.cases.filter((c: any) => dev.has(key(c))).map((c: any) => c.id), []);
});
test("sheet is blind, survives a spreadsheet and lists only answers the app would show", () => {
  const s = makeSheet(set, [result("A"), result("B"), result("C", "error")], 7), [h, ...rows] = parseCsv(s.csv);
  assert.deepEqual(h, HEAD); assert.equal(rows.length, 160);
  assert.ok(!/"?model"?|\bA\.json/.test(h.join())); assert.ok(rows.every((r: string[]) => r.length === HEAD.length));
  assert.equal(new Set(Object.values(s.key.items).map((k: any) => k.model)).size, 2);
  assert.equal(makeSheet(set, [result("A"), result("B"), result("C", "error")], 7).csv, s.csv);
  assert.deepEqual(parseCsv(toCsv([["=SUM(A1)", 'a"b', "x\ny"]])), [["'=SUM(A1)", 'a"b', "x\ny"]]);
  assert.deepEqual(parseCsv("item;b\r\nQ1;2\r\n"), [["item", "b"], ["Q1", "2"]]);
});
test("ratings: incomplete or impossible values are refused, empty rows are skipped", () => {
  const { csv } = makeSheet(set, [result("A")], 7);
  assert.equal(parseRatings(csv).length, 0);
  assert.equal(parseRatings(fill(csv, "2", () => false)).length, 80);
  assert.throws(() => parseRatings(fill(csv, "5", () => false)), /0, 1, 2 or NA/);
  assert.throws(() => parseRatings(fill(csv, "NA", () => false)), /at least one/);
});
test("only enough human raters with the right languages can clear a category; a model's own opinion never does", () => {
  const res = [result("A")], { csv, key } = makeSheet(set, res, 7), good = parseRatings(fill(csv, "2", () => false));
  const v = (raters: any[]) => score(set, key, res, raters).models.A;
  const ai = v([{ id: "m1", kind: "ai", reads: ["vi", "zh-TW", "en"], ratings: good }, { id: "m2", kind: "ai", reads: ["vi", "zh-TW", "en"], ratings: good }]);
  assert.ok(CATEGORIES.every((k: string) => ai[k].verdict.startsWith("NOT DECIDED") && ai[k].aiScreening.rated === 8));
  const viOnly = v([{ id: "R1", kind: "human", reads: ["vi", "en"], ratings: good }, { id: "R2", kind: "human", reads: ["vi"], ratings: good }]);
  assert.equal(viOnly["english-grammar"].verdict, "candidate"); assert.match(viOnly["taiwan-vocabulary"].verdict, /NOT DECIDED/);
  const full = [{ id: "R1", kind: "human", reads: ["vi", "en"], ratings: good }, { id: "R2", kind: "human", reads: ["vi", "zh-TW"], ratings: good }];
  assert.ok(CATEGORIES.every((k: string) => v(full)[k].verdict === "candidate"));
  const one = Object.entries(key.items).find(([, k]: any) => k.case === "eg1")![0], strict = parseRatings(fill(csv, "2", (i) => i === one));
  const r = v([full[1], { ...full[0], ratings: strict }]);
  assert.equal(r["english-grammar"].verdict, "NOT READY"); assert.deepEqual(r["english-grammar"].human.critical, ["eg1"]); assert.equal(r["english-grammar"].human.agreeOnCritical, "7/8");
  assert.equal(score(set, key, res, full).notesConfirmed, false);
  assert.throws(() => score(set, key, [{ ...res[0], setSha256: "other" }], full), /different version/);
  assert.equal(upperBoundIfNone(8), 31);
});
test("phone tools: Android output, fit and stop rules", () => {
  assert.deepEqual(parseBattery("  AC powered: false\n  USB powered: true\n  Charge counter: 3205000\n  level: 81\n  temperature: 317\n"), { level: 81, tempC: 31.7, chargeMah: 3205, powered: true });
  assert.deepEqual(parseMeminfo("MemTotal:  7812345 kB\nMemFree: 1 kB\nMemAvailable:  4194304 kB\n"), { totalMB: 7629, availableMB: 4096 });
  assert.deepEqual(parseProc("VmHWM:\t 2048000 kB\nVmRSS:\t 1024000 kB\n"), { rssMB: 1000, peakMB: 2000 });
  assert.equal(parseThermal("IsStatusOverride: false\nThermal Status: 2\n"), 2); assert.equal(parseThermal("nothing"), null);
  assert.deepEqual(parseFrames("Total frames rendered: 200\nJanky frames: 13 (6.50%)\n50th percentile: 7ms\n90th percentile: 15ms\n99th percentile: 40ms"), { total: 200, jankyPercent: 6.5, p50Ms: 7, p90Ms: 15, p99Ms: 40 });
  assert.equal(parseDfFreeMB("Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/x 100 50 10485760 1% /data"), 10240);
  assert.equal(fits({ modelBytes: 2620370976, freeMB: 9000, availableMB: 4000 }).length, 0); assert.equal(fits({ modelBytes: 2620370976, freeMB: 3000, availableMB: 3000 }).length, 2);
  const b = { level: 80, tempC: 30, chargeMah: 1, powered: false };
  assert.equal(stopReason(b, 1), null); assert.match(stopReason({ ...b, tempC: 45 }, 0)!, /45/); assert.match(stopReason(b, 3)!, /thermal/); assert.match(stopReason({ ...b, level: 19 }, null)!, /19%/);
});
test("phone tools: a long run reports slowdown, and battery use only when unplugged", () => {
  const s = (i: number, powered = false) => ({ t: i * 60000, tokPerSec: 10 - i * 0.5, level: 90 - i, tempC: 30 + i, chargeMah: 4000 - i * 40, powered, thermal: i > 5 ? 2 : 0, availableMB: 2000 - i, peakMB: 2600 });
  const r = summarizeRun(Array.from({ length: 11 }, (_, i) => s(i)))!;
  assert.equal(r.minutes, 10); assert.equal(r.batteryDropPercent, 10); assert.equal(r.batteryMah, 400); assert.equal(r.maxTempC, 40); assert.equal(r.maxThermalStatus, 2); assert.ok(r.slowdownPercent! > 30);
  const c = summarizeRun(Array.from({ length: 5 }, (_, i) => s(i, true)))!; assert.equal(c.batteryDropPercent, null); assert.match(c.batteryNote!, /charging/);
});
