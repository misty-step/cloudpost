"""Federal Register search and detail checks without a network dependency."""
from datetime import date
import unittest
from unittest.mock import patch

if __package__:
    from . import deals_notices as notices
else:
    import deals_notices as notices


DAY = date(2026, 1, 1)
DOCUMENT = {
    "title": "Accelerating Federal Permitting of Data Center Infrastructure",
    "publication_date": "2025-07-28",
    "document_number": "2025-14212",
    "type": "Presidential Document",
    "html_url": "https://www.federalregister.gov/documents/2025/07/28/2025-14212/accelerating-federal-permitting-of-data-center-infrastructure",
}
DETAIL = dict(DOCUMENT, citation="90 FR 35385")
SEARCH = {"results": [DOCUMENT]}


class RegisterTests(unittest.TestCase):
    def test_requires_agreeing_details_and_deduplicates_search(self):
        with patch.object(notices, "fetch", side_effect=[SEARCH, SEARCH, DETAIL]) as fetch:
            row, = notices.collect(DAY)
            fetch.assert_called_with("2025-14212")
        self.assertEqual((row["place"], row["kind"], row["topic"]), ("US", "policy", "buildings"))
        self.assertIn("90 FR 35385", row["locator"])
        self.assertEqual(row["url"], DOCUMENT["html_url"])
        self.assertIsNone(row["value"])
        self.assertNotIn("site", row)
        self.assertNotIn("deal", row)

    def test_absent_or_inconsistent_document(self):
        for key in (*notices.FIELDS, "citation"):
            with patch.object(notices, "fetch", side_effect=[SEARCH, SEARCH, {**DETAIL, key: "revised"}]):
                self.assertEqual(notices.collect(DAY), [])
        with patch.object(notices, "fetch", side_effect=notices.requests.Timeout):
            self.assertEqual(notices.collect(DAY), [])

    def test_excludes_incidental_mentions_and_untrusted_links(self):
        for changes in [
            {"title": "National Flight Data Center Web Portal"},
            {"title": "Large Load Applications"},
            {"publication_date": "2025-02-30"},
            {"publication_date": "2025-07-27"},
            {"document_number": "../other"},
            {"html_url": DOCUMENT["html_url"] + "?next=elsewhere"},
            {"html_url": DOCUMENT["html_url"].replace(".gov", ".gov.example")},
        ]:
            self.assertFalse(notices.candidate({**DOCUMENT, **changes}, DAY))
        self.assertFalse(notices.candidate(DOCUMENT, date(2025, 7, 27)))
        self.assertFalse(notices.candidate(DOCUMENT, date(2028, 1, 1)))
        with self.assertRaises(ValueError):
            notices.fetch("../documents")

    def test_notice_is_context_only(self):
        row = dict(DOCUMENT, type="Notice", title="Water Demand at Data Centers")
        self.assertTrue(notices.candidate(row, DAY))
        evidence = notices.record(row, dict(row, citation="90 FR 100"))
        self.assertEqual((evidence["topic"], evidence["kind"]), ("water", "context"))


if __name__ == "__main__":
    unittest.main()
