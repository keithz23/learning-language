import unittest

from etl.normalize import clean, lookup_key, map_pos, nfc, pinyin_marked


class NfcCleanTests(unittest.TestCase):
    def test_nfc_composes(self):
        self.assertEqual(nfc("e\u0301"), "\u00e9")

    def test_nfc_not_nfkc(self):
        self.assertEqual(nfc("\ufb01"), "\ufb01")

    def test_clean_trims_nbsp_and_spaces(self):
        self.assertEqual(clean("  word\u00a0"), "word")
        self.assertEqual(clean("\u00a0 a b "), "a b")

    def test_clean_applies_nfc(self):
        self.assertEqual(clean("e\u0301 "), "\u00e9")


class LookupKeyTests(unittest.TestCase):
    def test_en_casefold(self):
        self.assertEqual(lookup_key("Analyze", "en"), "analyze")

    def test_en_sharp_s(self):
        self.assertEqual(lookup_key("ß", "en"), "ss")

    def test_en_trims_nbsp(self):
        self.assertEqual(lookup_key("\u00a0Word ", "en"), "word")

    def test_apostrophe_preserved(self):
        self.assertEqual(lookup_key("don\u2019t", "en"), "don\u2019t")
        self.assertEqual(clean("don\u2019t"), "don\u2019t")

    def test_zh_clean_only(self):
        self.assertEqual(lookup_key(" 學習\u00a0", "zh"), "學習")
        self.assertEqual(lookup_key("ABC", "zh"), "ABC")


class MapPosTests(unittest.TestCase):
    def test_known(self):
        self.assertEqual(map_pos("modal auxiliary"), "modal-auxiliary")
        self.assertEqual(map_pos("noun"), "noun")
        self.assertEqual(map_pos("infinitive-to"), "infinitive-to")
        self.assertEqual(map_pos("be-verb"), "be-verb")

    def test_case_and_space_tolerant(self):
        self.assertEqual(map_pos(" Noun "), "noun")

    def test_unknown(self):
        self.assertEqual(map_pos("vern"), "unknown")
        self.assertEqual(map_pos(""), "unknown")


class PinyinTests(unittest.TestCase):
    def test_u_umlaut(self):
        self.assertEqual(pinyin_marked("lu:e4"), "lüè")
        self.assertEqual(pinyin_marked("nu:3"), "nǚ")
        self.assertEqual(pinyin_marked("U:1"), "Ǖ")

    def test_multi_syllable(self):
        self.assertEqual(pinyin_marked("yao1 yao1 ling2"), "yāo yāo líng")

    def test_passthrough_tokens(self):
        self.assertEqual(pinyin_marked("san1 D da3 yin4"), "sān D dǎ yìn")
        self.assertEqual(pinyin_marked("11 C"), "11 C")

    def test_neutral(self):
        self.assertEqual(pinyin_marked("ma5"), "ma")
        self.assertEqual(pinyin_marked("de"), "de")

    def test_placement_rules(self):
        self.assertEqual(pinyin_marked("hao3"), "hǎo")
        self.assertEqual(pinyin_marked("gou3"), "gǒu")
        self.assertEqual(pinyin_marked("liu2"), "liú")
        self.assertEqual(pinyin_marked("hui4"), "huì")
        self.assertEqual(pinyin_marked("xue2"), "xué")
        self.assertEqual(pinyin_marked("Qu1"), "Q\u016b")

    def test_uppercase_initial_tone4(self):
        self.assertEqual(pinyin_marked("Qu4"), "Qù")

    def test_syllabic_nasals(self):
        self.assertEqual(pinyin_marked("n2"), "ń")

    def test_output_is_nfc(self):
        out = pinyin_marked("lu:e4")
        self.assertEqual(out, nfc(out))


if __name__ == "__main__":
    unittest.main()
