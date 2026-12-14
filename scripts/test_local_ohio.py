import unittest
from unittest.mock import patch

if __package__:
    from . import local_ohio as oh
else:
    import local_ohio as oh


def page():
    return ["Appendix C – 2023 Residential Water Rates for Varying Demand (500-8,000 gal/mo)",
            "Annual Drinking Water Rates (in 2023 $)", "System Name", "County",
            "Drinking Water Usage (gal/mo)", *oh.VOLUMES,
            "Test City", "Summit", *(str(10*i) for i in range(1, 17)), "C - 2"]


SUMMARY = ("Table 2: Descriptive Statistics for Annual Household Water Rates (n=2) "
           "Annual Water Rates [$/yr] Reported Water Usage 4000 gal/mo*hh Median 321.00 100.21 "
           "Mean 320.00 100.21 St. Dev. 1.00 10.00 Minimum 50.00 80.40 Maximum 410.00 120.02")


class OhioTest(unittest.TestCase):
    def test_extracts_whole_annual_dollars_at_4000_gallons(self):
        self.assertEqual(list(oh.table(page(), 2023)), [("Test City", "Summit", 80)])
        missing = page()
        missing[30] = "-"
        self.assertEqual(list(oh.table(missing, 2023)), [])

    def test_skips_no_units_reordered_columns_bad_row_and_bad_edition(self):
        for index, replacement in [(1, "Monthly Rates"), (4, "Sewer Usage (gal/mo)"),
                                   (12, "5,000"), (30, "123")]:
            lines = page()
            lines[index] = replacement
            with self.assertRaises(ValueError):
                list(oh.table(lines, 2023))
        with self.assertRaises(ValueError):
            list(oh.table(page(), 2024))
        with self.assertRaises(ValueError):
            list(oh.table(page()[:-2] + ["C - 2"], 2023))

    def test_report_summary_checks_four_statistics_and_sample_count(self):
        oh.reconcile([80, 120], SUMMARY)
        for values in ([100], [81, 119], [79, 118]):
            with self.assertRaises(ValueError):
                oh.reconcile(values, SUMMARY)
        for wrong in ("4100 gal/mo", "4000 ccf"):
            with self.assertRaises(ValueError):
                oh.reconcile([80, 120], SUMMARY.replace("4000 gal/mo", wrong))

    def test_discovery_uses_publisher_only_and_withholds_ambiguous_editions(self):
        extra = "Ohio_EPA_2024_Sewer_and_Water_Rate_Survey.pdf"
        links = oh.editions("https://elsewhere.net/" + extra, 2024)
        self.assertTrue(links[2024].startswith(oh.BASE))
        self.assertNotIn(2025, links)
        self.assertEqual(oh.editions(oh.BASE + extra, 2024)[2024], oh.BASE + extra)
        self.assertNotIn(2024, oh.editions(oh.BASE + extra + " " + links[2024], 2024))

    def test_no_network_never_publishes(self):
        with patch.object(oh, "fetch", side_effect=TimeoutError("offline")):
            with self.assertRaises((ValueError, TimeoutError)):
                oh.collect({})


if __name__ == "__main__":
    unittest.main()
