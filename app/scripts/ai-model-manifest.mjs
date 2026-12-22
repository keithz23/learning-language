// Writes the import manifest for a GGUF file you already downloaded, and refuses it if it does not match the hash its publisher lists.
// node scripts/ai-model-manifest.mjs --file m.gguf --sha256 <published> --id qwen3.5-2b --version 1 --name "Qwen 3.5 2B" --quant Q4_K_M --context 4096 --ram 4000000000 \
//   --spdx Apache-2.0 --license-url https://... --repo owner/name --revision <commit> --quantized-by unsloth --min-build 13595 --out dir
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { parseModelManifest } from "../src/lib/ai/models.ts";

const names = ["file", "sha256", "id", "version", "name", "quant", "context", "ram", "spdx", "license-url", "repo", "revision", "quantized-by", "min-build", "out"];
const { values: a } = parseArgs({ options: Object.fromEntries(names.map((n) => [n, { type: "string" }])) });
const missing = names.filter((n) => !a[n]);
if (missing.length) throw new Error(`Missing: ${missing.join(", ")}`);
const h = createHash("sha256");
for await (const c of createReadStream(a.file)) h.update(c);
const sha = h.digest("hex");
if (sha !== a.sha256) throw new Error(`The file's SHA-256 is ${sha}, not the published ${a.sha256}.`);
const text = JSON.stringify({ packKind: "ai-model", formatVersion: 1, modelId: a.id, modelVersion: a.version, displayName: a.name, runtime: { name: "llama.cpp", format: "gguf", minBuild: Number(a["min-build"]) }, quantization: a.quant, contextTokens: Number(a.context), minRamBytes: Number(a.ram),
  license: { spdx: a.spdx, url: a["license-url"] }, source: { repo: a.repo, revision: a.revision, quantizedBy: a["quantized-by"] }, artifacts: [{ path: basename(a.file), bytes: statSync(a.file).size, sha256: sha }] }, null, 2);
parseModelManifest(text); // the app's own rules
mkdirSync(a.out, { recursive: true });
writeFileSync(join(a.out, `${a.id}.manifest.json`), text);
console.log(join(a.out, `${a.id}.manifest.json`));
