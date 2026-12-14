import json
import unittest
from decimal import Decimal
from unittest.mock import patch

if __package__:
    from . import adapter_writer as a
else:
    import adapter_writer as a


URL = "https://data.cambridgema.gov/resource/abcd-1234.json"
TITLE = "Municipal disclosure (Data for Calendar Year 2024)"
DATE = "2025-09-09"
COLUMNS = [
    ("Building ID (ESPM)", "site_number"), ("Current Water Period Ending Date", "water_to"),
    ("Total Indoor and Outdoor Water Use (kGal)", "all_flows"),
    ("Facility Type", "kind"), ("Address 1", "street"), ("Latitude", "lat"), ("Longitude", "lon"),
    ("Number of Buildings", "buildings"),
]
ROW = dict(site_number="B1558", all_flows="78.9", water_to="2024-12-31T00:00:00.000", kind="Data Center",
           street="300 Bent Street", lat="42.3674", lon="-71.0867", buildings="1")
SAMPLE = [dict(ROW, site_number=f"test-{n}", all_flows=str(5 + n / 4), kind="Office") for n in range(8)]


class SynthesisTests(unittest.TestCase):
    def generate(self, cols=COLUMNS, sample=SAMPLE, previous=None):
        return a.synthesize(URL, cols, TITLE, sample, DATE, previous)

    def test_writes_runs_and_replays_unfamiliar_columns_after_serialization(self):
        self.assertIsNone(a.catalog.infer(COLUMNS))
        program, tests = self.generate()
        self.assertEqual(tests["mode"], "generated")
        self.assertTrue(tests["passed"])
        self.assertEqual((tests["examples"], tests["heldOut"]), (3, 3))
        self.assertGreaterEqual(tests["negative"], 6)
        self.assertEqual(len({x["row"] for x in tests["cases"]}), 6)
        persisted = json.loads(json.dumps(program))
        replay, report = self.generate(previous=persisted)
        self.assertIs(replay, persisted)
        self.assertEqual(report["mode"], "replayed")
        self.assertEqual(a.execute(replay, ROW, DATE)["quantity"], 78900)
        changed = [(k.replace("kGal", "gallons"), v) for k, v in COLUMNS]
        replacement, report = self.generate(cols=changed, previous=persisted)
        self.assertEqual(report["mode"], "generated")
        self.assertEqual(a.execute(replacement, ROW, DATE)["quantity"], Decimal("78.9"))

    def test_tampering_and_untrusted_instructions_cannot_be_replayed(self):
        program, _ = self.generate()
        program["steps"].append(["fetch", "https://example.org/"])
        with self.assertRaises(a.Reject):
            self.generate(previous=program)
        with self.assertRaises(a.Reject):
            a.execute(program, ROW, DATE)

    def test_holds_out_whole_properties_and_requires_positive_real_examples(self):
        for rows in [[], [ROW], [ROW, ROW], [ROW, dict(ROW, site_number="B2", all_flows="-4")],
                     [ROW, dict(ROW, site_number="B2", water_to="2024-03-31")]]:
            with self.assertRaises(a.Reject):
                self.generate(sample=rows)

    def test_subannual_unknown_or_multiple_measures_are_rejected(self):
        for cols in [COLUMNS + [("Quarter", "q")], COLUMNS + [("Water Use (gal)", "second")],
                     COLUMNS[:2] + [("Water Intensity (gal/ft²)", "all_flows")] + COLUMNS[3:],
                     COLUMNS[:2] + [("Water Use (MG)", "all_flows")] + COLUMNS[3:]]:
            with self.assertRaises(a.Reject):
                self.generate(cols)
        program, _ = self.generate()
        for value in ("2200-01-01", "2024-11-30", "2023-12-31", "2024"):
            self.assertIsNone(a.execute(program, dict(ROW, water_to=value), DATE))

    def test_office_and_wrong_meter_scope_do_not_pass_publication(self):
        program, _ = self.generate()
        with patch.object(a.catalog, "get", return_value=[ROW, SAMPLE[0], dict(ROW, buildings="3")]):
            src, records, leads = a.run(program, TITLE, DATE, DATE)
        self.assertEqual((records, leads), ([ROW], []))
        target = dict(id="peeringdb-519-lumen-boston", coordinates=[-71.086779, 42.367691])
        with patch.object(a.catalog, "get", return_value=[ROW]) as recheck:
            result = a.catalog.match([target], [(src, records)])
            self.assertEqual(result["claims"][0]["value"], .0789)
            self.assertIn("site_number=B1558&water_to=2024-12-31", recheck.call_args.args[0])
        with patch.object(a.catalog, "get", return_value=[dict(ROW, all_flows="40")]):
            self.assertFalse(a.catalog.match([target], [(src, records)])["claims"])

    def test_daily_withdrawal_keeps_its_unit_and_is_only_a_lead(self):
        cols = [("Program ID", "number"), ("Facility Name", "name"), ("Reporting Year", "year"),
                ("Average Day Withdrawal (MGD)", "rate"), ("Maximum Day Withdrawal (MGD)", "peak"),
                ("Latitude", "latitude"), ("Longitude", "longitude")]
        row = dict(number="A", name="Utility", year="2024", rate="0.3", peak="10", latitude=42, longitude=-78)
        program, _ = self.generate(cols, [row, dict(row, number="B")])
        with patch.object(a.catalog, "get", return_value=[row]):
            _, published, leads = a.run(program, TITLE, DATE, DATE)
        self.assertFalse(published)
        self.assertEqual((leads[0]["quantity"], leads[0]["unit"]), (Decimal("0.3"), "MGD"))

    def test_csv_calendar_year_confirmed_by_following_filing_year(self):
        columns = ["_id", "CITY BUILDING ID", "STREET", "PRIMARY PROPERTY TYPE", "ANNUAL REPORTING YEAR",
                   "TOTAL WATER USE (kgal)"]
        row = dict(zip(columns, ["1", "X101", "12 Test St", "data center", "2025", "4.5"]))
        rows = [row, row | {"CITY BUILDING ID": "X102"}]
        url = a.CKAN + "datastore_search?resource_id=28bdfa78-c5ea-4f7c-b546-8a914fb2247a"
        program, _ = a.synthesize(url, list(zip(columns, columns)), TITLE, rows, DATE)
        self.assertEqual(a.mapping(program)["property"], "CITY BUILDING ID")
        self.assertEqual(a.execute(program, row, DATE)["year"], "2024")
        self.assertIsNone(a.execute(program, row | {"ANNUAL REPORTING YEAR": "2024"}, DATE))
        with patch.object(a, "ckan_read", return_value=dict(total=2, records=[row])):
            with self.assertRaises(a.Reject):
                a.run(program, TITLE, DATE, DATE)

    def test_only_canonical_socrata_urls_are_queried(self):
        links = [URL.replace(".json", ".csv") + "?query=bogus", "https://127.0.0.1/resource/qwe1-rty2.json",
                 "https://data.boston.gov.example.org/resource/abcd-1234.csv", "http://data.ny.gov/resource/xyzz-qrst"]
        with patch.object(a, "discover", return_value=(set(), set())), patch.object(a, "ckan_candidates", return_value={}), \
                patch.object(a.catalog, "get", return_value={"provenance": "community"}) as read:
            result = a.collect([], links, [])
        read.assert_called_once_with("https://data.cambridgema.gov/api/views/abcd-1234")
        self.assertEqual(result["rejected"][0]["url"], URL)
        self.assertEqual(result["programs"], [])


if __name__ == "__main__":
    unittest.main()
