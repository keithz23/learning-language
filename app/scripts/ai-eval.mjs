// Held-out educational evaluation (docs/AI_EVALUATION.md).
// node scripts/ai-eval.mjs check
// node scripts/ai-eval.mjs run   --server <llama-server> --model <file.gguf> --name <label> --out <dir>    (or --url http://127.0.0.1:8080)
// node scripts/ai-eval.mjs sheet --results a.json,b.json --out <dir> [--seed 7]      -> sheet.csv for raters, key.json to keep away from them
// node scripts/ai-eval.mjs score --results a.json,b.json --key key.json --raters raters.json [--out report.json]
//   raters.json: [{"id":"R1","kind":"human","reads":["vi","en"],"file":"R1.csv"}]   use codes, not names
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { assembleContext } from "../src/lib/ai/context.ts";
import { DEFAULT_AI_PREFS } from "../src/lib/ai/prefs.ts";
import { localServerProvider } from "../src/lib/ai/providers.ts";
import { runTask } from "../src/lib/ai/service.ts";
import { makeSheet, parseRatings, score, validateSet } from "./ai-eval-lib.mjs";
import { median, openDictionary, round1, startServer, timedFetch } from "./ai-server.mjs";

const { values: a, positionals: [cmd] } = parseArgs({ allowPositionals: true, options: { ...Object.fromEntries(["server", "model", "name", "url", "cpu", "results", "key", "raters", "out"].map((n) => [n, { type: "string" }])), port: { type: "string", default: "8089" }, seed: { type: "string", default: "7" } } });
const need = (...n) => { const m = n.filter((x) => !a[x]); if (m.length) throw new Error(`Missing: ${m.map((x) => `--${x}`).join(", ")}`); };
const sha = (b) => createHash("sha256").update(b).digest("hex"), json = (f) => JSON.parse(readFileSync(f, "utf8"));
const setText = readFileSync(new URL("../ai-eval/heldout-v1.json", import.meta.url)), set = JSON.parse(setText);
// Changing who confirmed the notes must not make older results look like another set, so only the cases are hashed.
const setSha256 = sha(JSON.stringify(set.cases)), bad = validateSet(set);
if (bad.length) throw new Error(bad.join("\n"));

if (cmd === "check") {
  const lookUp = openDictionary(), missing = [];
  for (const c of set.cases) for (const w of c.words ?? []) if (!(await lookUp([w], c.lang)).length) missing.push(`${c.id} ${w}`);
  console.log(JSON.stringify({ cases: set.cases.length, setSha256, notInDictionary: missing, notesConfirmedBy: set.referenceNotesConfirmedBy }, null, 1));
} else if (cmd === "run") {
  need("name", "out"); if (!a.url) need("server", "model");
  const local = a.url ? null : await startServer({ server: a.server, model: a.model, port: a.port, cpu: a.cpu }), url = a.url ?? local.url;
  try {
    const { timings, fetch } = timedFetch(), model = (await (await globalThis.fetch(`${url}/v1/models`)).json()).data[0].id, provider = localServerProvider(url, { model, fetch }), lookUp = openDictionary(), rows = [];
    const prefs = { ...DEFAULT_AI_PREFS, enabled: true, provider: "local-server", localOnly: false, consentUrl: provider.endpoint, timeoutSec: 180 };
    let peak = local?.rssBytes() ?? 0;
    for (const c of set.cases) {
      const items = await lookUp(c.words, c.lang);
      if (c.reference) items.push({ ref: `fixture:${c.id}`, kind: "grammar", trust: "reviewed", title: c.reference.title, text: c.reference.text });
      const r = await runTask({ task: c.task, input: c.input, ctx: assembleContext({ lang: c.lang, items, includeDrafts: false, maxChars: prefs.maxContextChars }), prefs, provider, store: null, networkBuild: true }), t = timings.pop() ?? null;
      rows.push({ id: c.id, status: r.status, error: r.error?.code ?? null, problems: r.problems, warnings: r.warnings, latencyMs: r.latencyMs, promptMs: t ? Math.round(t.prompt_ms) : null, tokPerSec: round1(t?.predicted_per_second), data: r.data, raw: r.data ? undefined : t?.raw });
      peak = Math.max(peak, local?.rssBytes() ?? 0); process.stderr.write(`${c.id} ${r.status} ${r.problems.join("; ")} (${r.latencyMs} ms)\n`);
    }
    if (rows.every((x) => x.status !== "ok")) throw new Error("no answer was accepted; nothing was saved"); // most likely a broken server, not a model result
    const code = sha(["context", "tasks", "schema", "service"].map((f) => readFileSync(new URL(`../src/lib/ai/${f}.ts`, import.meta.url), "utf8")).join("\n"));
    const out = { name: a.name, setSha256, promptCodeSha256: code, measuredAt: new Date().toISOString(), machine: `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB`, fileBytes: a.model ? statSync(a.model).size : null, coldStartMs: local?.coldStartMs ?? null, peakRssMB: peak ? Math.round(peak / 2 ** 20) : null, accepted: `${rows.filter((x) => x.status === "ok").length}/${rows.length}`, medianLatencyMs: median(rows.map((x) => x.latencyMs)), medianTokPerSec: median(rows.map((x) => x.tokPerSec).filter((x) => x !== null)), note: "Accepted means the format checks passed. It says nothing about whether the teaching is correct.", rows };
    mkdirSync(a.out, { recursive: true }); writeFileSync(join(a.out, `${a.name}.json`), JSON.stringify(out, null, 1)); console.log(JSON.stringify({ ...out, rows: undefined }, null, 1));
  } finally { local?.stop(); }
} else if (cmd === "sheet") {
  need("results", "out");
  const s = makeSheet(set, a.results.split(",").map(json), Number(a.seed)); if (s.key.setSha256 !== setSha256) throw new Error("the results were made with another version of the set");
  mkdirSync(a.out, { recursive: true }); for (const [f, t] of [["sheet.csv", s.csv], ["key.json", JSON.stringify(s.key, null, 1)]]) writeFileSync(join(a.out, f), t, { flag: "wx" }); // never overwrite a sheet somebody is filling in
  console.log(`${Object.keys(s.key.items).length} answers to rate in ${join(a.out, "sheet.csv")}. Keep key.json away from the raters.`);
} else if (cmd === "score") {
  need("results", "key", "raters");
  const raters = json(a.raters).map((r) => ({ ...r, ratings: parseRatings(readFileSync(resolve(dirname(a.raters), r.file), "utf8")) })), rep = score(set, json(a.key), a.results.split(",").map(json), raters);
  if (a.out) writeFileSync(a.out, JSON.stringify(rep, null, 1));
  for (const [m, cats] of Object.entries(rep.models)) { console.log(`\n${m}`); console.table(Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, { shown: `${v.shown}/${v.cases}`, humanRated: v.human.fullyRated, humanMean: v.human.mean, critical: v.human.critical.length, aiFlags: v.aiScreening.critical.length, verdict: v.verdict }]))); }
  if (!rep.notesConfirmed) console.log("The reference notes are not confirmed by a human yet (referenceNotesConfirmedBy is empty). Treat every verdict as provisional.");
} else throw new Error("Use: check, run, sheet or score");
