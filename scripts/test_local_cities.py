import unittest
from decimal import Decimal
from unittest.mock import patch

from local_cities import BASIS, HEADING, parse, discover, locations

def table():
    data = ["Water","Sewer","Combined","Change"]
    for i in range(20):
        data += [f"City {i}, GA", "$109.50", "$210.00", "$319.50", "1.3%"]
    return "\n".join(data+["AVERAGE","$109.50","$210.00","$319.50",HEADING,"2025",BASIS])


class CityBillTests(unittest.TestCase):
    def test_annual_water_specific_column(self):
        self.assertEqual(parse(table(),2025)["City 0, GA"], Decimal("109.50"))

    def test_skip_inconsistent_charges_even_when_mean_still_reconciles(self):
        values = parse(table().replace("$319.50", "$319.51", 1), 2025)
        self.assertEqual(len(values),19)
        self.assertNotIn("City 0, GA",values)

    def test_require_exact_context_and_averages(self):
        for old,new in [("120 HCF","90 HCF"), ("2025","2024"), ("City 2,","City 1,"),
                        ("$210.00","$211.00"), ("Water\nSewer","Sewer\nWater")]:
            with self.assertRaises(ValueError):
                parse(table().replace(old,new,1), 2025)
        with self.assertRaises(ValueError):
            locations(b"unverified gazetteer",None)

    @patch("local_cities.get")
    def test_external_pointer_excluded(self, get):
        get.side_effect = [b"", b"https://example.org/wp-content/uploads/2025/10/Survey_2024.pdf"]
        with self.assertRaises(ValueError):
            list(discover())
