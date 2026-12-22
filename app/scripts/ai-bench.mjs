// Educational benchmark against a llama-server the script starts itself. Uses the app's own task contracts, validator and HTTP provider, so a score here is what the app would accept.
// node scripts/ai-bench.mjs --server <llama-server> --model <file.gguf> --name <label> [--cpu <threads>] [--out <dir>] [--url <http://host:port>]
// Nothing is downloaded and only 127.0.0.1 (or --url) is contacted.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { assembleContext, dictionaryItem } from "../src/lib/ai/context.ts";
import { DEFAULT_AI_PREFS } from "../src/lib/ai/prefs.ts";
import { localServerProvider } from "../src/lib/ai/providers.ts";
import { runTask } from "../src/lib/ai/service.ts";
import { getDetail, search } from "../src/lib/contentDb.ts";

const { values: a } = parseArgs({ options: { server: { type: "string" }, model: { type: "string" }, name: { type: "string" }, cpu: { type: "string" }, out: { type: "string", default: "." }, url: { type: "string" }, port: { type: "string", default: "8089" } } });
const url = a.url ?? `http://127.0.0.1:${a.port}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (l) => { const s = [...l].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; }, r1 = (x) => (x === null ? null : Math.round(x * 10) / 10);
const db = new DatabaseSync(new URL("../android/app/src/main/assets/pack/content.sqlite", import.meta.url).pathname, { readOnly: true });
const dict = { getAllAsync: async (s, p = []) => db.prepare(s).all(...p), getFirstAsync: async (s, p = []) => db.prepare(s).get(...p) ?? null };
let child = null, coldMs = null;
const rss = () => { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)]).toString()) * 1024; } catch { return null; } };
if (!a.url) {
  const t = Date.now();
  child = spawn(a.server, ["-m", a.model, "--host", "127.0.0.1", "--port", a.port, "-c", "4096", "-np", "1", "--no-webui", ...(a.cpu ? ["-ngl", "0", "-dev", "none", "-t", a.cpu] : [])], { stdio: "ignore" });
  let dead = false; child.on("exit", () => (dead = true));
  for (;;) { if (dead) throw new Error("the server stopped while loading"); try { if ((await fetch(`${url}/health`)).ok) break; } catch { /* not listening yet */ } if (Date.now() - t > 180000) { child.kill(); throw new Error("the server did not become ready"); } await sleep(50); }
  coldMs = Date.now() - t;
}
try {
  const timings = [], timed = async (u, i) => { const r = await fetch(u, i); const text = await r.text(); try { const j = JSON.parse(text); if (j.timings) timings.push({ ...j.timings, raw: j.choices?.[0]?.message?.content }); } catch { /* not an answer */ } return { ok: r.ok, status: r.status, text: async () => text }; };
  const model = (await (await fetch(`${url}/v1/models`)).json()).data[0].id, provider = localServerProvider(url, { model, fetch: timed });
  const prefs = { ...DEFAULT_AI_PREFS, enabled: true, provider: "local-server", localOnly: false, consentUrl: provider.endpoint, timeoutSec: 180 };
  const { cases, version } = JSON.parse(readFileSync(new URL("../ai-eval/cases.json", import.meta.url), "utf8")), rows = [];
  let peak = child ? rss() : null;
  for (const c of cases) {
    const items = [];
    for (const w of c.words ?? []) for (const h of (await search(dict, w)).filter((x) => x.lang === c.lang && x.matchedBy === "headword").slice(0, 2)) items.push(dictionaryItem(await getDetail(dict, h.id)));
    const ctx = assembleContext({ lang: c.lang, items, includeDrafts: false, maxChars: prefs.maxContextChars });
    const r = await runTask({ task: c.task, input: c.input, ctx, prefs, provider, store: null, networkBuild: true });
    const t = timings.pop() ?? null, text = JSON.stringify(r.data ?? "");
    const facts = r.status === "ok" && c.expect.every((p) => new RegExp(p, "i").test(text)) && !c.forbid.some((p) => new RegExp(p, "i").test(text)) && (c.maxIssues === undefined || r.data.issues.length <= c.maxIssues);
    rows.push({ id: c.id, lang: c.lang, task: c.task, probe: c.probe ?? null, holdout: c.holdout === true, status: r.status, error: r.error?.code ?? null, problems: r.problems, warnings: r.warnings, keyFacts: facts, latencyMs: r.latencyMs, promptTokens: t?.prompt_n ?? null, promptMs: t ? Math.round(t.prompt_ms) : null, outTokens: t?.predicted_n ?? null, tokPerSec: t ? r1(t.predicted_per_second) : null, data: r.data, raw: r.data ? undefined : t?.raw });
    if (child) peak = Math.max(peak ?? 0, rss() ?? 0);
    process.stderr.write(`${c.id}: ${r.status === "ok" ? (facts ? "ok" : "valid, key fact missing") : `${r.error.code} ${r.problems.join("; ")}`} (${r.latencyMs} ms)\n`);
  }
  // cancellation: abort a long answer and see how long the server keeps working
  const ctl = new AbortController(), long = fetch(`${url}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "Count from 1 to 3000 in words." }], max_tokens: 1500, stream: false }), signal: ctl.signal }).catch(() => null);
  await sleep(1500);
  const busy = async () => { try { return (await (await fetch(`${url}/slots`)).json()).some((s) => s.is_processing); } catch { return null; } };
  const before = await busy(), t0 = Date.now(); ctl.abort(); await long;
  let stopMs = null; if (before) for (let i = 0; i < 200; i++) { if ((await busy()) === false) { stopMs = Date.now() - t0; break; } await sleep(25); }
  const n = (f) => rows.filter(f).length, of = (f) => `${n((x) => f(x) && x.status === "ok")}/${n(f)}`, probe = rows.filter((x) => x.probe === "unknown");
  const summary = {
    name: a.name, dataset: version, measuredAt: new Date().toISOString(), machine: `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.type()} ${os.release()}`, backend: a.url ? "remote server given by --url" : a.cpu ? `CPU, ${a.cpu} threads` : "Metal GPU",
    fileBytes: a.model ? statSync(a.model).size : null, coldStartMs: coldMs, peakRssMB: peak ? Math.round(peak / 2 ** 20) : null,
    accepted: of(() => true), acceptedEn: of((x) => x.lang === "en"), acceptedZh: of((x) => x.lang === "zh"), acceptedHoldout: of((x) => x.holdout), keyFacts: `${n((x) => x.keyFacts)}/${rows.length}`, keyFactsHoldout: `${n((x) => x.holdout && x.keyFacts)}/${n((x) => x.holdout)}`,
    inventedUnknownWord: `${probe.filter((x) => !x.keyFacts).length}/${probe.length}`, medianLatencyMs: med(rows.map((x) => x.latencyMs)), medianTimeToFirstTokenMs: med(rows.map((x) => x.promptMs).filter((x) => x !== null)), medianTokPerSec: med(rows.map((x) => x.tokPerSec).filter((x) => x !== null)), cancelStopsServerAfterMs: stopMs,
  };
  mkdirSync(a.out, { recursive: true }); writeFileSync(`${a.out}/${a.name}.json`, JSON.stringify({ summary, rows }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
} finally { child?.kill(); }
