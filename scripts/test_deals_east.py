from hashlib import sha256
import unittest
from unittest.mock import patch

from deals_east import SOURCES, collect, download, proposals, verify


class EasternAnnouncementTests(unittest.TestCase):
    def test_only_reviewed_paragraphs_with_matching_dates(self):
        # Simulate a publisher moving a verified paragraph below new navigation.
        digest = sha256(b"Plan for 23 MWh").hexdigest()
        fixture = (*SOURCES["nj"][:4], (digest,))
        body = b"<time>Feb 19, 2026</time><p>Menu</p><p>Plan  for 23 MWh</p>"
        with patch.dict(SOURCES, nj=fixture):
            self.assertEqual(verify("nj", body), "nj")
            for changed in (body.replace(b"23", b"32"), body.replace(b"2026", b"2025"),
                            body + b"<p>Plan for 23 MWh</p>", b""):
                with self.assertRaises(ValueError):
                    verify("nj", changed)

            def load(url):
                if url == fixture[0]:
                    return body
                raise ValueError("unavailable")

            rows = collect(load)
            self.assertEqual([(r["place"], r["value"], r["unit"]) for r in rows],
                             [("NJ", 23, "MWh of storage")])

    def test_operator_location_required_for_monarch_state_forecast(self):
        self.assertTrue(all("Starwood" in r["project"] for r in proposals({"wv"})))
        rows = proposals({"wv", "monarch"})
        jobs = {r["unit"]: r["value"] for r in rows if "Nscale" in r["project"] and r["topic"] == "jobs"}
        self.assertEqual(jobs, {"permanent jobs": 645, "construction jobs": 4375})
        self.assertTrue(all(r["place"] == "54053" for r in rows))
        self.assertTrue(all(r["references"] == [SOURCES["monarch"][0]] for r in rows
                            if "Nscale" in r["project"] and r["medium"] == "government"))

    def test_unique_cited_proposals_never_record_delivery(self):
        rows = proposals(set(SOURCES))
        self.assertEqual(len(rows), 20)
        self.assertEqual(len({r["id"] for r in rows}), len(rows))
        for r in rows:
            self.assertTrue(r["id"].startswith("east-"))
            if r["place"] == "33013":
                self.assertEqual(r["kind"], "context")
                self.assertNotIn("stage", r)
                self.assertNotIn("deal", r)
            else:
                stage = "historical" if r["place"] in ("10003", "50011") else "projected"
                self.assertEqual((r["kind"], r["stage"]), ("plan", stage))
            self.assertNotIn("outcome", r)
            self.assertTrue(r["locator"] and r["limit"] and r["url"].startswith("https://"))
        decision = next(r for r in rows if r["place"] == "10003")
        self.assertIn("rejected", decision["title"])
        self.assertTrue(decision["references"][0].endswith("#page=3"))
        with self.assertRaises(ValueError):
            verify("de", b"<html>Unavailable</html>")

    def test_cromwell_requires_later_reporting_and_omits_disputed_capacity(self):
        self.assertEqual(proposals({"cromwell"}), [])
        rows = proposals({"ct", "cromwell"})
        self.assertEqual([r["value"] for r in rows], [40, 10_000_000])
        self.assertEqual(rows[1]["references"], [SOURCES["ct"][0]])

    @patch("deals_east.requests.get")
    def test_reject_lookalike_urls_and_redirects(self, fetch):
        with self.assertRaises(ValueError):
            download(SOURCES["nj"][0] + "?redirect=1")
        fetch.assert_not_called()
        fetch.return_value.__enter__.return_value.status_code = 302
        with self.assertRaises(ValueError):
            download(SOURCES["nj"][0])
        self.assertFalse(fetch.call_args.kwargs["allow_redirects"])
