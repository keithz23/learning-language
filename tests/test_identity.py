import unittest
import uuid

from etl.identity import NAMESPACE, en_identity_key, stable_id, zh_identity_key


class IdentityTests(unittest.TestCase):
    def test_namespace(self):
        self.assertEqual(NAMESPACE, uuid.uuid5(uuid.NAMESPACE_URL, "urn:offline-language-hub:v1"))

    def test_en_key(self):
        self.assertEqual(en_identity_key("Analyze ", "verb"), "en|Analyze|verb")

    def test_zh_key(self):
        self.assertEqual(zh_identity_key(" 行\u00a0", "行", " xing2 "), "zh|行|行|xing2")

    def test_zh_key_preserves_pinyin_case(self):
        self.assertEqual(zh_identity_key("三", "三", "San1"), "zh|三|三|San1")
        self.assertNotEqual(zh_identity_key("三", "三", "San1"), zh_identity_key("三", "三", "san1"))
        self.assertNotEqual(stable_id(zh_identity_key("三", "三", "San1")), stable_id(zh_identity_key("三", "三", "san1")))

    def test_zh_key_includes_simplified(self):
        a = zh_identity_key("執著", "执着", "zhi2 zhuo2")
        b = zh_identity_key("執著", "执著", "zhi2 zhuo2")
        self.assertEqual(a, "zh|執著|执着|zhi2 zhuo2")
        self.assertNotEqual(a, b)
        self.assertNotEqual(stable_id(a), stable_id(b))

    def test_stable_across_calls(self):
        k = en_identity_key("run", "verb")
        self.assertEqual(stable_id(k), stable_id(k))
        self.assertEqual(stable_id("a", "b"), str(uuid.uuid5(NAMESPACE, "a|b")))

    def test_different_pos_different_id(self):
        self.assertNotEqual(
            stable_id(en_identity_key("run", "verb")),
            stable_id(en_identity_key("run", "noun")),
        )

    def test_homograph_pinyin_different_id(self):
        self.assertNotEqual(
            stable_id(zh_identity_key("行", "行", "hang2")),
            stable_id(zh_identity_key("行", "行", "xing2")),
        )

    def test_en_key_preserves_case(self):
        self.assertNotEqual(en_identity_key("March", "noun"), en_identity_key("march", "noun"))
        self.assertNotEqual(stable_id(en_identity_key("March", "noun")), stable_id(en_identity_key("march", "noun")))
        self.assertEqual(en_identity_key("March", "noun"), "en|March|noun")


if __name__ == "__main__":
    unittest.main()
