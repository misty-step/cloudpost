import unittest
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from shapely.geometry import Point, box

if __package__:
    from . import discover_bills as bills
else:
    import discover_bills as bills


def source(months, amount="10.1", name="Acme"):
    header = "Company,Utility,Location,Date,Gallons,X,Y\n"
    return header + "".join(
        f"{name},{bills.UTILITY},20 River Road,{m % 12 + 1}/1/{m // 12} 0:00,{amount},0,0\n" for m in months
    )


YEAR = list(range(2025 * 12, 2026 * 12))


class BillsTests(unittest.TestCase):
    def test_year_and_rolling_window_keep_period_and_units(self):
        recent = YEAR[4:] + [2026 * 12 + i for i in range(4)]
        data = source(recent)
        readings = bills.monthly(data, date(2026, 5, 1))
        end, company, value = bills.annual(readings["20 RIVER RD"])
        self.assertEqual(bills.month_date(end), date(2026, 4, 30))
        self.assertEqual(value, Decimal("121.2"))
        self.assertTrue(
            bills.corroborates(
                bills.independent_totals(data), "20 RIVER RD", end, company, value, readings["20 RIVER RD"]
            )
        )
        changed = source(recent, "10.2")
        self.assertFalse(
            bills.corroborates(
                bills.independent_totals(changed),
                "20 RIVER RD",
                end,
                company,
                value,
                readings["20 RIVER RD"],
            )
        )
        combined = bills.monthly(source(YEAR + recent[-4:]), date(2026, 5, 1))
        self.assertEqual(bills.annual(combined["20 RIVER RD"])[0], YEAR[-1])

    def test_same_total_with_revised_months_is_held(self):
        raw = source(YEAR)
        revised = raw.replace("10.1", "9.1", 1).replace("10.1", "11.1", 1)
        history = bills.monthly(raw, date(2026, 1, 1))["20 RIVER RD"]
        end, company, gallons = bills.annual(history)
        self.assertFalse(
            bills.corroborates(
                bills.independent_totals(revised), "20 RIVER RD", end, company, gallons, history
            )
        )

    def test_gaps_duplicates_mixed_customer_invalid_and_open_periods(self):
        for text in (
            source(YEAR[:-1]),
            source(YEAR + [YEAR[0]]),
            source(YEAR).replace("Acme", "Other", 1),
            source(YEAR, "-1"),
            source(YEAR, "0"),
            source(YEAR, "NaN"),
        ):
            readings = bills.monthly(text, date(2026, 2, 1))
            self.assertIsNone(bills.annual(readings["20 RIVER RD"]))
        pending = bills.monthly(source(YEAR), date(2025, 12, 25))
        self.assertIsNone(bills.annual(pending["20 RIVER RD"]))

    def setUp(self):
        self.parcel = box(0, 0, 10, 10)
        self.info = {
            "FullAddressShort": "20 River Rd",
            "GPIN": "123",
            "CAMA_OWNER_CUR": "Acme LLC",
            "UseDescription": "DataCenter - Technology Services",
        }
        self.sites = {"one": {"name": "Amazon IAD-11", "operator": "ACME"}}
        self.outlines = {"one": [box(1, 1, 4, 4)]}
        self.registry = {"one": ""}
        self.known = set()
        self.inventory = (self.sites, self.outlines, self.registry, self.known)

    def match(self, point, permits=None):
        return bills.identify(
            "20 RIVER RD", "Acme", point, self.parcel, self.info, self.inventory, permits or {}
        )

    def test_one_building_on_exact_parcel_never_nearest(self):
        self.assertEqual(self.match(Point(9, 9))[0], "one")
        self.assertIsNone(self.match(Point(11, 9)))
        self.info["FullAddressShort"] = "22 River Road"
        self.assertIsNone(self.match(Point(9, 9)))
        self.assertEqual(self.match(Point(2, 2))[0], "one")
        self.outlines["other"] = [box(6, 6, 8, 8)]
        self.assertIsNone(self.match(Point(9, 9)))

    def test_no_overwrite_or_duplicate_for_another_registry_id(self):
        self.known.add("one")
        self.assertIsNone(self.match(Point(2, 2)))
        self.known.clear()
        self.registry["second"] = "20 RIVER RD"
        self.assertIn("separate registry", self.match(Point(2, 2))[2])
        self.known.add("second")
        self.assertIsNone(self.match(Point(2, 2)))

    def test_group_permit_must_include_exact_building_code(self):
        self.registry["one"] = "18 RIVER RD"
        entry = {"PLA_NAME": "Amazon IAD-110 IAD-21", "PLA_REG_NUM": 12}
        permits = {"18 RIVER RD": [entry]}
        self.assertIsNotNone(self.match(Point(2, 2), permits)[2])
        entry["PLA_NAME"] = "Amazon IAD-11 IAD-21"
        self.assertIn("DEQ 12", self.match(Point(2, 2), permits)[1])

    def test_missing_state_evidence_cannot_resolve_address_conflict(self):
        self.registry["one"] = "18 RIVER RD"
        self.assertIsNone(
            bills.identify("20 RIVER RD", "Acme", Point(2, 2), self.parcel, self.info, self.inventory, None)
        )

    def test_wrong_operator_requires_independent_owner(self):
        self.sites["one"]["operator"] = "Counterparty"
        self.assertIsNotNone(self.match(Point(2, 2))[2])
        self.info["CAMA_OWNER_CUR"] = "COUNTERPARTY DC 1 LLC"
        self.assertIsNone(self.match(Point(2, 2))[2])

    def test_no_publication_on_changed_source(self):
        data = [
            SimpleNamespace(
                content=source(YEAR, value).encode(),
                headers={"Last-Modified": "Sun, 25 Oct 2026 15:52:57 GMT"},
            )
            for value in ("10.1", "10.2")
        ]
        county = ({"20 RIVER RD": [("123", Point(2, 2))]}, {"123": [(self.info, self.parcel)]})
        with (
            patch.object(bills, "get", side_effect=data),
            patch.object(bills, "county", return_value=county),
            patch.object(bills, "buildings", return_value=self.inventory),
            patch.object(bills, "state_permits", return_value={}),
        ):
            result = bills.collect()
        self.assertFalse(result["claims"])
        self.assertTrue(result["failures"])


if __name__ == "__main__":
    unittest.main()
