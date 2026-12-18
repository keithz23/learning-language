// Copies the compact device pack (manifest.json + content.sqlite) into the Android assets folder, verifying its SHA-256
// against the manifest first. Source: PACK_DIR env var, default ../processed/phase0-real-device/20261218 (immutable Phase 0.1 output).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function stagePack(androidAppDir, packDir) {
  const dir = packDir || process.env.PACK_DIR || path.resolve(__dirname, "../../processed/phase0-real-device/20261218");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const db = path.join(dir, "content.sqlite");
  const info = manifest.artifacts ? manifest.artifacts[0] : manifest.file;
  if (fs.statSync(db).size !== info.bytes) throw new Error("pack size does not match its manifest");
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(db, "r");
  const buf = Buffer.allocUnsafe(8 << 20);
  for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  if (h.digest("hex") !== info.sha256) throw new Error("pack SHA-256 does not match its manifest");
  const out = path.join(androidAppDir, "src/main/assets/pack");
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(path.join(dir, "manifest.json"), path.join(out, "manifest.json"));
  fs.copyFileSync(db, path.join(out, "content.sqlite"));
  return { out, bytes: info.bytes, packId: manifest.packId, packVersion: manifest.packVersion };
}
module.exports = { stagePack };
if (require.main === module) console.log(stagePack(path.resolve(__dirname, "../android/app")));
