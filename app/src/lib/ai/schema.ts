// The small JSON Schema subset used by the task contracts, checked in plain code. Unknown keys are refused, so a model cannot smuggle extra instructions or fields.
import type { JsonSchema } from "./types.ts";

export function checkSchema(v: unknown, s: JsonSchema, at = "output"): string[] {
  if (s.type === "string") {
    if (typeof v !== "string") return [`${at} must be text`];
    const n = v.trim().length;
    if (n < (s.minLength ?? 0)) return [`${at} is empty or too short`];
    if (s.maxLength !== undefined && v.length > s.maxLength) return [`${at} is longer than ${s.maxLength} characters`];
    return [];
  }
  if (s.type === "boolean") return typeof v === "boolean" ? [] : [`${at} must be true or false`];
  if (s.type === "array") {
    if (!Array.isArray(v)) return [`${at} must be a list`];
    if (v.length < (s.minItems ?? 0)) return [`${at} needs at least ${s.minItems} item(s)`];
    if (s.maxItems !== undefined && v.length > s.maxItems) return [`${at} has more than ${s.maxItems} items`];
    return v.flatMap((x, i) => checkSchema(x, s.items!, `${at}[${i}]`));
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return [`${at} must be an object`];
  const props = s.properties ?? {}, o = v as Record<string, unknown>;
  return [
    ...(s.required ?? []).filter((k) => !Object.hasOwn(o, k)).map((k) => `${at}.${k} is missing`),
    ...Object.keys(o).filter((k) => !Object.hasOwn(props, k)).map((k) => `${at}.${k} is not allowed`),
    ...Object.keys(props).filter((k) => Object.hasOwn(o, k)).flatMap((k) => checkSchema(o[k], props[k], `${at}.${k}`)),
  ];
}
/** Exactly one JSON object, optionally wrapped in a code fence or preceded by a closed thinking block. Broken JSON is reported, never repaired. */
export function extractJson(text: string): { value: unknown } | { error: string } {
  let t = text.trim().replace(/^<think>[\s\S]*?<\/think>\s*/, "").trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  if (fence) t = fence[1];
  if (!t) return { error: "The model returned nothing." };
  try { return { value: JSON.parse(t) }; } catch { return { error: "The model did not return valid JSON." }; }
}
