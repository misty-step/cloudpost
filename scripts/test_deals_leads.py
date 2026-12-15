"""Offline checks for upstream research and isolation from verified findings."""
import csv
import unittest
from unittest.mock import patch

import requests
import deals_leads as leads
import deals_national as national

PAGE = leads.BASE+"/projects/campus"
REF = "https://example.org/agenda.pdf"
PROJECT = dict(page_url=PAGE, source_urls=REF, slug="campus", name="Campus",
               stage="proposed", state="Texas", county="Tarrant County", city="",
               announced_mw="450", first_public_date="2025-02-01")
EVENT = dict(page_url=PAGE, source_urls=REF, project_slug="campus", kind="vote",
             date="2025-07-01", precision="month", title="Council vote", detail="")


def parse(**tables):
    return leads.parse({t:tables.get(t, []) for t in leads.TABLES}, "2026-01-01")


class LeadTests(unittest.TestCase):
    def test_citations_and_scope_survive_project_join(self):
        tax = dict(page_url=PAGE, source_urls=REF, type="Abatement", beneficiary="Company",
                   approved_on="", term_years="5", estimated_value="100", schedule_summary="Estimate")
        bill = dict(page_url=leads.BASE+"/bills/hb31", source_urls=REF, jurisdiction="Texas",
                    number="HB 31", slug="hb31", status_date="2025", plain_title="Tax bill", stage="filed")
        docket = dict(page_url=leads.BASE+"/dockets/p1", source_urls=REF, docket_number="P1",
                      court_or_regulator="Commission", state="Texas", kind="utility", status="filed",
                      min_load_mw="50", last_activity="2025-11", title="Service terms")
        rows, skipped = parse(projects=[PROJECT], tax_agreements=[tax], bills=[bill],
                              dockets=[docket], events=[EVENT])
        self.assertFalse(skipped)
        self.assertEqual([r["place"] for r in rows], ["48439","48439","TX","TX","48439"])
        self.assertEqual([r["unit"] for r in rows], ["MW announced","USD estimated",None,"MW threshold",None])
        self.assertEqual(rows[-1]["date"], "2025-07")
        self.assertEqual(rows[1]["date"], "2026-01-01")
        self.assertIn("unknown", rows[1]["limit"])
        for r in rows:
            self.assertEqual((r["kind"],r["medium"],r["source"]), ("lead","research",leads.CREDIT))
            self.assertEqual(r["references"], [REF])
            self.assertFalse({"deal","stage","outcome","pilot","site"} & r.keys())

    def test_uncited_or_conflicting_projects_do_not_assign_other_rows(self):
        for projects in ([dict(PROJECT, source_urls="javascript:void(0)")],
                         [PROJECT, dict(PROJECT, county="Dallas County")]):
            rows, skipped = parse(projects=projects, events=[EVENT])
            self.assertEqual(skipped, {"projects":1,"events":1})
            self.assertFalse(any(r["dataset"]=="events" for r in rows))

    def test_scope_and_precision_guards(self):
        rows, skipped = parse(projects=[dict(PROJECT, announced_mw="", county="Unknown"),
                                        dict(PROJECT, first_public_date="2027"),
                                        dict(PROJECT, name="x"*2401)],
                              dockets=[dict(page_url=PAGE, state="", court_or_regulator="Board")])
        self.assertEqual(skipped, {"projects":2, "dockets":1})
        self.assertEqual((rows[0]["place"], rows[0]["value"], rows[0]["unit"]), ("TX",None,None))
        for link in ["ftp://example.org", "https://a@example.org", "https://example.org:0/", "https://x y"]:
            self.assertFalse(leads.public_link(link))

    @patch("deals_leads.requests.get")
    def test_pinned_no_redirect_requests(self, get):
        with self.assertRaises(ValueError):
            leads.get("/other.csv")
        get.assert_not_called()
        get.return_value.__enter__.return_value.status_code = 302
        with self.assertRaises(ValueError):
            leads.get("/projects.csv")
        self.assertFalse(get.call_args.kwargs["allow_redirects"])

    @patch("deals_leads.get")
    def test_unrecognized_date_or_license_stops_before_csv(self, get):
        for text in ('<a href="https://creativecommons.org/licenses/by/4.0/">License</a>',
                     "Data loaded 2025-01-01"):
            get.reset_mock()
            get.return_value = text
            with self.assertRaises(ValueError):
                leads.collect()
            get.assert_called_once_with("")

    @patch.dict(national.READERS, {"official":lambda: [{"id":"official-1"}]}, clear=True)
    @patch("deals_leads.collect")
    def test_network_and_schema_errors_preserve_official_data(self, collect):
        for error in (requests.Timeout(), TypeError(), csv.Error(), ValueError()):
            collect.side_effect = error
            data = national.collect()
            self.assertEqual(data["rows"], [{"id":"official-1","dataset":"official"}])
            self.assertEqual(data["leads"], [])
