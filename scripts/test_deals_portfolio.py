from hashlib import sha256
import unittest
from unittest.mock import patch

import deals_portfolio as p


PDF = "https://www.gstatic.com/marketing-cms/15/1d/e91c94d64c99beda981e36c5e7e7/2024-impact-study-tennessee.pdf"
SUMMARY = ("Annual jobs supported (2021-2023) ~1,000 in 2022 and 2023 ~$800K "
           "Percentage of electricity matched with carbon-free energy2,3 supply at every hour of every day "
           "at Google’s data center in Tennessee 70% (2023) | 80% (2022)")
JOBS = "~1,000 Includes ~200 direct jobs, ~400 indirect, and ~405 induced"
GIVING = "Given to communities in 2022 and 2023 ~$800K5 Surrounding Google’s data center in Tennessee"


def page(url, day, content, field="published_time"):
    return (f'<link rel="canonical" href="{url}"><meta property="article:{field}" content="{day}">'
            + content).encode()


def meta(amount="$1.5 billion+ investment"):
    return page(p.DIRECTORY, "2025-10-01",
                '<article><div class="card__title">Gallatin</div>'
                '<div class="card__eyebrow-text">Tennessee</div>'
                f'<div class="card__excerpt">{amount}<br>2020 break ground<br>100 builders<br>50 staff'
                '</div></article>', "modified_time")


class PortfolioTests(unittest.TestCase):
    def test_meta_unambiguous_county_only(self):
        catalog = {"TN": [("Meta Gallatin", "47165"), ("Meta Gallatin 2", "47165")]}
        row, = p.campus_investments(meta(), catalog)
        self.assertEqual((row["place"], row["value"], row["date"]), ("47165", 1_500_000_000, "2025-10-01"))
        self.assertTrue(row["title"].startswith("At least"))
        self.assertEqual(row["stage"], "projected")
        self.assertNotIn("outcome", row)
        revised, = p.campus_investments(meta("$900 million investment"), catalog)
        self.assertEqual(row["deal"], revised["deal"])
        self.assertNotEqual(row["id"], revised["id"])
        catalog["TN"].append(("Meta Gallatin East", "47037"))
        self.assertEqual(p.campus_investments(meta(), catalog)[0]["place"], "TN")
        self.assertEqual(p.campus_investments(meta("$75 million in grants"), catalog), [])

    def test_amazon_revision_is_one_timeline_and_changed_copy_is_rejected(self):
        path = "company-news/amazon-data-center-louisiana-new-jobs"
        _, *fields = p.ANNOUNCEMENTS[path]
        blocks = ["Three campuses", "$18 billion", "Up to 750 jobs", "Prior plan $12 billion"]
        digest = sha256("\n".join(blocks).encode()).hexdigest()
        raw = page(p.AMAZON+path, "2026-02-23", "".join(f'<div class="text">{b}</div>' for b in blocks))
        with patch.dict(p.ANNOUNCEMENTS, {path: (digest, *fields)}):
            first, latest, jobs = p.amazon(path, raw)
            self.assertEqual(first["deal"], latest["deal"])
            self.assertNotEqual(latest["deal"], jobs["deal"])
            self.assertLess(first["date"], latest["date"])
            self.assertEqual([first["value"], latest["value"]], [12_000_000_000, 18_000_000_000])
            self.assertIn("Up to", jobs["title"])
            with self.assertRaises(ValueError):
                list(p.amazon(path, raw.replace(b"750", b"850")))

    def test_discovery_verifies_host_filename_and_card(self):
        def card(url, state):
            return (f'<a data-cy="card" href="{url} "><p data-cy="card-title">'
                    f'{state} Impact Study: 2024</p></a>').encode()
        self.assertEqual(p.study_index(card(PDF, "Tennessee")), {"Tennessee": PDF})
        self.assertEqual(p.study_index(card(PDF, "Georgia")), {})
        bad = PDF.replace("www.gstatic.com", "www.gstatic.com.example.org")
        self.assertEqual(p.study_index(card(bad, "Tennessee")), {})
        with patch("deals_portfolio.requests.get") as fetch:
            with self.assertRaises(ValueError):
                p.download(bad)
            fetch.assert_not_called()
        with self.assertRaises(ValueError):
            list(p.study("Georgia", PDF, b"%PDF-"))

    def test_state_estimates_distinct_from_global_pledge_and_outcomes(self):
        rows = list(p.indicators("Tennessee", PDF, SUMMARY, JOBS, GIVING))
        self.assertEqual([r["value"] for r in rows], [1000, 200, 800000, 70, 80])
        self.assertEqual(len({r["id"] for r in rows}), 5)
        self.assertTrue(all("outcome" not in r and r["place"]=="TN" for r in rows))
        self.assertTrue(all("deal" not in r and "stage" not in r and r["kind"]=="reported" for r in rows))
        self.assertEqual([r["date"] for r in rows[3:]], ["2023", "2022"])
        self.assertEqual([r["url"] for r in rows], [PDF+"#page=3"]*2+[PDF+"#page=5"]+[PDF+"#page=2"]*2)

    def test_global_goal_is_context_only(self):
        with patch("deals_portfolio.sha256") as digest:
            digest.return_value.hexdigest.return_value = "1b40b2f72e4814a33a4844789351393e1a43bc2a2144489c57ed7fb1a723eb22"
            goal = p.verify_goal(page(p.GOAL, "2020-09-14", "<p>Global goal</p>"))
        self.assertEqual((goal["kind"], goal["place"], goal["due"]), ("context", "US", "2030"))
        self.assertNotIn("stage", goal)
        self.assertNotIn("deal", goal)

    def test_no_fallback_for_mismatched_estimates_or_invalid_percent(self):
        summary = SUMMARY.replace("70%", "170%").replace("800K", "80K")
        self.assertEqual(list(p.indicators("Tennessee", PDF, summary, JOBS.replace("405", "450"),
                                           GIVING)), [])


if __name__ == "__main__":
    unittest.main()
