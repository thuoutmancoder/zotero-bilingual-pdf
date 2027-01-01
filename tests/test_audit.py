"""Offline tests for the comparison rules, independent of the PDF renderer."""
from types import SimpleNamespace
import unittest

from audit_exports import link_targets, source_differences


class TargetTests(unittest.TestCase):
    local = {"goto", "named"}

    def links(self, rows, side=None):
        options = {"middle": 100} if side is None else {"side": side}
        return link_targets(rows, self.local, **options)

    def test_local_and_named_destinations_follow_page_pairs(self):
        left = [{"kind": "named", "page": 6, "nameddest": "ref9"}]
        right = [{"kind": "goto", "page": 7}]
        spread = [{**left[0], "page": 3, "from": [10, 10, 20, 15]},
                  {**right[0], "page": 3, "from": [110, 10, 120, 15]}]
        expected = self.links(left, 0) + self.links(right, 1)
        self.assertEqual(expected, self.links(spread))
        self.assertNotEqual(expected, self.links([{**spread[0], "nameddest": "ref8"}, spread[1]]))
        self.assertNotEqual(expected, self.links([spread[0], {**spread[1], "page": 2}]))

    def test_panel_and_multiplicity_matter_even_when_totals_match(self):
        a = {"kind": "uri", "uri": "https://example.org/a", "from": [20, 30, 40, 40]}
        b = {**a, "uri": "https://example.org/b"}
        r = {"from": [120, 30, 140, 40]}
        expected = self.links([a, a], 0) + self.links([b], 1)
        self.assertEqual(expected, self.links([a, a, {**b, **r}]))
        self.assertNotEqual(expected, self.links([a, b, {**a, **r}]))
        self.assertNotEqual(expected, self.links([a, {**b, **r}, {**b, **r}]))

    def test_remote_page_numbers_are_not_halved(self):
        link = {"kind": "remote", "file": "supplement.pdf", "page": 5, "from": [1, 2, 3, 4]}
        self.assertEqual(self.links([link], 0), self.links([link]))
        self.assertNotEqual(self.links([link], 0), self.links([{**link, "page": 2}]))

    def test_zero_and_missing_destinations_are_distinct(self):
        link = {"kind": "named", "nameddest": "start", "from": [4, 1, 8, 7]}
        self.assertNotEqual(self.links([{**link, "page": 0}], 0), self.links([link]))
        self.assertEqual(self.links([link], 0), self.links([link]))


class OriginalTests(unittest.TestCase):
    @staticmethod
    def page(text="x", face="Regular", xref=17, px=b"\0\0\0", width=1):
        return SimpleNamespace(
            rect=(0, 0, width, 1), get_text=lambda: text,
            get_fonts=lambda: [(xref, "ttf", "Type0", face, "F1")],
            get_pixmap=lambda **kw: SimpleNamespace(
                width=width, height=1, samples_mv=memoryview(px)),
        )

    def test_identical_exports_can_share_a_corrupted_original(self):
        source, altered = self.page(), self.page(text="y", face="Bold", px=b"\0\1\0")
        self.assertEqual(list(source_differences(altered, altered)), [])
        self.assertEqual(list(source_differences(source, altered)),
                         ["source text", "source fonts", "source rendering"])

    def test_reference_numbers_are_not_font_identity(self):
        self.assertEqual(list(source_differences(self.page(), self.page(xref=53))), [])
        self.assertIn("source dimensions", source_differences(self.page(), self.page(width=2)))


if __name__ == "__main__":
    unittest.main()
