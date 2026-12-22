// Optional on-device models: manifest rules and the checks before an import. Pure; the file work is the shared installer (packInstall.ts) through modelStore.ts.
// The app never downloads a model and never ships one. The learner picks a manifest and a model file that are already on the phone.
export class ModelError extends Error {}
export type ModelManifest = {
  modelId: string; modelVersion: string; displayName: string;
  runtime: { name: string; format: "gguf"; minBuild: number };
  quantization: string; contextTokens: number; minRamBytes: number;
  license: { spdx: string; url: string }; source: { repo: string; revision: string; quantizedBy: string };
  artifact: { path: string; bytes: number; sha256: string };
};
/** Licences whose terms allow free use and redistribution without extra conditions on the learner. Anything else needs a decision by the project owner first. */
export const ACCEPTED_LICENSES = ["Apache-2.0", "MIT"] as const;
export const MAX_MODEL_BYTES = 4 * 1024 ** 3;
/** Free space that must remain after the import, so the phone and the learner's own data keep working. */
export const SPACE_MARGIN_BYTES = 1024 ** 3;
const KEYS = ["packKind", "formatVersion", "modelId", "modelVersion", "displayName", "runtime", "quantization", "contextTokens", "minRamBytes", "license", "source", "artifacts"];

export function parseModelManifest(text: string): ModelManifest {
  if (text.length > 20000) throw new ModelError("The manifest is too large.");
  let v: any;
  try { v = JSON.parse(text); } catch { throw new ModelError("The manifest is not valid JSON."); }
  const need = (ok: unknown, what: string) => { if (!ok) throw new ModelError(`Model manifest: ${what}.`); };
  const s = (x: unknown, max = 200): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max, n = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;
  need(v && typeof v === "object" && !Array.isArray(v), "not an object");
  need(v.packKind === "ai-model" && v.formatVersion === 1, "this is not an AI model manifest");
  const extra = Object.keys(v).filter((k) => !KEYS.includes(k));
  need(!extra.length, `unknown field ${extra[0]}`);
  for (const k of ["modelId", "modelVersion"]) need(s(v[k], 80) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(v[k]) && !v[k].includes("__"), `${k} is not a safe name`); // becomes a folder name
  need(s(v.displayName) && s(v.quantization, 40), "name or quantization is missing");
  need(s(v.runtime?.name, 40) && v.runtime?.format === "gguf" && n(v.runtime?.minBuild, 0, 1e9), "runtime is missing or not GGUF");
  need(n(v.contextTokens, 512, 1 << 20) && n(v.minRamBytes, 1, 1024 ** 4), "context size or memory need is missing");
  need(s(v.license?.spdx, 40) && s(v.license?.url) && /^https:\/\//.test(v.license.url), "licence is missing");
  need((ACCEPTED_LICENSES as readonly string[]).includes(v.license.spdx), `licence ${v.license.spdx} is not on the accepted list (${ACCEPTED_LICENSES.join(", ")})`);
  need(s(v.source?.repo) && s(v.source?.revision, 80) && s(v.source?.quantizedBy), "source repository, revision or quantizer is missing");
  const a = Array.isArray(v.artifacts) && v.artifacts.length === 1 ? v.artifacts[0] : null;
  need(a && s(a.path, 120) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.gguf$/.test(a.path) && n(a.bytes, 1024, MAX_MODEL_BYTES) && /^[0-9a-f]{64}$/.test(a.sha256), "exactly one .gguf file with size and SHA-256 is required");
  return { modelId: v.modelId, modelVersion: v.modelVersion, displayName: v.displayName, runtime: { name: v.runtime.name, format: "gguf", minBuild: v.runtime.minBuild }, quantization: v.quantization, contextTokens: v.contextTokens, minRamBytes: v.minRamBytes,
    license: { spdx: v.license.spdx, url: v.license.url }, source: { repo: v.source.repo, revision: v.source.revision, quantizedBy: v.source.quantizedBy }, artifact: { path: a.path, bytes: a.bytes, sha256: a.sha256 } };
}
export const modelKey = (m: Pick<ModelManifest, "modelId" | "modelVersion">) => `${m.modelId}/${m.modelVersion}`;
/** GGUF files start with the letters GGUF and a little-endian version number. */
export const isGguf = (head: Uint8Array): boolean => head.length >= 8 && head[0] === 0x47 && head[1] === 0x47 && head[2] === 0x55 && head[3] === 0x46 && (head[4] === 2 || head[4] === 3) && head[5] === 0;
/** Reasons not to import; `warnings` do not block. `ramBytes` is null when the phone's memory is not known. */
export function checkFit(m: ModelManifest, o: { freeBytes: number; fileBytes: number; runtime: string | null; ramBytes: number | null }): { problems: string[]; warnings: string[] } {
  const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`, problems: string[] = [], warnings: string[] = [];
  if (o.fileBytes !== m.artifact.bytes) problems.push("The model file size does not match the manifest.");
  if (o.freeBytes < m.artifact.bytes + SPACE_MARGIN_BYTES) problems.push(`Not enough free space: ${gb(m.artifact.bytes + SPACE_MARGIN_BYTES)} needed (including ${gb(SPACE_MARGIN_BYTES)} kept free), ${gb(o.freeBytes)} available.`);
  if (o.ramBytes !== null && o.ramBytes < m.minRamBytes) problems.push(`This model needs about ${gb(m.minRamBytes)} of memory; this phone has ${gb(o.ramBytes)}.`);
  if (o.runtime === null) warnings.push("This build has no on-device engine, so the model can be stored but not used yet.");
  else if (o.runtime !== m.runtime.name) problems.push(`This model needs ${m.runtime.name}; this build has ${o.runtime}.`);
  return { problems, warnings };
}
