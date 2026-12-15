"""Small table fixtures for the official award adapters."""
import unittest
from unittest.mock import patch

from deals_awards import fetch, ia_rows, il_rows, usd


CLOSED = ("$1,126,218,400 $1,126,218,400 $0 $20,256,000 66 0 18 84 66 0 18 84 "
          "24.32 66 0 18 84 4/18/2021 $3,401,717,207 4/30/2023").split()
MOU = dict(name="Digital Realty Trust, LP", year="2020", city="Franklin Park",
           pledged=404482346, jobs=20, estimate=25280147, page=8)


def closed(cells):
    return list(ia_rows("14-HQJTC-028", "2014-04-18", 14, "successful", cells))


class AwardTests(unittest.TestCase):
    def test_final_jobs_match_only_the_same_award(self):
        rows = closed(CLOSED)
        projected, contracted, final = rows[:3]
        self.assertEqual(final["deal"], contracted["deal"])
        self.assertEqual(final["value"], 84)
        self.assertEqual(rows[3]["date"], "2025-06-30")
        self.assertIn("June 2024", contracted["limit"])
        self.assertIn("report cutoff", final["limit"])
        self.assertIn("18 in the other category", final["text"])
        self.assertEqual(final["outcome"], "met")
        self.assertEqual(final["place"], "19049")
        self.assertEqual(final["places"], ["west-des-moines"])
        self.assertEqual(projected["date"], "2014-04-18")
        self.assertTrue(all(row["pilot"] == 1 for row in rows))
        self.assertEqual([r for r in rows if "outcome" in r], [final])

    def test_malformed_or_contradictory_columns_fail_closed(self):
        for invalid in (CLOSED[:-1], CLOSED[:16]+["83"]+CLOSED[17:],
                        CLOSED[:13]+["65", "0", "18", "83"]+CLOSED[17:]):
            with self.assertRaises(ValueError):
                closed(invalid)
        for s in ("$12,34", "1.0", "-1", "$"):
            with self.assertRaises(ValueError):
                usd(s)

    def test_maintenance_is_provisional(self):
        cells = ("$700,000,000 $699,500,000 $0 $26,000,000 31 0 0 31 41 0 0 41 "
                 "23.12 41 0 0 41 3/31/2023 $4,372,163,473 41 0 0 41 3/31/2025").split()
        rows = list(ia_rows("13-HQJTC-040", "2013-04-23", 25, "maintenance", cells))
        self.assertEqual(rows[2]["stage"], "progress")
        self.assertFalse(any("outcome" in row for row in rows))

    def test_pending_has_no_substitute_observation(self):
        cells = ("$1,375,000,000 $1,330,000,000 $0 $19,650,000 50 0 0 50 "
                 "50 0 0 50 29.12 8/31/2027 8/31/2029").split()
        rows = list(ia_rows("18-HQJTC-008", "2017-08-24", 30, "performance", cells))
        self.assertEqual([r["stage"] for r in rows if "stage" in r], ["projected", "contracted"])
        self.assertEqual(rows[1]["due"], "2027-08-31")

    def test_reported_spend_alone_cannot_decide_an_outcome(self):
        for spend in (0, MOU["pledged"], MOU["pledged"]*2):
            rows = list(il_rows([MOU], [dict(MOU, spent=spend, page=16)]))
            self.assertTrue(all(r["pilot"] == 6 and "outcome" not in r for r in rows))
            self.assertEqual(rows[0]["deal"], rows[-1]["deal"])
            self.assertEqual(rows[-1]["stage"], "progress")
            self.assertEqual(rows[-1]["value"], spend)
            self.assertIn("#page=16", rows[-1]["url"])

    def test_revisions_and_ambiguous_projects_are_not_joined(self):
        older = dict(MOU, spent=10, pledged=20, page=16)
        rows = list(il_rows([MOU], [older]))
        self.assertNotIn("deal", rows[-1])
        for previous in ([older, older], [dict(older, city="Volo")], []):
            with self.assertRaises(ValueError):
                list(il_rows([MOU], previous))

    @patch("deals_awards.requests.get")
    def test_response_guards(self, get):
        response = get.return_value.__enter__.return_value
        for code, payload in ((302, b"%PDF-"), (200, b"<html>")):
            response.status_code = code
            response.iter_content.return_value = [payload]
            with self.assertRaises(ValueError):
                fetch("ia25")
            self.assertFalse(get.call_args.kwargs["allow_redirects"])
