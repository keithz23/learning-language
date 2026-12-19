// Copies the compact device pack (manifest.json + content.sqlite) into the Android assets folder, verifying its SHA-256
// against the manifest first. Source: PACK_DIR env var, default ../processed/phase0-real-device/20261219 (immutable Phase 0.1 output).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function stagePack(androidAppDir, packDir) {
  const dir = packDir || process.env.PACK_DIR || path.resolve(__dirname, "../../processed/phase0-real-device/20261219");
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

// Learning packs bundled in the APK: only REAL (fixture=false) and REDISTRIBUTABLE packs, hash-verified. The source folder
// (default ../processed/learning-bundled, or LEARNING_PACK_DIR) holds <packId>/<packVersion>/{manifest.json,learning.sqlite}.
// A missing or empty folder is the normal case until human-approved content exists: nothing is staged.
function stageLearningPacks(androidAppDir, srcRoot) {
  const root = srcRoot || process.env.LEARNING_PACK_DIR || path.resolve(__dirname, "../../processed/learning-bundled");
  const out = path.join(androidAppDir, "src/main/assets/learning-packs");
  fs.rmSync(out, { recursive: true, force: true });
  const staged = [];
  if (!fs.existsSync(root)) return staged;
  for (const id of fs.readdirSync(root)) {
    const idDir = path.join(root, id);
    if (!fs.statSync(idDir).isDirectory()) continue;
    for (const ver of fs.readdirSync(idDir)) {
      const dir = path.join(idDir, ver);
      const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
      if (m.fixture !== false) throw new Error(`refusing to bundle ${id}/${ver}: fixture pack`);
      if (m.redistributable !== true) throw new Error(`refusing to bundle ${id}/${ver}: not redistributable`);
      if (m.packId !== id || m.packVersion !== ver) throw new Error(`${id}/${ver}: manifest does not match its folder`);
      const info = m.artifacts[0], db = path.join(dir, "learning.sqlite");
      if (fs.statSync(db).size !== info.bytes) throw new Error(`${id}/${ver}: size does not match the manifest`);
      if (crypto.createHash("sha256").update(fs.readFileSync(db)).digest("hex") !== info.sha256) throw new Error(`${id}/${ver}: SHA-256 does not match the manifest`);
      // Only the newest version of each pack is shipped.
      const dest = path.join(out, id);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.mkdirSync(dest, { recursive: true });
      fs.copyFileSync(path.join(dir, "manifest.json"), path.join(dest, "manifest.json"));
      fs.copyFileSync(db, path.join(dest, "learning.sqlite"));
      staged.push(`${id}/${ver}`);
    }
  }
  return staged;
}
module.exports = { stagePack, stageLearningPacks };
if (require.main === module) {
  console.log(stagePack(path.resolve(__dirname, "../android/app")));
  console.log("bundled learning packs:", stageLearningPacks(path.resolve(__dirname, "../android/app")));
}
