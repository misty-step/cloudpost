import unittest
from datetime import date
from unittest.mock import patch

from shapely.geometry import box

if __package__:
    from . import bulk_operator as bulk
else:
    import bulk_operator as bulk


class Publications(unittest.TestCase):
    def test_new_edition_on_publisher_page_and_no_redirect_to_unknown_host(self):
        page = b'<a href="/asset/2027-sustainability-report/"></a><a href="/asset/2028-sustainability-report/">'
        pdf = "https://sustainability.atmeta.com/wp-content/uploads/2028/10/Meta-2028-Sustainability-Report.pdf"
        with patch.object(bulk, "get", side_effect=[page, pdf]) as read:
            self.assertEqual(bulk.release("Meta", date(2028, 11, 1)), (2028, pdf))
            self.assertIn("/asset/2028-sustainability-report/", read.call_args.args[0])
        with patch.object(bulk, "get", side_effect=[page, pdf.replace(".com/", ".com.example.org/")]):
            with self.assertRaises(ValueError):
                bulk.release("Meta", date(2028, 11, 1))

    def test_google_uses_total_not_source_breakdown_or_golf_equivalents(self):
        page = ["Water use by data center location", "2030", "Location", "Unit", "Withdrawal300",
                "Discharge", "Consumption", "Equivalents", "Oak City, OR", "Potable water",
                "Reclaimed wastewater", "Million gallons", "1,010.2", "10.0", "1,000.2", "110.1", "900.1", "7"]
        row, = bulk.google_rows([page], 2030)
        self.assertEqual((row.withdrawn, row.consumed), (1010.2, 900.1))
        for position, bad in [(1, "2028"), (5, "Non-potable"), (10, "Cubic meters"), (15, "989")]:
            variant = list(page)
            variant[position] = bad
            with self.assertRaises(ValueError):
                bulk.google_rows([variant], 2030)

    def test_meta_honors_years_rounding_and_withdrawals(self):
        pages = [["Water withdrawal by facility (in million gallons)", "2030", "2031",
                  "Town (OH)", "105", "3", "City (IL)", "–", "0"],
                 ["Water consumption by facility (in million gallons)", "2030", "2031",
                  "Town (OH)", "40", "0", "City (IL)", "–", "–"]]
        town, city = bulk.meta_rows(pages, 2031)
        args = ({"id": "town"}, "Town", 2031, "https://example.org/report.pdf",
                "Report", date(2032, 3, 2), date(2032, 4, 2))
        result = bulk.evidence("Meta", town, *args)
        self.assertEqual(result["value"], 3)
        self.assertIn("withdrawn", result["basis"])
        self.assertTrue(result["source"]["url"].endswith("#page=1"))
        self.assertIsNone(bulk.evidence("Meta", city, *args))
        with self.assertRaises(ValueError):
            bulk.meta_rows(pages, 2032)
        with self.assertRaises(ValueError):
            bulk.meta_rows([pages[0], pages[1][:-3]], 2031)

    def test_microsoft_fiscal_period_and_megaliters(self):
        page = ["Table 15 – FY30 Datacenter water and electricity use by location",
                "Electricity consumption (MWh)", "Water withdrawal2 (ML)", "Town (OH)",
                "United States of America", "250,000", "120", "45", "1"]
        row, = bulk.microsoft_rows([page, ["Fiscal year ended June 30, 2030"]], 2030)
        self.assertAlmostEqual(row.withdrawn, 31.700646, places=5)
        self.assertIsNone(row.consumed)
        with self.assertRaises(ValueError):
            bulk.microsoft_rows([page, ["Calendar year ending 2030"]], 2030)

    def test_source_failure_isolated_and_visible(self):
        with patch.object(bulk, "release", side_effect=OSError("timeout")):
            result = bulk.collect([])
        self.assertEqual(len(result["failures"]), len(bulk.ROOTS))
        self.assertFalse(result["claims"])
        self.assertFalse(result["review"])

    def test_transient_failure_retried_once_at_original_url(self):
        url = bulk.ROOTS["Microsoft"]
        with patch.object(bulk, "download", side_effect=[bulk.requests.Timeout(), b"report"]) as read:
            self.assertEqual(bulk.get(url), b"report")
            self.assertEqual([c.args for c in read.call_args_list], [(url, False), (url, False)])
        with patch.object(bulk, "download", side_effect=bulk.requests.Timeout()) as read:
            with self.assertRaises(bulk.requests.Timeout):
                bulk.get(url)
            self.assertEqual(read.call_count, 2)


class Identity(unittest.TestCase):
    def setUp(self):
        self.row = bulk.Water("Mason", "OH", 10, 8, 2, 1)
        self.site = dict(id="campus", operator="META", name="Meta", catalogTier="registry",
                         city="Warren", state="OH", county="Warren County", coordinates=[1, 1])
        self.outline = ("Meta Mason Data Center", box(0, 0, 2, 2))
        self.campuses = {"campus": [self.outline]}
        self.result = {"matches": {}}

    def match(self, sites, targets):
        return bulk.location_match("Meta", self.row, sites, self.campuses, {}, targets, self.result)

    def test_match_whole_campus_once(self):
        building = dict(self.site, id="shed", name="Meta Building 2")
        hit, _ = self.match([building, self.site], {"campus", "shed"})
        self.assertEqual(hit["id"], "campus")
        self.assertIn("enclosing", self.result["matches"]["shed"])
        self.assertIsNone(self.match([building, self.site], {"shed"}))
        self.assertIsNone(self.match([building, self.site], {"campus"}))

    def test_mislabeled_outside_or_ambiguous_sites_cannot_receive_a_total(self):
        for changed in (dict(state="IN"), dict(operator="OTHER"), dict(name="Meta BLDG-17"),
                        dict(operator="OTHER", name="Data Center Facility — Warren County, OH"),
                        dict(coordinates=[100, 100])):
            self.assertIsNone(self.match([{**self.site, **changed}], {"campus"}))
        self.campuses["other"] = [self.outline]
        self.assertIsNone(self.match([self.site, dict(self.site, id="other")], {"campus", "other"}))

    def test_multiple_matching_boundaries_do_not_choose_one_arbitrarily(self):
        self.campuses["campus"].append(("Mason Meta Data Center", box(-1, -1, 3, 3)))
        self.assertIsNone(self.match([self.site], {"campus"}))

    def test_prior_flagship_owns_total_even_if_registry_polygon_exists(self):
        flagship = dict(self.site, id="flagship", catalogTier="flagship", name="Meta Mason Campus", city="Mason")
        self.assertIsNone(self.match([flagship, self.site], {"campus"}))
        hit, _ = self.match([flagship, self.site], {"flagship", "campus"})
        self.assertEqual(hit["id"], "flagship")


if __name__ == "__main__":
    unittest.main()
