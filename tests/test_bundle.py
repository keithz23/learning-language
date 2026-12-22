import hashlib
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from etl.bundle import build_bundle


class BundleTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = Path(t.name)

    def pack(self, kind, pack_id="p", fixture=False, redist=True, folder=None):
        d = self.dir / (folder or f"{kind}-{pack_id}")
        d.mkdir()
        data = f"{kind} {pack_id}".encode()
        (d / f"{kind}.sqlite").write_bytes(data)
        (d / "README.md").write_text("x")
        (d / "manifest.json").write_text(json.dumps({"packKind": kind, "packId": pack_id, "packVersion": "1", "fixture": fixture, "redistributable": redist,
                                                     "artifacts": [{"path": f"{kind}.sqlite", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}]}))
        return d

    def test_order_content_and_same_bytes(self):
        a = [self.pack("audio"), self.pack("curriculum"), self.pack("reading"), self.pack("grammar")]
        one = build_bundle(a, self.dir / "o/1.zip", preview=False)
        two = build_bundle(a[::-1], self.dir / "o/2.zip", preview=False)
        self.assertEqual(one["sha256"], two["sha256"])
        names = zipfile.ZipFile(self.dir / "o/1.zip").namelist()
        self.assertEqual(names[::2], ["1-reading-p/manifest.json", "2-grammar-p/manifest.json", "3-curriculum-p/manifest.json", "4-audio-p/manifest.json"])
        self.assertEqual(len(names), 8)

    def test_drafts_need_the_preview_flag(self):
        for i, kw in enumerate(({"fixture": True}, {"redist": False})):
            d = self.pack("grammar", f"d{i}", **kw)
            with self.assertRaisesRegex(ValueError, "--preview"):
                build_bundle([d], self.dir / "x.zip", preview=False)
            self.assertTrue(build_bundle([d], self.dir / f"y{i}.zip", preview=True)["preview"])
        self.assertFalse((self.dir / "x.zip").exists())

    def test_damaged_unknown_and_duplicate_packs_are_refused(self):
        d = self.pack("reading")
        with self.assertRaisesRegex(ValueError, "twice"):
            build_bundle([d, self.pack("reading", folder="again")], self.dir / "x.zip", preview=False)
        (d / "reading.sqlite").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "does not match"):
            build_bundle([d], self.dir / "x.zip", preview=False)
        with self.assertRaisesRegex(ValueError, "only reading"):
            build_bundle([self.pack("dictionary")], self.dir / "x.zip", preview=False)
        self.assertEqual(list(self.dir.glob("x.zip*")), [])


if __name__ == "__main__":
    unittest.main()
