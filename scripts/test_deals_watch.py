import json
import unittest
from unittest.mock import patch

import pymupdf

from deals_watch import INDEX, discover, get, verify


IA = "https://opportunityiowa.gov/media/123/download?inline"
IL = "https://dceo.illinois.gov/content/dam/soi/en/web/dceo/aboutdceo/reportsrequiredbystatute/sample.pdf"
MODEL = "/content/soi/dceo/en/aboutdceo/reportsrequiredbystatute/jcr:content/responsivegrid/new/list.model.json"


def pdf(text):
    with pymupdf.open() as doc:
        page = doc.new_page()
        page.insert_text((24, 40), text, fontsize=9)
        return doc.tobytes()


class ReportTests(unittest.TestCase):
    def test_listings_require_title_and_issuer(self):
        def link(path):
            return (f'<a href="{path}"><span>FY 2025</span> Iowa Economic Development Authority '
                    'Annual Report</a>').encode()

        self.assertEqual(discover("IA", lambda _: link("/media/123/download?inline")), {2025: IA})
        for bad in ("https://opportunityiowa.gov.example.org/media/1/download", "//example.org/data.pdf",
                    "https://opportunityiowa.gov@evil.org/media/123/download", "/media/123/download?url=evil"):
            with self.assertRaises(ValueError):
                discover("IA", lambda _: link(bad))
        with self.assertRaises(ValueError):
            discover("IA", lambda _: link(IA) + link("/media/456/download"))

    def test_dynamic_public_feed(self):
        documents = {
            INDEX["IL"]: f'<div data-api-url="{MODEL}"></div>'.encode(),
            "https://dceo.illinois.gov"+MODEL: json.dumps({"filterItems": [
                dict(title="Data Center Investment Report 2025 - Updated", url=IL, mimeType="pdf"),
                dict(title="Unrelated report 2025", url=IL, mimeType="pdf"),
            ]}).encode(),
        }
        self.assertEqual(discover("IL", documents.__getitem__), {2025: IL})
        with self.assertRaises(ValueError):
            discover("IL", lambda _: b'<div data-api-url="https://example.org/list.model.json"></div>')

    def test_period_and_topic_required(self):
        raw = pdf("IEDA FY2025 ANNUAL REPORT\nHigh Quality Jobs\n"
                  "COMPLIANCE CUMULATIVE DATA BY STATUS\nJune 30, 2025")
        row = verify("IA", 2025, IA, raw)
        self.assertEqual(row["kind"], "context")
        self.assertIsNone(row["value"])
        self.assertEqual(row["url"], IA + "#page=1")
        for year, payload in ((2024, raw), (2025, b"<html>"), (2025, pdf("IEDA FY2025 ANNUAL REPORT"))):
            with self.assertRaises(ValueError):
                verify("IA", year, IA, payload)

    def test_summary_never_determines_delivery(self):
        intro = ("Data Center Investment Program 2025 Annual Report\n"
                 "Illinois Department of Commerce & Economic Opportunity\nDecember 31, 2025\n"
                 "Program Metric Category As of 12/31/2025 ")
        row = verify("IL", 2025, IL, pdf(intro + "Applications Received 35 Applications Approved 34"))
        self.assertEqual(row["value"], 34)
        self.assertNotIn("outcome", row)
        self.assertNotIn("stage", row)
        changed = verify("IL", 2025, IL, pdf(intro + "Unfamiliar format 35 34"))
        self.assertIsNone(changed["value"])
        with self.assertRaises(ValueError):
            verify("IL", 2025, IL, pdf(intro + "Applications Received 1 Applications Approved 2"))

    @patch("deals_watch.requests.get")
    def test_no_redirects(self, call):
        call.return_value.__enter__.return_value.status_code = 301
        with self.assertRaises(ValueError):
            get(INDEX["IL"])
        self.assertFalse(call.call_args.kwargs["allow_redirects"])
