// Simplified/Traditional character pairs for dictation feedback, read from the dictionary's own forms (script Hans -> lemma). Used to
// say "this is the simplified form of X"; whether such an answer is ACCEPTED is the learner's explicit preference, never the default.
import type { SQLiteDatabase } from "expo-sqlite";

export async function variantTable(content: SQLiteDatabase, expected: string): Promise<(e: string, a: string) => boolean> {
  const chars = [...new Set([...expected.normalize("NFKC")].filter((c) => /\p{Script=Han}/u.test(c)))];
  const map = new Map<string, Set<string>>();
  if (chars.length) {
    const rows = await content.getAllAsync<{ lemma: string; text: string }>(
      `SELECT l.lemma, f.text FROM lexeme l JOIN form f ON f.lexeme_id = l.id WHERE l.language_code = 'zh' AND f.script = 'Hans' AND l.lemma IN (${chars.map(() => "?").join(",")}) AND length(f.text) = 1`, chars);
    for (const r of rows) (map.get(r.lemma) ?? map.set(r.lemma, new Set()).get(r.lemma)!).add(r.text);
  }
  return (e, a) => map.get(e)?.has(a) === true;
}
