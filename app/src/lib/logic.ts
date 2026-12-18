// Pure helpers (no React Native imports) so they can be unit-tested with node.

export type Manifest = {
  packId: string;
  packVersion: string;
  profile: string;
  fixture: boolean;
  schemaVersion: number;
  file: { path: string; bytes: number; sha256: string };
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const isSafeName = (s: unknown): s is string =>
  typeof s === "string" && SAFE_NAME.test(s) && !s.includes("..");

export class PackImportError extends Error {}

/** Validate a manifest.json produced by `etl.pack` for a device-profile pack. Throws PackImportError. */
export function parseManifest(text: string): Manifest {
  let m: any;
  try {
    m = JSON.parse(text);
  } catch {
    throw new PackImportError("manifest.json is not valid JSON");
  }
  if (!m || typeof m !== "object")
    throw new PackImportError("manifest.json is not an object");
  if (m.formatVersion !== 1)
    throw new PackImportError("unsupported manifest formatVersion");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion))
    throw new PackImportError("unsafe packId/packVersion");
  if (m.profile !== "device")
    throw new PackImportError("only device-profile packs can be imported");
  if (m.fixture !== false)
    throw new PackImportError("fixture packs cannot be imported");
  if (typeof m.schemaVersion !== "number")
    throw new PackImportError("missing schemaVersion");
  const arts = m.artifacts;
  if (!Array.isArray(arts) || arts.length !== 1)
    throw new PackImportError("manifest must list exactly one artifact");
  const a = arts[0];
  if (a?.path !== "content.sqlite")
    throw new PackImportError("artifact must be content.sqlite");
  if (!Number.isSafeInteger(a.bytes) || a.bytes <= 0)
    throw new PackImportError("bad artifact size");
  if (typeof a.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(a.sha256))
    throw new PackImportError("bad artifact sha256");
  return {
    packId: m.packId,
    packVersion: m.packVersion,
    profile: m.profile,
    fixture: false,
    schemaVersion: m.schemaVersion,
    file: { path: a.path, bytes: a.bytes, sha256: a.sha256 },
  };
}

export type ParsedQuery = {
  raw: string;
  key: string;
  pinyinCandidates: string[];
};

/** NFC (never NFKC), trim, collapse spaces; the English key is the lower-cased form (pack uses casefold). */
export function parseQuery(input: string): ParsedQuery {
  const raw = input
    .normalize("NFC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const key = raw.toLowerCase();
  const pinyin = /^[A-Za-z:]+[1-5](\s*[A-Za-z:]+[1-5]?)*$/.test(raw);
  const cands: string[] = [];
  if (pinyin) {
    const spaced = raw
      .replace(/([1-5])(?=[A-Za-z])/g, "$1 ") // ping2guo3 -> ping2 guo3
      .replace(/\s+/g, " ");
    for (const v of [
      spaced,
      spaced.toLowerCase(),
      spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase(),
    ]) {
      if (!cands.includes(v)) cands.push(v);
    }
  }
  return { raw, key, pinyinCandidates: cands };
}

export const uuid4 = (rand: () => number = Math.random): string =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(rand() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

export const MAX_REDIRECT_HOPS = 10;
