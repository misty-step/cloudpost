import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

from shapely.geometry import box

if __package__:
    from . import bulk_utility as utility
else:
    import bulk_utility as utility


RELEASE = date(2026, 4, 20)
STREET = "400 AREA DR"
TARGET = {"id": "im3-va-amazon-iad-4", "state": "VA", "name": "Amazon IAD-4", "operator": "AMAZON"}
PIN = {
    "attributes": {"ADDRESS_STATUS": "Current", "ADDRESS_1": STREET, "PARCEL_PIN": "001"},
    "geometry": {"x": 3, "y": 2},
}
PERMIT = {
    "FAC_L_ADDR_1": "400 Area Drive",
    "PLA_NAME": "Amazon Data Services IAD-4/5/6",
    "PLA_REG_NUM": 110,
}
HEAD = "Company,Utility,Location,Date,Gallons,X,Y\n"
DATES = ["11/1/2024", "2/2/2025", "5/2/2025", "8/2/2025", "11/1/2025"]
TEXT = HEAD + "".join(
    f"Amazon,{utility.UTILITY},400 Area Dr,{d} 0:00,{v},0,0\n"
    for d, v in zip(DATES, [550, 110, 40, 120, 30])
)
BILL = SimpleNamespace(content=TEXT.encode(), headers={"Last-Modified": "Mon, 20 Apr 2026 00:00:00 GMT"})
OFFSET = SimpleNamespace(
    content=b"Company,Project,Partner ,Watershed,Category,Date,Gallons,X,Y\nAmazon,400 AREA DR STERLING 20166,Loudoun County -Central System ,Potomac,Recycled Water,2025-01,99701,0,0\n"
)


class TestUtility(unittest.TestCase):
    def test_calendar_quarters_sum_observed_gallons(self):
        bills, count = utility.ledger(TEXT)
        self.assertEqual(count, 5)
        period = utility.year_billed(bills[STREET], RELEASE)
        self.assertEqual(period[:2], (2025, 300))
        self.assertTrue(utility.verify(TEXT, STREET, period))
        # Even offsetting changes that leave the annual total unchanged are a conflict.
        self.assertFalse(
            utility.verify(TEXT.replace(",110,", ",120,").replace(",40,", ",30,"), STREET, period)
        )
        self.assertFalse(utility.verify(TEXT.replace("2/2/2025", "2/3/2025"), STREET, period))
        self.assertFalse(utility.verify(TEXT.replace("Gallons", "Litres"), STREET, period))

    def test_incomplete_or_multiple_readings_are_never_scaled(self):
        bills, _ = utility.ledger(TEXT)
        rows = bills[STREET]
        self.assertIsNone(utility.year_billed(rows, date(2025, 11, 30)))
        for bad in [
            rows[:4],
            rows[1:],
            rows + rows[-1:],
            rows[:-1] + [(date(2025, 12, 29), "Amazon", "40")],
            rows[:-1] + [(date(2025, 11, 1), "Other", "30")],
            rows[:-1] + [(date(2025, 11, 1), "Amazon", "-17")],
        ]:
            self.assertIsNone(utility.year_billed(bad, RELEASE))
        with self.assertRaises(ValueError):
            utility.ledger(TEXT.replace("Gallons", "Litres"))

    def test_permit_has_to_include_all_relevant_codes(self):
        registry = {"im3-va-amazon-iad-5": STREET}
        self.assertEqual(utility.permit_for(TARGET, STREET, registry, [PERMIT]), 110)
        for change in [
            {"PLA_NAME": "Amazon IAD-44/5"},
            {"PLA_NAME": "Amazon IAD-4"},
            {"FAC_L_ADDR_1": "400A AREA DR"},
        ]:
            self.assertIsNone(utility.permit_for(TARGET, STREET, registry, [PERMIT | change]))
        self.assertIsNone(utility.permit_for(TARGET, STREET, registry, [PERMIT, PERMIT]))

    def test_shared_or_ambiguous_premises(self):
        a = box(0, 0, 4, 4)
        for points, shapes in [
            ([PIN, PIN], {"a": [a]}),
            ([PIN], {"a": [a], "other": [a]}),
            ([PIN], {"a": [a, a]}),
            ([PIN], {"a": [box(3, 2, 4, 4)]}),
        ]:
            with patch.object(utility.billing, "features", return_value=points):
                self.assertEqual(
                    list(utility.premises({"sources": []}, utility.FAIRFAX, [STREET], shapes)), []
                )

    def test_benefits_only_make_leads_and_failure_does_not_remove_bills(self):
        point = {
            "attributes": {
                "AD_POINT_TYPE": "2",
                "AM_STD_BASE_ADDRESS": STREET,
                "AM_TOWN": "STERLING",
                "AM_ZIP": 20166,
                "AD_MCPI": "123",
            },
            "geometry": {"x": 3, "y": 2},
        }
        with (
            patch.object(utility, "inventory", return_value=({TARGET["id"]: [box(0, 0, 4, 4)]}, {})),
            patch.object(utility.billing, "state_permits", return_value={STREET: [PERMIT]}),
            patch.object(utility.billing, "features", side_effect=[[PIN], [point]]),
            patch.object(
                utility.billing,
                "get",
                side_effect=[BILL, BILL, ValueError("missing"), ValueError("missing"), OFFSET],
            ),
        ):
            bills = utility.collect([TARGET])
            self.assertEqual(len(bills["claims"]), 1)
            self.assertEqual(bills["claims"][0]["value"], 0.0003)
            self.assertEqual(bills["claims"][0]["source"]["url"], utility.billing.BILLS)
            self.assertEqual(len(bills["failures"]), 1)
            leads = utility.collect([TARGET])
            self.assertFalse(leads["claims"])
            self.assertIn("benefit ledger", leads["matches"][TARGET["id"]])
            self.assertEqual(len(leads["failures"]), 1)

    def test_skip_existing_or_out_of_state(self):
        result = utility.collect(
            [TARGET | {"state": "CA"}, TARGET | {"annualWaterMgy": 0}, TARGET | {"peakOrAvgWaterMgd": 2}]
        )
        self.assertFalse(any(result.values()))


if __name__ == "__main__":
    unittest.main()
