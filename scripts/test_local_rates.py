import unittest
from unittest.mock import patch

if __package__:
    from . import local_rates as rates
else:
    import local_rates as rates


class RatesTest(unittest.TestCase):
    def texas(self, records, *, totals=None, unit="5,000", basis="(including base rate)", existing=None):
        header = ("City", "Does the city provide and bill for water?", "Number of water customers",
                  f"Monthly cost for residential water use for {unit} gallons (based on 3/4-inch water meter)")
        directory = rates.tx_index(iter([
            ("CityName", "CityNumber", "CityTax", "CountyName"),
            ("Delta", 1, "", "Bell"), ("Ridge", 2, "", "Bell"), ("Ridge", 2, "", "Bosque"),
            ("Lake", 3, "", "Bell"), ("Field", 4, "", "Bell")]))
        return rates.tx_survey(iter([header, (None, None, None, basis), *records]),
                               totals or (len(records), sum(r[1] == "Yes" for r in records)),
                               directory, {"BELL": "48027", "BOSQUE": "48035"}, 2026,
                               "https://www.tml.org/example", existing or {})

    def california(self, *, second="$75.00", share="150.0%", area="ALAMEDA", status="Yes", duplicate=False):
        common = ("PWSID", "Water System Name", "County", "Regulating Agency", "Type", "Size",
                  "Number of Service Connections", "Population")
        primary = common + ("2026 SAFER Status", "", "", "Charge Customers for Water?",
                            "Monthly Total Drinking Water Charges for 6 HCF (Avg. $50.00)")
        secondary = common + ("", "Monthly Total Drinking Water Charges for 6 HCF",
                              "Extreme Water Bill (Statewide Avg. Water Rate $50.00)")
        district = ("CA0123456", "TOWN WATER", "ALAMEDA", "DISTRICT", "COMMUNITY", "Large", 12800, 35000)
        primary_row = district + ("", "", "", status, "$75.00")
        alternate = district[:2] + (area,) + district[3:] + ("", second, share)
        return rates.ca_assessment(iter([primary, primary_row]), iter([secondary, alternate] + [alternate]*duplicate),
                                   {"ALAMEDA": "06001"}, 2026, "https://www.waterboards.ca.gov/example")

    def test_rejects_changed_annual_total_changed_unit_or_missing_base(self):
        for options in ({"totals": (2, 2)}, {"unit": "50,000"}, {"basis": "(excludes base rate)"}):
            with self.assertRaises(ValueError):
                self.texas([("Delta", "Yes", 100, 35)], **options)

    def test_split_geography_multi_price_nonproviders_and_ambiguous_rows_are_not_rates(self):
        self.assertEqual(self.texas([
            ("Ridge", "Yes", 100, 55), ("Lake", "Yes", 220, "35.00 in / 73 out"),
            ("Field", "No", 20, 34), ("Delta", "Yes", 109, 33), ("Delta", "Yes", 109, 34)]), [])

    def test_does_not_publish_a_customer_count_repeated_as_a_water_bill(self):
        self.assertEqual(self.texas([("Delta", "Yes", 196, 196)]), [])

    def test_keeps_two_largest_examples_by_customer_count_and_skips_already_charted_time_points(self):
        records = [("Lake", "Yes", "1,250", "$ 39.00"), ("Field", "Yes", 15, 71), ("Delta", "Yes", 35, 20)]
        self.assertEqual([r["value"] for r in self.texas(records)], [39, 20])
        current = {"48027": {"city": "Lake", "bills": {"2026": {"value": 39}}}}
        self.assertEqual([r["value"] for r in self.texas(records, existing=current)], [20, 71])

    def test_requires_cross_tab_agreement_and_recalculated_ratio(self):
        sample, = self.california()
        self.assertEqual((sample["place"], sample["value"], sample["date"]), ("06001", 75, "2026"))
        for options in ({"second": "$74.00"}, {"share": "151.0%"}, {"area": "LAKE"},
                        {"status": "No"}, {"duplicate": True}):
            self.assertEqual(self.california(**options), [])

    def test_newest_distinct_release_and_ambiguous_publication(self):
        self.assertEqual(rates.release([("2024", "old"), ("2025", "new"), ("2099", "future")]), (2025, "new"))
        with self.assertRaises(ValueError):
            rates.release([("2025", "one"), ("2025", "two")])

    def test_network_failure_never_manufactures_an_example(self):
        with patch.object(rates, "fetch", side_effect=TimeoutError("offline")):
            with self.assertRaises(ValueError):
                rates.collect({})


if __name__ == "__main__":
    unittest.main()
