// Shared by ai-bench, ai-eval and ai-phone-bench: starts a llama-server on this computer and looks words up in the bundled dictionary. Contacts 127.0.0.1 only.
import { execFileSync, spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { dictionaryItem } from "../src/lib/ai/context.ts";
import { getDetail, search } from "../src/lib/contentDb.ts";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const median = (l) => { const s = [...l].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
export const round1 = (x) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);

export async function waitReady(url, isDead, timeoutMs = 180000) {
  const t = Date.now();
  for (;;) {
    if (isDead()) throw new Error("the server stopped while loading");
    try { if ((await fetch(`${url}/health`)).ok) return Date.now() - t; } catch { /* not listening yet */ }
    if (Date.now() - t > timeoutMs) throw new Error("the server did not become ready");
    await sleep(50);
  }
}
/** `cpu` = number of threads for a CPU-only run; without it the GPU is used. */
export async function startServer({ server, model, port, cpu }) {
  const url = `http://127.0.0.1:${port}`, child = spawn(server, ["-m", model, "--host", "127.0.0.1", "--port", String(port), "-c", "4096", "-np", "1", "--no-webui", ...(cpu ? ["-ngl", "0", "-dev", "none", "-t", cpu] : [])], { stdio: "ignore" });
  let dead = false; child.on("exit", () => (dead = true)); child.on("error", () => (dead = true));
  try {
    const coldStartMs = await waitReady(url, () => dead);
    return { url, coldStartMs, stop: () => child.kill(), rssBytes: () => { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)]).toString()) * 1024; } catch { return null; } } };
  } catch (e) { child.kill(); throw e; }
}
/** fetch that also keeps the timings llama-server adds to each answer. */
export function timedFetch() {
  const timings = [];
  return { timings, fetch: async (u, i) => { const r = await fetch(u, i), text = await r.text(); try { const j = JSON.parse(text); if (j.timings) timings.push({ ...j.timings, raw: j.choices?.[0]?.message?.content }); } catch { /* not an answer */ } return { ok: r.ok, status: r.status, text: async () => text }; } };
}
export function openDictionary() {
  const db = new DatabaseSync(new URL("../android/app/src/main/assets/pack/content.sqlite", import.meta.url).pathname, { readOnly: true });
  const dict = { getAllAsync: async (s, p = []) => db.prepare(s).all(...p), getFirstAsync: async (s, p = []) => db.prepare(s).get(...p) ?? null };
  return async (words, lang) => {
    const items = [];
    for (const w of words ?? []) for (const h of (await search(dict, w)).filter((x) => x.lang === lang && x.matchedBy === "headword").slice(0, 2)) items.push(dictionaryItem(await getDetail(dict, h.id)));
    return items;
  };
}
export async function isBusy(url) { try { return (await (await fetch(`${url}/slots`)).json()).some((s) => s.is_processing); } catch { return null; } }
/** Aborts a long answer and reports how long the server keeps working. null = could not be measured. */
export async function cancelTest(url, afterMs = 1500) {
  const ctl = new AbortController(), long = fetch(`${url}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "Count from 1 to 3000 in words." }], max_tokens: 1500, stream: false }), signal: ctl.signal }).catch(() => null);
  await sleep(afterMs);
  const before = await isBusy(url), t = Date.now(); ctl.abort(); await long;
  if (before) for (let i = 0; i < 400; i++) { if ((await isBusy(url)) === false) return Date.now() - t; await sleep(25); }
  return null;
}
