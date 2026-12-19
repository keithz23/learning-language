// English base-form candidates by suffix rules. The dictionary pack has no English inflection table, so "walks" or "lessons" are not
// headwords or listed forms. These candidates are GUESSES (evidence class 'inferred'): they are used only to offer a lookup and to
// carry a word's state over to its base form, are always labelled as a guess, and are never stored or shipped as data.
// Irregular forms (went, children, better) are not handled: no irregular list is invented here.
const VOWEL = /[aeiouy]/;

/** Ordered base-form candidates for an inflected lowercase English word (never includes the word itself). */
export function baseFormCandidates(word: string): string[] {
  const w = word.toLowerCase().normalize("NFC");
  if (!/^[a-z]+$/.test(w) || w.length < 4) return [];
  const out: string[] = [];
  const add = (s: string) => { if (s.length >= 2 && s !== w && VOWEL.test(s) && !out.includes(s)) out.push(s); };
  const undouble = (s: string) => (s.length > 2 && s[s.length - 1] === s[s.length - 2] && !"aeiouls".includes(s[s.length - 1]) ? s.slice(0, -1) : null);
  if (w.endsWith("ies")) add(w.slice(0, -3) + "y");
  if (w.endsWith("es")) { add(w.slice(0, -2)); }
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) add(w.slice(0, -1));
  if (w.endsWith("ied")) add(w.slice(0, -3) + "y");
  if (w.endsWith("ed")) { const s = w.slice(0, -2); const u = undouble(s); if (u) add(u); add(s); add(s + "e"); }
  if (w.endsWith("ing")) { const s = w.slice(0, -3); const u = undouble(s); if (u) add(u); add(s); add(s + "e"); }
  if (w.endsWith("ier") || w.endsWith("iest")) add(w.slice(0, w.endsWith("ier") ? -3 : -4) + "y");
  if (w.endsWith("er") || w.endsWith("est")) { const s = w.slice(0, w.endsWith("er") ? -2 : -3); const u = undouble(s); if (u) add(u); add(s); add(s + "e"); }
  return out;
}
