import hashlib
import tempfile
import unittest
from pathlib import Path

from etl.hashing import sha256_file


class HashingTests(unittest.TestCase):
    def test_sha256_file_matches_hashlib_across_chunk_boundary(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "f.bin"
            data = b"x" * (1024 * 1024 + 17)
            p.write_bytes(data)
            self.assertEqual(sha256_file(p), hashlib.sha256(data).hexdigest())

    def test_empty_file(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "e"
            p.write_bytes(b"")
            self.assertEqual(sha256_file(p), hashlib.sha256(b"").hexdigest())


if __name__ == "__main__":
    unittest.main()
