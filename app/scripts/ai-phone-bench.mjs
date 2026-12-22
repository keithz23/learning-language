// Measures a model on a real Android phone over adb. Procedure and limits: docs/AI_EVALUATION.md, part 2.
// node scripts/ai-phone-bench.mjs check [--serial S] [--model file.gguf]                 reads only; changes nothing on the phone
// node scripts/ai-phone-bench.mjs run --serial S --engine <folder of the Android llama.cpp build> --model file.gguf --sha256 <published> --name <label> --out <dir> [--minutes 20] [--threads 4] [--app <package>]
// node scripts/ai-phone-bench.mjs clean --serial S                                       deletes only /data/local/tmp/ll-ai-bench
// The engine runs as a separate program started by adb, not inside the app, so treat memory and scheduling results as an estimate for the app. Uses only the open development cases, never the held-out set.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { assembleContext } from "../src/lib/ai/context.ts";
import { DEFAULT_AI_PREFS } from "../src/lib/ai/prefs.ts";
import { localServerProvider } from "../src/lib/ai/providers.ts";
import { runTask } from "../src/lib/ai/service.ts";
import { fits, parseBattery, parseDfFreeMB, parseFrames, parseMeminfo, parseProc, parseThermal, stopReason, summarizeRun } from "./ai-phone-lib.mjs";
import { cancelTest, median, openDictionary, round1, sleep, timedFetch, waitReady } from "./ai-server.mjs";

const { values: a, positionals: [cmd] } = parseArgs({ allowPositionals: true, options: { ...Object.fromEntries(["serial", "engine", "model", "sha256", "name", "out"].map((n) => [n, { type: "string" }])), minutes: { type: "string", default: "20" }, threads: { type: "string", default: "4" }, app: { type: "string", default: "vn.local.learninglanguage" }, adb: { type: "string", default: join(homedir(), "Library/Android/sdk/platform-tools/adb") } } });
const DIR = "/data/local/tmp/ll-ai-bench", PORT = 8097, url = `http://127.0.0.1:${PORT}`;
const adb = (...args) => execFileSync(a.adb, [...(a.serial ? ["-s", a.serial] : []), ...args], { encoding: "utf8", maxBuffer: 2 ** 26, stdio: ["ignore", "pipe", "pipe"] });
const sh = (c) => adb("shell", c), q = (s) => { if (!/^[\w./:-]+$/.test(s)) throw new Error(`unsafe name: ${s}`); return s; };
const log = (t) => process.stderr.write(`${t}\n`);
const listed = execFileSync(a.adb, ["devices"], { encoding: "utf8" }).split("\n").slice(1).filter((l) => /\tdevice$/.test(l)).map((l) => l.split("\t")[0]);
if (!listed.length) throw new Error("No phone is connected. Turn on USB debugging or wireless debugging and accept the prompt on the phone.");
if (!a.serial && listed.length > 1) throw new Error(`Several devices: choose one with --serial (${listed.join(", ")})`);
a.serial ??= listed[0];
const battery = () => parseBattery(sh("dumpsys battery")), mem = () => parseMeminfo(sh("cat /proc/meminfo")), thermal = () => parseThermal(sh("dumpsys thermalservice"));
const prop = (p) => sh(`getprop ${p}`).trim();
const device = { model: prop("ro.product.model"), soc: prop("ro.soc.model"), android: prop("ro.build.version.release"), abi: prop("ro.product.cpu.abi"), emulator: prop("ro.kernel.qemu") === "1" || prop("ro.boot.qemu") === "1", ...mem(), freeStorageMB: parseDfFreeMB(sh("df -k /data")) };
const modelBytes = a.model ? statSync(a.model).size : null, problems = modelBytes ? fits({ modelBytes, freeMB: device.freeStorageMB, availableMB: device.availableMB }) : [];

/** Scrolls the app's current screen for a few seconds and reads Android's own frame statistics. */
async function frames() {
  const [w, h] = sh("wm size").match(/(\d+)x(\d+)/).slice(1).map(Number), x = Math.round(w / 2), top = Math.round(h * 0.35), bottom = Math.round(h * 0.7);
  sh(`dumpsys gfxinfo ${q(a.app)} reset`);
  for (let i = 0; i < 8; i++) sh(`input swipe ${x} ${i % 2 ? top : bottom} ${x} ${i % 2 ? bottom : top} 250`);
  return parseFrames(sh(`dumpsys gfxinfo ${q(a.app)}`));
}
let remote = null;
/** `exec` keeps the shell's pid, so exactly this program can be stopped later. */
async function start(modelName) {
  const child = spawn(a.adb, ["-s", a.serial, "shell", `cd ${DIR} && echo $$ && export LD_LIBRARY_PATH=${DIR} && exec ./llama-server -m ${q(modelName)} --host 127.0.0.1 --port ${PORT} -c 4096 -np 1 -t ${Number(a.threads)} --no-webui > server.log 2>&1`], { stdio: ["ignore", "pipe", "ignore"] });
  let dead = false; child.on("exit", () => (dead = true));
  const pid = await new Promise((res, rej) => { child.stdout.once("data", (d) => res(Number(String(d).trim()))); child.once("exit", () => rej(new Error(`the engine did not start; see ${DIR}/server.log`))); });
  remote = { pid, child, dead: () => dead };
  return waitReady(url, () => dead, 300000);
}
async function stop(signal = "TERM") { if (!remote) return null; const { pid, child, dead } = remote, t = Date.now(); try { sh(`kill -${signal} ${pid}`); } catch { /* already gone */ } while (!dead() && Date.now() - t < 15000) await sleep(50); if (!dead()) child.kill(); remote = null; return Date.now() - t; }

if (cmd === "check") {
  console.log(JSON.stringify({ device, battery: battery(), thermalStatus: thermal(), appInstalled: sh(`pm list packages ${q(a.app)}`).includes(`package:${a.app}\n`), problems }, null, 1));
} else if (cmd === "clean") { sh(`rm -rf ${DIR}`); console.log(`Deleted ${DIR} on ${a.serial}`);
} else if (cmd === "run") {
  for (const k of ["engine", "model", "sha256", "name", "out"]) if (!a[k]) throw new Error(`Missing: --${k}`);
  if (problems.length) throw new Error(`This model does not fit this phone. ${problems.join(". ")}. Use a smaller model.`);
  const h = createHash("sha256"); for await (const c of createReadStream(a.model)) h.update(c);
  if (h.digest("hex") !== a.sha256) throw new Error("the model file does not match --sha256");
  const file = q(basename(a.model)), res = { name: a.name, measuredAt: new Date().toISOString(), device, realPhone: !device.emulator, model: file, modelBytes, sha256: a.sha256, threads: Number(a.threads), engineRuns: "separate program started by adb, not inside the app" };
  const { cases } = JSON.parse(readFileSync(new URL("../ai-eval/cases.json", import.meta.url), "utf8")), lookUp = openDictionary();
  try {
    let t = Date.now(); sh(`mkdir -p ${DIR}`); adb("push", "--sync", `${a.engine}/.`, DIR); adb("push", "--sync", a.model, `${DIR}/${file}`); res.copyOverAdbMs = Date.now() - t; sh(`chmod 755 ${DIR}/llama-server`);
    if (!sh(`sha256sum ${DIR}/${file}`).startsWith(a.sha256)) throw new Error("the copy on the phone is damaged");
    adb("forward", `tcp:${PORT}`, `tcp:${PORT}`);
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", "learninglanguage://settings", a.app); await sleep(5000);
    log("frames without AI"); await frames(); /* warm-up, not counted: a screen that just opened is always slower */ res.framesIdle = await frames();
    const before = mem(); log("loading"); res.loadMs = await start(file); // the file was just written, so it is in memory already: a true cold start needs a restart of the phone (see the procedure)
    res.memory = { availableBeforeMB: before.availableMB, availableLoadedMB: mem().availableMB, ...parseProc(sh(`cat /proc/${remote.pid}/status`)) };
    const { timings, fetch } = timedFetch(), model = (await (await globalThis.fetch(`${url}/v1/models`)).json()).data[0].id, provider = localServerProvider(url, { model, fetch }), prefs = { ...DEFAULT_AI_PREFS, enabled: true, provider: "local-server", localOnly: false, consentUrl: provider.endpoint, timeoutSec: 180 };
    const ask = async (c) => { const r = await runTask({ task: c.task, input: c.input, ctx: assembleContext({ lang: c.lang, items: await lookUp(c.words, c.lang), includeDrafts: false, maxChars: prefs.maxContextChars }), prefs, provider, store: null, networkBuild: true }), x = timings.pop(); return { id: c.id, latencyMs: r.latencyMs, firstTokenMs: x ? Math.round(x.prompt_ms) : null, tokPerSec: round1(x?.predicted_per_second), error: r.error?.code ?? null }; };
    log("first answers"); const firstOnes = []; for (const c of cases.slice(0, 6)) firstOnes.push(await ask(c));
    res.speed = { firstRequest: firstOnes[0], medianFirstTokenMs: median(firstOnes.map((x) => x.firstTokenMs).filter((x) => x !== null)), medianTokPerSec: median(firstOnes.map((x) => x.tokPerSec).filter((x) => x !== null)), medianAnswerMs: median(firstOnes.map((x) => x.latencyMs)) };
    log("frames while the model writes"); let busy = true; const work = (async () => { for (let i = 6; busy; i++) await ask(cases[i % cases.length]); })(); await sleep(1500); res.framesBusy = await frames(); busy = false; await work;
    log("cancel"); res.cancelStopsAfterMs = await cancelTest(url, 2500);
    log(`continuous use, ${a.minutes} minutes`); const samples = [], end = Date.now() + Number(a.minutes) * 60000;
    for (let i = 0; Date.now() < end; i++) {
      const x = await ask(cases[i % cases.length]), b = battery(), s = { t: Date.now(), ...x, ...b, thermal: thermal(), availableMB: mem().availableMB, peakMB: parseProc(sh(`cat /proc/${remote.pid}/status`)).peakMB };
      samples.push(s); if (i % 10 === 0) log(`${s.tokPerSec} tok/s, ${s.tempC} °C, battery ${s.level}%`);
      const why = stopReason(b, s.thermal); if (why) { res.stoppedEarly = why; log(`stopped: ${why}`); break; }
    }
    res.sustained = summarizeRun(samples); res.samples = samples;
    log("sudden stop and restart"); const pending = ask(cases[0]); await sleep(800); await stop("KILL"); res.recovery = { requestDuringCrash: (await pending).error ?? "answered", restartMs: await start(file), answerAfterRestart: (await ask(cases[1])).error ?? "ok" };
    log("unload"); const loaded = mem().availableMB; res.unload = { stopMs: await stop(), availableLoadedMB: loaded }; await sleep(3000); res.unload.availableAfterMB = mem().availableMB;
    res.appStillRunning = sh(`pidof ${q(a.app)} || true`).trim() !== "";
  } finally {
    await stop("KILL"); try { adb("forward", "--remove", `tcp:${PORT}`); } catch { /* not set */ }
    mkdirSync(a.out, { recursive: true }); writeFileSync(join(a.out, `${a.name}.json`), JSON.stringify(res, null, 1));
  }
  console.log(JSON.stringify({ ...res, samples: undefined }, null, 1)); log(`The model stays in ${DIR} on the phone. Delete it with: node scripts/ai-phone-bench.mjs clean --serial ${a.serial}`);
} else throw new Error("Use: check, run or clean");
