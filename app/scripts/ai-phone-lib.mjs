// Reads the text that Android's own tools print. Pure functions, tested with samples; used by ai-phone-bench.mjs.
const num = (t, re) => { const m = t.match(re); return m ? Number(m[1]) : null; };
/** dumpsys battery. Temperature is printed in tenths of a degree, the charge counter in microamp-hours. */
export const parseBattery = (t) => { const temp = num(t, /^\s*temperature:\s*(-?\d+)/m), c = num(t, /^\s*Charge counter:\s*(-?\d+)/m);
  return { level: num(t, /^\s*level:\s*(\d+)/m), tempC: temp === null ? null : temp / 10, chargeMah: c ? c / 1000 : null, powered: /^\s*(AC|USB|Wireless|Dock) powered:\s*true/m.test(t) }; };
export const parseMeminfo = (t) => ({ totalMB: Math.round((num(t, /^MemTotal:\s*(\d+)/m) ?? 0) / 1024), availableMB: Math.round((num(t, /^MemAvailable:\s*(\d+)/m) ?? 0) / 1024) });
/** /proc/<pid>/status: memory used now and the highest so far. */
export const parseProc = (t) => { const mb = (re) => { const v = num(t, re); return v === null ? null : Math.round(v / 1024); }; return { rssMB: mb(/^VmRSS:\s*(\d+)/m), peakMB: mb(/^VmHWM:\s*(\d+)/m) }; };
/** 0 none, 1 light, 2 moderate, 3 severe, 4 critical, 5 emergency, 6 shutdown. null = the phone does not report it. */
export const parseThermal = (t) => num(t, /Thermal Status:\s*(\d)/);
export const parseFrames = (t) => { const total = num(t, /Total frames rendered:\s*(\d+)/), janky = num(t, /Janky frames:\s*(\d+)/); return { total, jankyPercent: total ? Math.round(((janky ?? 0) / total) * 1000) / 10 : null, p50Ms: num(t, /50th percentile:\s*(\d+)ms/), p90Ms: num(t, /90th percentile:\s*(\d+)ms/), p99Ms: num(t, /99th percentile:\s*(\d+)ms/) }; };
export const parseDfFreeMB = (t) => { const l = t.trim().split("\n").at(-1).trim().split(/\s+/); return Math.round(Number(l[3]) / 1024); };
/** A test phone must keep working: leave 1 GB of storage and 1 GB of memory after the model is loaded. */
export function fits({ modelBytes, freeMB, availableMB }) {
  const m = Math.ceil(modelBytes / 2 ** 20), out = [];
  if (freeMB < m + 1024) out.push(`storage: needs ${m + 1024} MB free, has ${freeMB} MB`);
  if (availableMB < m + 1024) out.push(`memory: needs about ${m + 1024} MB available, has ${availableMB} MB`);
  return out;
}
/** Why to stop a long run now, or null. */
export const stopReason = (b, thermal) => (b.tempC !== null && b.tempC >= 45 ? `battery at ${b.tempC} °C` : thermal !== null && thermal >= 3 ? `thermal status ${thermal}` : b.level !== null && b.level < 20 && !b.powered ? `battery at ${b.level}%` : null);
export function summarizeRun(samples) {
  const ok = samples.filter((s) => s.tokPerSec), part = Math.max(1, Math.floor(ok.length / 5)), med = (l) => { const x = [...l].sort((a, b) => a - b); return x.length ? x[Math.floor(x.length / 2)] : null; }, f = samples[0], l = samples.at(-1);
  if (!f) return null;
  const first = med(ok.slice(0, part).map((s) => s.tokPerSec)), last = med(ok.slice(-part).map((s) => s.tokPerSec)), minutes = (l.t - f.t) / 60000, unplugged = samples.every((s) => !s.powered);
  const mah = f.chargeMah !== null && l.chargeMah !== null ? f.chargeMah - l.chargeMah : null, temps = samples.map((s) => s.tempC).filter((x) => x !== null), th = samples.map((s) => s.thermal).filter((x) => x !== null);
  return { minutes: Math.round(minutes * 10) / 10, answers: ok.length, failed: samples.length - ok.length, tokPerSecFirst: first, tokPerSecLast: last, slowdownPercent: first ? Math.round((1 - last / first) * 100) : null,
    // while charging, battery use means nothing
    batteryDropPercent: unplugged ? f.level - l.level : null, batteryMah: unplugged && mah !== null ? Math.round(mah) : null, batteryNote: unplugged ? null : "phone was charging: battery use not measured",
    startTempC: f.tempC, maxTempC: temps.length ? Math.max(...temps) : null, maxThermalStatus: th.length ? Math.max(...th) : null, minAvailableMB: Math.min(...samples.map((s) => s.availableMB)), peakMB: Math.max(...samples.map((s) => s.peakMB ?? 0)) || null };
}
