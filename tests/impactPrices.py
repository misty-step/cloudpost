"""Isolated parser checks for the annual EIA collector. Run with the metrics venv."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import unittest
from unittest.mock import patch

spec = spec_from_file_location("collector", Path(__file__).parents[1] / "scripts/impact-prices.py")
eia = module_from_spec(spec)
spec.loader.exec_module(eia)


class PriceTests(unittest.TestCase):
    def test_state_year_needs_complete_consistent_sales(self):
        headings = [("", None, "RESIDENTIAL"), (None, None, "Revenues", "Sales", "Customers", "Price"),
                    ("Year", "State", "Thousand Dollars", "Megawatthours", "Count", "Cents/kWh")]
        rows = [(2025, state, 30, 200, 9, 15) for state in sorted(eia.STATES)]
        self.assertEqual(eia.state_prices(iter(headings + rows), 2025)[2025]["VA"], 15)
        for bad in (rows[:-1], rows + rows[:1], rows[1:] + [(2025, rows[0][1], 30, 200, 9, 16)]):
            with self.assertRaises(ValueError):
                eia.state_prices(iter(headings + bad), 2025)

    def test_bundled_price_excludes_imputation_and_duplicates(self):
        headings = [(None,) * 7 + ("RESIDENTIAL",), (None,) * 7 + ("Revenues", "Sales", "Customers"),
                    ("Data Year", "Utility Number", "Utility Name", "Part", "Service Type",
                     "Data Type\nO = Observed", "State", "Thousand Dollars", "Megawatthours", "Count")]
        row = (2025, 1, "Utility", "A", "Bundled", "O", "IA", 20, 200, 50)
        self.assertEqual(eia.utility_prices(iter([*headings, row]), 2025), {"IA-1": ("Utility", 10)})
        for invalid in ([row, row], [row[:5] + ("I",) + row[6:]], [row[:8] + (0, 50)]):
            self.assertEqual(eia.utility_prices(iter([*headings, *invalid]), 2025), {})

    def test_provider_territory_must_keep_its_state_and_city(self):
        rows = [("Data Year", "Utility Number", "Utility Name", "State", "County"),
                (2025, 1, "A", "MD", "Baltimore City"), (2025, 2, "B", "MD", "Baltimore"),
                (2025, 3, "C", "TX", "Loudoun"), (2025, 4, "D", "VA", "Loudoun")]
        links = eia.territories(iter(rows), 2025)
        self.assertIn(("MD-1", "24510"), links)
        self.assertNotIn(("MD-2", "24510"), links)
        self.assertIn(("VA-4", "loudoun"), links)
        self.assertNotIn(("TX-3", "loudoun"), links)

    def test_name_change_or_missing_year_preserves_unmodified_history(self):
        meta = {"VA-1": {"name": "Old", "places": ["loudoun"]}}
        old = {"through": 2025, "utilities": {"VA-1": [10] * 10}}
        def release(year, _last):
            return {"VA-1": ("New" if year == 2026 else "Old", 11)}, {("VA-1", "loudoun")}
        with patch.object(eia, "providers", release):
            self.assertEqual(eia.append_utilities(old, 2027, meta), {"VA-1": [10] * 10})


if __name__ == "__main__":
    unittest.main()
