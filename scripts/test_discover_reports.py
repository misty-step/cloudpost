import json
import unittest
from unittest.mock import patch

if __package__:
    from . import discover_reports as reports
else:
    import discover_reports as reports


def allocation_text(cap="3.7", avg="1.8", check="3.7"):
    return (f"The total maximum allocation for Tier III is {cap} million GPD, "
            f"with an average GPD of {avg} million. "
            f"The maximum permitted use at full build out ({check} million gallons per day)")


class ReportTests(unittest.TestCase):
    def test_missing_text_retries_and_conflicting_text_requires_review(self):
        with self.assertRaises(reports.Unavailable):
            reports.one("gallons", "could not load")
        with self.assertRaises(reports.ReviewNeeded):
            reports.one("gallons", "25 gallons or 35 gallons")

    def test_daily_limit_verified_against_full_buildout(self):
        text = allocation_text()
        self.assertEqual(reports.el_paso_values(text), (3.7, 1.8))
        for invalid in [text + text, text.replace("GPD", "GPY"), text.replace("Tier III", "Tier II"),
                        allocation_text(avg="9"), allocation_text(check="3.8"), allocation_text(avg="0")]:
            with self.subTest(invalid=invalid), self.assertRaises((reports.ReviewNeeded, reports.Unavailable)):
                reports.el_paso_values(invalid)

    def test_registry_link_must_confirm_operator_and_location(self):
        row = dict(name="Test SV", state="CA", county="Santa Clara County", peeringDbFacId=567)
        record = dict(id=567, name="Test SV", state="CA", city="Santa Clara",
                      address1="8 Test St", status="ok")

        def match(records):
            with patch.object(reports, "fetch", return_value=json.dumps({"data": records})):
                return reports.peering(row, "Test SV", 567, "Test SV", "8 Test St")

        self.assertIn("8 Test St", match([record]))
        for invalid in ([], [record, record], [dict(record, address1="18 Test St")],
                        [dict(record, name="Other")], [dict(record, status="deleted")]):
            with self.assertRaises((reports.ReviewNeeded, reports.Unavailable)):
                match(invalid)

    def test_extracts_project_total_without_construction_or_equipment_figures(self):
        cover = ("Docket Number: 19-SPPE-01 Project Title: Laurelwood Data Center "
                 "TN #: 231721 Docketed Date: 4/14/2023")
        place = "2201 Laurelwood Road in the City of Santa Clara"
        page = ("Tank capacity is 32,000 gallons. The expected total project water demand "
                "would be approximately 7.62 million gallons per year (equivalent to approximately "
                "23 acre-feet/year (AFY)), excluding negligible landscaping and other maintenance uses.")

        def read(*pages):
            with patch.object(reports, "peering", return_value="independent linkage"), \
                    patch.object(reports, "pdf_pages", return_value=pages):
                return reports.laurelwood({})

        result = read(cover, place, page)
        self.assertEqual((result["value"], result["metric"], result["asOf"]), (7.62, "annualWaterMgy", "2023-04-14"))
        self.assertTrue(result["projection"])
        self.assertTrue(result["source"]["url"].endswith("#page=75"))
        for invalid in ((cover, place, page + page), (cover, "other location", page),
                        (cover, place, page.replace("per year", "per day")),
                        (cover, place, page.replace("7.62", "0")),
                        (cover, place, page.replace("23 acre-feet", "17 acre-feet")),
                        ("another docket", place, page)):
            with self.assertRaises((reports.ReviewNeeded, reports.Unavailable)):
                read(*invalid)

    def test_unrecognized_attachments_are_never_fetched(self):
        page = ('2905 Stender Way, CoreSite SV9 Data Center '
                'itemprop="datePublished" content="2026-06-06" '
                'href="/2020070532/2/Attachment/test"> CoreSite SV9 Data Center_IS-MND <')
        operator = b"CoreSite SV9 - Silicon Valley 2915 Stender Way, Santa Clara, CA 95054"
        row = dict(name="CoreSite SV9", state="CA", county="Santa Clara County",
                   operator="CORESITE", peeringDbFacId=15079)
        with patch.object(reports, "fetch", side_effect=[operator, page.encode()]), \
                patch.object(reports.requests, "get") as link, \
                patch.object(reports, "pdf_pages") as pdf:
            response = link.return_value.__enter__.return_value
            response.status_code = 302
            response.headers = {"Location": "https://files.ceqanet.lci.ca.gov.example.org/263590-2/attachment/test"}
            with self.assertRaises((reports.ReviewNeeded, reports.Unavailable)):
                reports.coresite(row)
            link.assert_called_once()
            pdf.assert_not_called()

    def test_rate_limit_honors_short_retry_once(self):
        with patch.object(reports.requests, "get") as request, patch.object(reports.time, "sleep") as sleep:
            response = request.return_value.__enter__.return_value
            response.status_code = 429
            response.headers = {"Retry-After": "14"}
            with self.assertRaisesRegex(OSError, "429"):
                reports.fetch(reports.SV9)
            sleep.assert_called_once_with(14)
            self.assertEqual(request.call_count, 2)

    def test_coresite_uses_project_water_and_checks_cooling_component(self):
        row = dict(name="CoreSite SV9", state="CA", county="Santa Clara County",
                   operator="CORESITE", peeringDbFacId=15079)
        page = ('2905 Stender Way, CoreSite SV9 Data Center '
                'itemprop="datePublished" content="2025-06-06" '
                'href="/2020070532/2/Attachment/test"> CoreSite SV9 Data Center_IS-MND <')
        operator = b"CoreSite SV9 - Silicon Valley 2915 Stender Way, Santa Clara, CA 95054"
        title = "2905 Stender Way CoreSite SV9 Data Center City of Santa Clara"
        cooler = ("adiabatic fluid coolers require minimal make-up water and would collectively use "
                  "approximately 3 acre-feet annually, or 950,000 gallons.")
        demand = "the project would require approximately 1.1 million gallons of water per year."
        with patch.object(reports, "fetch", side_effect=[operator, page.encode()] * 2), \
                patch.object(reports.requests, "get") as link, \
                patch.object(reports, "pdf_pages") as pages:
            response = link.return_value.__enter__.return_value
            response.status_code = 301
            response.headers = {"Location": "https://files.ceqanet.lci.ca.gov/263590-2/attachment/testA"}
            pages.return_value = title, cooler, demand
            self.assertEqual(reports.coresite(row)["value"], 1.1)
            pages.return_value = title, cooler, demand.replace("1.1", "0.7")
            with self.assertRaisesRegex(reports.ReviewNeeded, "cooling alone"):
                reports.coresite(row)

    def test_records_other_sources_despite_one_failure_and_one_ambiguous_match(self):
        names = list(reports.PROJECTS)
        row = {"asOf": "2023-04-14", "value": 8.3}
        with patch.object(reports, "PROJECTS", {
            names[0]: ("one", lambda site: reports.require(False, "mismatch")),
            names[1]: ("two", lambda site: (_ for _ in ()).throw(OSError("unavailable"))),
            names[2]: ("three", lambda site: row),
        }):
            result = reports.collect()
        self.assertEqual([c["id"] for c in result["claims"]], [names[2]])
        self.assertEqual(result["review"], [{"id": names[0], "reason": "mismatch", "url": "one"}])
        self.assertIn("unavailable", result["failures"][0])


if __name__ == "__main__":
    unittest.main()
