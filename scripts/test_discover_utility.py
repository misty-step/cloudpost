import unittest
from unittest.mock import patch

if __package__:
    from . import discover_utility as utility
else:
    import discover_utility as utility

CHART = 'Location,Gallons\neBay,"12,340,000"\n'
ARTICLE = "between October 2024 and September 2025. Other sites over the same period, and the eBay data center in South Jordan used 12.3 million gallons."
CITY = "eBay data center in South Jordan that uses approximately 12.3 million gallons of water between October 2024 and September 2025"


class UtilityTests(unittest.TestCase):
    def test_exact_volume_and_two_rounded_checks(self):
        self.assertEqual(utility.gallons(CHART, ARTICLE, CITY), 12340000)
        for chart, article, city in [
            (CHART.replace("Gallons", "Liters"), ARTICLE, CITY),
            (CHART + 'eBay,"12,340,000"\n', ARTICLE, CITY),
            (CHART, ARTICLE.replace("12.3", "12.5"), CITY),
            (CHART, ARTICLE, CITY.replace("2024", "2023")),
            (CHART.replace("12,340", "12,600"), ARTICLE, CITY),
        ]:
            with self.assertRaises(ValueError):
                utility.gallons(chart, article, city)

    def test_reject_another_facility(self):
        with self.assertRaises(utility.r.ReviewNeeded):
            utility.verify({"name": "Aligned"})

    def test_unavailable_permit_retries(self):
        with patch.object(utility.r, "fetch", side_effect=OSError("503")):
            result = utility.collect()
        self.assertTrue(result["failures"])
        self.assertFalse(result["review"] or result["claims"])
