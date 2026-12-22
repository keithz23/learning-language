// Educational benchmark against a llama-server the script starts itself. Uses the app's own task contracts, validator and HTTP provider, so a score here is what the app would accept.
// node scripts/ai-bench.mjs --server <llama-server> --model <file.gguf> --name <label> [--cpu <threads>] [--out <dir>] [--url <http://host:port>]
// Nothing is downloaded and only 127.0.0.1 (or --url) is contacted.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { parseArgs } from "node:util";
import { assembleContext } from "../src/lib/ai/context.ts";
import { DEFAULT_AI_PREFS } from "../src/lib/ai/prefs.ts";
import { localServerProvider } from "../src/lib/ai/providers.ts";
import { runTask } from "../src/lib/ai/service.ts";
import { cancelTest, median as med, openDictionary, round1 as r1, startServer, timedFetch } from "./ai-server.mjs";

const { values: a } = parseArgs({ options: { server: { type: "string" }, model: { type: "string" }, name: { type: "string" }, cpu: { type: "string" }, out: { type: "string", default: "." }, url: { type: "string" }, port: { type: "string", default: "8089" } } });
const local = a.url ? null : await startServer({ server: a.server, model: a.model, port: a.port, cpu: a.cpu }), url = a.url ?? local.url, coldMs = local?.coldStartMs ?? null, rss = () => local?.rssBytes() ?? null, lookUp = openDictionary();
try {
  const { timings, fetch: timed } = timedFetch();
  const model = (await (await fetch(`${url}/v1/models`)).json()).data[0].id, provider = localServerProvider(url, { model, fetch: timed });
  const prefs = { ...DEFAULT_AI_PREFS, enabled: true, provider: "local-server", localOnly: false, consentUrl: provider.endpoint, timeoutSec: 180 };
  const { cases, version } = JSON.parse(readFileSync(new URL("../ai-eval/cases.json", import.meta.url), "utf8")), rows = [];
  let peak = rss();
  for (const c of cases) {
    const items = await lookUp(c.words, c.lang);
    const ctx = assembleContext({ lang: c.lang, items, includeDrafts: false, maxChars: prefs.maxContextChars });
    const r = await runTask({ task: c.task, input: c.input, ctx, prefs, provider, store: null, networkBuild: true });
    const t = timings.pop() ?? null, text = JSON.stringify(r.data ?? "");
    const facts = r.status === "ok" && c.expect.every((p) => new RegExp(p, "i").test(text)) && !c.forbid.some((p) => new RegExp(p, "i").test(text)) && (c.maxIssues === undefined || r.data.issues.length <= c.maxIssues);
    rows.push({ id: c.id, lang: c.lang, task: c.task, probe: c.probe ?? null, holdout: c.holdout === true, status: r.status, error: r.error?.code ?? null, problems: r.problems, warnings: r.warnings, keyFacts: facts, latencyMs: r.latencyMs, promptTokens: t?.prompt_n ?? null, promptMs: t ? Math.round(t.prompt_ms) : null, outTokens: t?.predicted_n ?? null, tokPerSec: t ? r1(t.predicted_per_second) : null, data: r.data, raw: r.data ? undefined : t?.raw });
    if (local) peak = Math.max(peak ?? 0, rss() ?? 0);
    process.stderr.write(`${c.id}: ${r.status === "ok" ? (facts ? "ok" : "valid, key fact missing") : `${r.error.code} ${r.problems.join("; ")}`} (${r.latencyMs} ms)\n`);
  }
  // cancellation: abort a long answer and see how long the server keeps working
  const stopMs = await cancelTest(url);
  const n = (f) => rows.filter(f).length, of = (f) => `${n((x) => f(x) && x.status === "ok")}/${n(f)}`, probe = rows.filter((x) => x.probe === "unknown");
  const summary = {
    name: a.name, dataset: version, measuredAt: new Date().toISOString(), machine: `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.type()} ${os.release()}`, backend: a.url ? "remote server given by --url" : a.cpu ? `CPU, ${a.cpu} threads` : "Metal GPU",
    fileBytes: a.model ? statSync(a.model).size : null, coldStartMs: coldMs, peakRssMB: peak ? Math.round(peak / 2 ** 20) : null,
    accepted: of(() => true), acceptedEn: of((x) => x.lang === "en"), acceptedZh: of((x) => x.lang === "zh"), acceptedHoldout: of((x) => x.holdout), keyFacts: `${n((x) => x.keyFacts)}/${rows.length}`, keyFactsHoldout: `${n((x) => x.holdout && x.keyFacts)}/${n((x) => x.holdout)}`,
    inventedUnknownWord: `${probe.filter((x) => !x.keyFacts).length}/${probe.length}`, medianLatencyMs: med(rows.map((x) => x.latencyMs)), medianTimeToFirstTokenMs: med(rows.map((x) => x.promptMs).filter((x) => x !== null)), medianTokPerSec: med(rows.map((x) => x.tokPerSec).filter((x) => x !== null)), cancelStopsServerAfterMs: stopMs,
  };
  mkdirSync(a.out, { recursive: true }); writeFileSync(`${a.out}/${a.name}.json`, JSON.stringify({ summary, rows }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
} finally { local?.stop(); }
