from hashlib import sha256
import unittest
from unittest.mock import patch

import deals_west as west


class WesternPlans(unittest.TestCase):
    def setUp(self):
        release = next(r for r in west.RELEASES if r.key == "wa-quincy")
        paragraph = "Quincy expansion will add over 85 MW of critical power."
        digest = sha256(("Quincy\n"+paragraph).encode()).hexdigest()
        self.release = release._replace(digest=digest, paragraphs=["Quincy expansion"])
        self.raw = f"<h1>Quincy</h1><time>{release.stamp}</time><p>{paragraph}</p>".encode()

    def test_bounds_and_scope(self):
        row, = west.extract(self.release, self.raw)
        self.assertEqual((row["value"], row["unit"], row["place"]), (85, "MW", "53025"))
        self.assertIn("over 85 MW", row["text"])
        self.assertEqual((row["stage"], row["kind"]), ("projected", "plan"))
        self.assertNotIn("outcome", row)

    def test_changed_context_date_or_duplicate_passage_rejected(self):
        for raw in (self.raw.replace(b"85", b"75"), self.raw.replace(b"will", b"will no longer"),
                    self.raw.replace(b"2023", b"2024"), self.raw+self.raw):
            with self.assertRaises(ValueError):
                west.extract(self.release, raw)

    def test_revised_pdf_cannot_block_others(self):
        pdf = next(r for r in west.RELEASES if r.url.endswith(".pdf"))
        with patch.object(west, "RELEASES", [pdf, self.release]):
            rows = west.collect(lambda url: self.raw if url == self.release.url else b"%PDF-revised")
        self.assertEqual(rows, west.extract(self.release, self.raw))

    def test_fixed_sources_and_distinct_targets(self):
        with patch("deals_west.requests.get") as fetch:
            with self.assertRaises(ValueError):
                west.download("https://example.com/")
            fetch.assert_not_called()
        keys = [(r.key, t.topic) for r in west.RELEASES for t in west.TARGETS[r.key]]
        self.assertEqual(len(set(keys)), len(keys))
        self.assertEqual({r.key for r in west.RELEASES}, set(west.TARGETS))

    def test_alaska_requested_term_and_equipment_have_separate_pages(self):
        release = next(r for r in west.RELEASES if r.key == "ak-duck")
        with west.pymupdf.open() as doc:
            for line in ("Cover", release.stamp, "1.4 MW of bitcoin mining computers"):
                doc.new_page().insert_text((72, 72), line)
            raw = doc.tobytes()
        sample = release._replace(digest=sha256(raw).hexdigest())
        row, = west.extract(sample, raw)
        self.assertEqual((row["kind"], row["value"], row["medium"]), ("plan", 1.4, "company"))
        self.assertTrue(row["url"].endswith("#page=3"))
        with self.assertRaises(ValueError):
            west.extract(sample._replace(date_page=1), raw)


if __name__ == "__main__":
    unittest.main()
