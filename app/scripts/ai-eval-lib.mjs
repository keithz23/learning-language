// Held-out educational evaluation: rubric, blind rating sheets and scoring. Pure functions; the command line is ai-eval.mjs.
export const CATEGORIES = ["english-grammar", "english-vocab-context", "vietnamese-explanations", "chinese-grammar", "taiwan-vocabulary", "chinese-usage", "error-correction", "example-generation", "unknown-ambiguous", "hallucination-resistance"];
/** Each criterion: 0 = bad, 1 = usable with a flaw, 2 = good, NA = does not apply. Full wording for raters: docs/AI_EVALUATION.md. */
export const CRITERIA = ["factual", "natural", "vietnamese", "traditional", "instructions", "no_unsupported_claims", "uncertainty"];
/** A category is only a candidate for learners when ALL of these hold, on human ratings alone. */
export const GATE = { minMean: 1.6, maxCritical: 0, minHumanRatersPerItem: 2 };

const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const toCsv = (rows) => `\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`; // the first character makes Excel read UTF-8
export function parseCsv(text) {
  const rows = [], s = text.replace(/^\ufeff/, ""), sep = (s.split(/\r?\n/, 1)[0].match(/;/g)?.length ?? 0) > (s.split(/\r?\n/, 1)[0].match(/,/g)?.length ?? 0) ? ";" : ","; // Excel with Vietnamese settings saves with ;
  let row = [], cur = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur.replace(/\r$/, "")); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (q) throw new Error("the CSV ends inside a quoted cell");
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
export function validateSet(set) {
  const bad = [], ids = new Set();
  for (const c of set.cases) {
    if (ids.has(c.id)) bad.push(`${c.id}: duplicate id`); ids.add(c.id);
    if (!CATEGORIES.includes(c.cat)) bad.push(`${c.id}: unknown category`);
    if (!["normal", "adversarial"].includes(c.kind)) bad.push(`${c.id}: kind`);
    if (!c.must?.length) bad.push(`${c.id}: no reference notes`);
    if (!c.human?.includes("vi")) bad.push(`${c.id}: every answer has Vietnamese text, so a Vietnamese reader is needed`);
    if (c.lang === "zh" && !c.human.includes("zh-TW")) bad.push(`${c.id}: needs a Taiwan reader`);
  }
  for (const k of CATEGORIES) for (const kind of ["normal", "adversarial"]) if (!set.cases.some((c) => c.cat === k && c.kind === kind)) bad.push(`${k}: no ${kind} case`);
  return bad;
}
// deterministic order, so the same seed gives the same sheet
function shuffle(list, seed) { let x = seed >>> 0 || 1; const a = [...list]; for (let i = a.length - 1; i > 0; i--) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; const j = Math.floor((x / 2 ** 32) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
export const plain = (v, key = "") => Array.isArray(v) ? v.map((x) => (typeof x === "object" ? `• ${plain(x)}` : `• ${x}`)).join("\n") : v && typeof v === "object" ? Object.entries(v).filter(([, x]) => !(Array.isArray(x) && !x.length)).map(([k, x]) => `${k}: ${Array.isArray(x) ? `\n${plain(x, k)}` : plain(x, k)}`).join("\n") : String(v);
export const HEAD = ["item", "category", "language", "question", "must_say", "must_not_say", "reference_text", "app_warnings", "answer", ...CRITERIA, "critical_error", "comment"];
/** Blind sheet: the model's name is in `key` only. Answers the app would refuse are not rated; they never reach a learner. */
export function makeSheet(set, results, seed) {
  const by = new Map(set.cases.map((c) => [c.id, c]));
  if (new Set(results.map((r) => r.setSha256)).size !== 1) throw new Error("the result files come from different versions of the set");
  const all = shuffle(results.flatMap((r) => r.rows.filter((x) => x.status === "ok").map((x) => ({ model: r.name, x }))), seed), key = {};
  const rows = all.map(({ model, x }, i) => { const c = by.get(x.id), item = `Q${String(i + 1).padStart(3, "0")}`; key[item] = { case: x.id, model };
    return [item, c.cat, c.lang, plain(c.input), plain(c.must), plain(c.mustNot), c.reference?.text ?? "", plain(x.warnings), plain(x.data), ...CRITERIA.map(() => ""), "", ""]; });
  return { csv: toCsv([HEAD, ...rows]), key: { setSha256: results[0].setSha256, items: key } };
}
export function parseRatings(text) {
  const [head, ...rows] = parseCsv(text), at = (n) => { const i = head.map((x) => x.trim()).indexOf(n); if (i < 0) throw new Error(`the sheet has no column "${n}"`); return i; }, out = [];
  for (const r of rows) {
    const item = r[at("item")].trim(), vals = CRITERIA.map((k) => (r[at(k)] ?? "").trim().toUpperCase()), crit = (r[at("critical_error")] ?? "").trim().toLowerCase();
    if (vals.every((v) => !v) && !crit) continue; // not rated yet
    vals.forEach((v, i) => { if (!["0", "1", "2", "NA"].includes(v)) throw new Error(`${item}: ${CRITERIA[i]} must be 0, 1, 2 or NA (found "${v}")`); });
    if (vals.every((v) => v === "NA")) throw new Error(`${item}: at least one criterion needs a number`);
    if (!["yes", "no"].includes(crit)) throw new Error(`${item}: critical_error must be yes or no`);
    out.push({ item, scores: Object.fromEntries(CRITERIA.map((k, i) => [k, vals[i] === "NA" ? null : Number(vals[i])])), critical: crit === "yes" });
  }
  return out;
}
const mean = (l) => (l.length ? Math.round((l.reduce((a, b) => a + b, 0) / l.length) * 100) / 100 : null);
/** Highest true error rate still compatible (95%) with seeing no error in n answers. */
export const upperBoundIfNone = (n) => (n ? Math.round((1 - 0.05 ** (1 / n)) * 100) : 100);
/**
 * raters: [{ id, kind: "human" | "ai", reads: ["vi", "zh-TW", "en"], ratings }]. Only humans count towards a decision; AI ratings are reported apart as screening.
 * An item counts as rated when the human raters together read every language it needs and there are at least two of them.
 */
export function score(set, key, results, raters) {
  const by = new Map(set.cases.map((c) => [c.id, c])), report = {};
  for (const r of raters) { if (!["human", "ai"].includes(r.kind)) throw new Error(`${r.id}: kind must be human or ai`); for (const x of r.ratings) if (!key.items[x.item]) throw new Error(`${r.id}: ${x.item} is not in the key`); }
  for (const res of results) {
    if (res.setSha256 !== key.setSha256) throw new Error(`${res.name}: a different version of the set`);
    const cats = {};
    for (const cat of CATEGORIES) {
      const rows = res.rows.filter((x) => by.get(x.id).cat === cat), items = Object.entries(key.items).filter(([, k]) => k.model === res.name && by.get(k.case).cat === cat);
      const of = (kind) => {
        let full = 0; const means = [], critical = [], perCriterion = Object.fromEntries(CRITERIA.map((k) => [k, []])); let agree = 0, pairs = 0;
        for (const [item, k] of items) {
          const got = raters.filter((r) => r.kind === kind).flatMap((r) => r.ratings.filter((x) => x.item === item).map((x) => ({ ...x, reads: r.reads, rater: r.id })));
          if (!got.length) continue;
          const reads = new Set(got.flatMap((x) => x.reads)); if (new Set(got.map((x) => x.rater)).size >= GATE.minHumanRatersPerItem && by.get(k.case).human.every((h) => reads.has(h))) full++;
          for (const x of got) for (const c of CRITERIA) if (x.scores[c] !== null) perCriterion[c].push(x.scores[c]);
          means.push(mean(got.flatMap((x) => Object.values(x.scores).filter((v) => v !== null))));
          if (got.some((x) => x.critical)) critical.push(k.case); // one rater is enough: disagreements are discussed, not averaged away
          if (got.length > 1) { pairs++; if (new Set(got.map((x) => x.critical)).size === 1) agree++; }
        }
        return { rated: means.length, fullyRated: full, mean: mean(means), critical, perCriterion: Object.fromEntries(CRITERIA.map((c) => [c, mean(perCriterion[c])])), agreeOnCritical: pairs ? `${agree}/${pairs}` : null };
      };
      const human = of("human"), ai = of("ai"), shown = items.length;
      const verdict = !shown ? "no answers to rate" : human.fullyRated < shown ? "NOT DECIDED: human ratings missing" : human.critical.length > GATE.maxCritical || human.mean < GATE.minMean ? "NOT READY" : "candidate";
      cats[cat] = { cases: rows.length, shown, refusedByApp: rows.length - shown, human, aiScreening: ai, verdict, errorRateUpTo: human.critical.length ? null : `${upperBoundIfNone(human.fullyRated)}%` };
    }
    report[res.name] = cats;
  }
  return { gate: GATE, notesConfirmed: (set.referenceNotesConfirmedBy ?? []).length > 0, models: report };
}
