import json
import unittest
from unittest.mock import patch

from deals_compliance import NY, NV, VA_REPORTS, collect, column, download, nv_rows, ny_rows, va_project


def filing(**changes):
    row = dict(
        authority_name="Rockland County Industrial Development Agency", project_name="Test Data Center",
        project_city="ORANGEBURG", project_state="NY", project_code="3901-01-1",
        date_project_approved="2017-01-02T00:00:00.000", fiscal_year_end_date="2023-12-31T00:00:00.000",
        total_exemptions="100000", total_pilot_payments_due="100.22", total_pilot_made="100.22",
        net_exemptions="99899.78", county_pilot_due="0", county_pilot_made="0", local_pilot_due="33.21",
        local_pilot_made="33.21", amt_pilot_school_due="67.01", school_district_pilot_made="67.01",
        current_of_ftes="19.5", of_ftes_before_ida_status="30", net_employment_change="-10.5",
    )
    return dict(row, **changes)


class ComplianceTests(unittest.TestCase):
    def test_project_year_tax_match_never_decides_jobs(self):
        rows = ny_rows([filing(), filing(fiscal_year_end_date="2024-12-31T00:00:00.000")])
        paid = [r for r in rows if r.get("outcome")]
        self.assertEqual(len({r["deal"] for r in paid}), 2)
        for r in paid:
            self.assertEqual(r["outcome"], "met")
            self.assertEqual(r["topic"], "tax")
            self.assertEqual(r["place"], "36087")
            self.assertEqual(r["value"], 100.22)
            self.assertIn("project_code=3901-01-1", r["url"])
            terms = [t for t in rows if t.get("deal")==r["deal"] and t.get("stage")=="contracted"]
            self.assertEqual(len(terms), 1)
            self.assertEqual(terms[0]["due"], r["due"])
        jobs = next(r for r in rows if r["topic"]=="jobs")
        self.assertEqual((jobs["kind"], jobs["value"]), ("reported", 19.5))
        self.assertIn("-10.5", jobs["text"])

    def test_cent_shortfall_is_a_dollar_result_only(self):
        row = filing(total_pilot_made="100.21", local_pilot_made="33.20", net_exemptions="99899.79")
        self.assertEqual([r["outcome"] for r in ny_rows([row]) if "outcome" in r], ["missed"])

    def test_zero_obligation_or_unknown_payment_cannot_settle(self):
        for row in (filing(total_pilot_payments_due="0", local_pilot_due="0", amt_pilot_school_due="0"),
                    filing(total_pilot_made=None), filing(local_pilot_made=None)):
            self.assertFalse(any("outcome" in r for r in ny_rows([row])))
        unknown = filing(current_of_ftes=None)
        self.assertFalse(any(r["topic"]=="jobs" for r in ny_rows([unknown])))

    def test_reject_inconsistent_or_ambiguous_years(self):
        for invalid in ([filing(), filing()], [filing(net_exemptions="0")], [filing(net_employment_change="0")],
                        [filing(total_pilot_made="nan")], [filing(amt_pilot_school_due="67.03")],
                        [filing(project_code="other&x")], [filing(fiscal_year_end_date="2000-12-31")]):
            with self.assertRaises(ValueError):
                ny_rows(invalid)
        self.assertEqual(ny_rows([filing(project_state="CA"), filing(project_name="Mixed offices")]), [])

    def test_nevada_status_follows_the_column(self):
        words = [(20, 444.4, 0, 0, "1"), (20, 369, 0, 0, "1")]
        self.assertEqual(column(words,445), "1")
        self.assertIsNone(column(words,344))
        with self.assertRaises(ValueError):
            column(words + words,445)
        with self.assertRaises(ValueError):
            nv_rows(b"<html>unavailable</html>")

    def test_virginia_decides_only_verified_metrics(self):
        url = next(url for url, (asof, _, _) in VA_REPORTS.items() if asof == "June 30, 2025")
        project = (1, "2018-140262", "Microsoft BN 9-13", "Mecklenburg")
        line = ("2018-140262 Microsoft BN 9-13 Mecklenburg 1,500,000 108 387 358% "
                "1,066,755,918 1,817,305,847 170% 47,000 90,092 192% 11/8/2018 9/1/2024 "
                "None No extension None Metrics Achieved")
        rows = va_project(line, url, *project)
        outcomes = {r["topic"]: r for r in rows if "outcome" in r}
        self.assertEqual(set(outcomes), {"jobs", "investment"})
        self.assertEqual(outcomes["jobs"]["value"], 387)
        self.assertEqual(outcomes["investment"]["value"], 1817305847)
        for result in outcomes.values():
            self.assertEqual(result["outcome"], "met")
            self.assertEqual(result["due"], "2024-09-01")
            self.assertEqual(result["place"], "51117")
            self.assertEqual(result["url"], url+"#page=1")
            self.assertEqual([r["date"] for r in rows if r.get("deal") == result["deal"]
                              and r["kind"] == "contract"], ["2018-11-08"])
        for changed in (line+line, line.replace("387", "388"), line.replace("108", "0"),
                        line.replace("Mecklenburg", "Other"), line.replace("Metrics Achieved", "Pending"),
                        line.replace("No extension", "Extension"), line.replace("9/1/2024", "9/1/2026")):
            with self.assertRaises(ValueError):
                va_project(changed, url, *project)

    def test_virginia_status_before_verification_remains_reported(self):
        url = next(url for url, (asof, _, _) in VA_REPORTS.items() if asof == "June 30, 2019")
        line = ("2012-63098 Capital One Data Center Chesterfield 500,000 50 63 126% "
                "184,565,165 233,409,183 126% 75,000 104,993 140% 6/22/2012 9/30/2015 "
                "None No extension N/A None See below4 Metrics Achieved")
        rows = va_project(line, url, 2, "2012-63098", "Capital One Data Center", "Chesterfield")
        self.assertFalse(any("outcome" in r for r in rows))
        self.assertEqual([r["value"] for r in rows if r.get("stage") == "progress"], [63, 233409183])
        self.assertTrue(all(r["place"] == "51041" for r in rows))

    def test_one_unavailable_publisher_does_not_block_another(self):
        def get(url):
            if url != NY:
                raise ValueError("unavailable")
            self.assertEqual(url, NY)
            return json.dumps([filing()])
        self.assertEqual(collect(get), ny_rows([filing()]))

    @patch("deals_compliance.requests.get")
    def test_block_redirects_and_external_hosts(self, fetch):
        with self.assertRaises(ValueError):
            download(NV+"?changed")
        fetch.assert_not_called()
        fetch.return_value.__enter__.return_value.status_code = 302
        with self.assertRaises(ValueError):
            download(NY)
        self.assertFalse(fetch.call_args.kwargs["allow_redirects"])
