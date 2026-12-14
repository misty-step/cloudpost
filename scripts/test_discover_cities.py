import unittest
from datetime import date
from unittest.mock import patch

from shapely.geometry import box

if __package__:
    from . import discover_cities as cities
else:
    import discover_cities as cities

TODAY = date(2026, 12, 14)
CH2 = {
    "id": "98765",
    "data_year": "2023",
    "property_name": "CH2",
    "address": "1432 S. Clinton St",
    "zip_code": "60607",
    "primary_property_type": "Data Center",
    "of_buildings": "1",
    "reporting_status": "Submitted",
    "water_use_kgal": "1976.6",
    "electricity_use_kbtu": "3412",
}


def inventory():
    return (
        {"new-site": {"name": "Operator Chicago (CH2)", "mappedPolygonCount": 1}},
        {"new-site": {"zipcode": "60607"}},
        {("IL", "1432 S CLINTON ST"): ["new-site"]},
        [],
    )


def collect_rows(rows, confirmed):
    with (
        patch.object(cities, "release", return_value=TODAY),
        patch.object(cities, "download", side_effect=[rows, *confirmed]) as get,
    ):
        result = cities.process(cities.CHICAGO, inventory(), {}, TODAY)
    return result, get


class CityTests(unittest.TestCase):
    def test_previously_unknown_site_is_found_and_confirmed_once(self):
        result, get = collect_rows([CH2], [[CH2]])
        self.assertEqual(get.call_count, 2)
        self.assertIn("id=98765&data_year=2023", get.call_args.args[0])
        self.assertEqual(result["failures"], [])
        self.assertEqual(
            {r["metric"]: r["value"] for r in result["claims"]}, {cities.WATER: 1.9766, cities.POWER: 1}
        )
        for r in result["claims"]:
            self.assertIn("60607", r["identity"])
            self.assertEqual(r["asOf"], "2023-12-31")

    def test_missing_water_is_not_an_observed_zero(self):
        newer = dict(CH2, data_year="2024", water_use_kgal="", electricity_use_kbtu="6824")
        result, _ = collect_rows([CH2, newer], [[newer], [CH2]])
        self.assertEqual(
            {r["metric"]: r["asOf"] for r in result["claims"]},
            {cities.WATER: "2023-12-31", cities.POWER: "2024-12-31"},
        )

    def test_missing_changed_or_duplicate_confirmation_fails_closed(self):
        for confirmation in (
            [],
            [dict(CH2, water_use_kgal="1")],
            [CH2, CH2],
            [dict(CH2, address="Different Street")],
            [dict(CH2, data_year="2022")],
        ):
            with self.subTest(confirmation=confirmation):
                result, _ = collect_rows([CH2], [confirmation])
                self.assertEqual(result["claims"], [])
                self.assertEqual(len(result["failures"]), 1)

    def test_no_estimation_or_campus_allocation(self):
        for column, value in [
            ("of_buildings", "2"),
            ("primary_property_type", "Office"),
            ("reporting_status", "Exempt"),
            ("zip_code", "60609"),
            ("data_year", "2026"),
        ]:
            result, _ = collect_rows([dict(CH2, **{column: value})], [])
            self.assertFalse(result["claims"])
        row = {
            "primary_property_type": "Data Center",
            "number_of_buildings": "1",
            "report_year": "2024",
            "year_ending": "2024-12-31",
            "estimated_values_water": "No",
            "metered_areas_water": "Whole Property",
            "alert_water_meter_has_less": "Ok",
        }
        self.assertTrue(cities.eligible(cities.NYC, row, cities.WATER))
        self.assertFalse(cities.eligible(cities.NYC, dict(row, estimated_values_water="Yes"), cities.WATER))
        self.assertFalse(cities.eligible(cities.NYC, dict(row, metered_areas_water="Partial"), cities.WATER))

    def test_shared_street_cannot_assign_building_total_to_tenant(self):
        inv = inventory()
        inv[0]["tenant"] = {"name": "Other tenant"}
        inv[2]["IL", "1432 S CLINTON ST"].append("tenant")
        self.assertIsNone(cities.identify(cities.CHICAGO, CH2, inv)[1])
        inv[0]["new-site"]["name"] = "River Building"
        match = cities.identify(cities.CHICAGO, dict(CH2, property_name="River Building Exchange"), inv)
        self.assertEqual(match[0], "new-site")
        self.assertTrue(match[1])

    def test_city_point_must_be_inside_exactly_one_building(self):
        inv = inventory()
        polygon = box(-94.7, 39.2, -94.6, 39.3)
        inv[3].append(("new-site", polygon))
        row = {
            "x_coordinate": "39.25",
            "y_coordinate": "-94.65",
            "building_address": "123 Main St",
            "building_name": "Test data center",
        }
        self.assertEqual(cities.identify(cities.KANSAS, row, inv)[0], "new-site")
        self.assertIsNone(cities.identify(cities.KANSAS, dict(row, x_coordinate="39.31"), inv))
        inv[3].append(("other", polygon))
        self.assertIsNone(cities.identify(cities.KANSAS, row, inv))

    def test_san_jose_requires_independent_full_federal_address(self):
        inv = inventory()
        inv[0]["new-site"]["state"] = "CA"
        inv[1]["new-site"] = {
            "streetAddress": "250 Stockton St",
            "zipcode": "95126",
            "registryMetadata": {"epaRegistryId": "110071190129"},
        }
        row = {"STREET": "250 Stockton Avenue", "ZIP CODE": "95126"}
        permit = {
            "EPASystem": "FRS",
            "SourceID": "110071190129",
            "FacilityStreet": "250 STOCKTON AVE",
            "FacilityCity": "SAN JOSE",
            "FacilityState": "CA",
            "FacilityZip": "95126",
        }
        data = {"Results": {"RegistryID": "110071190129", "Permits": [permit]}}
        with patch.object(cities, "download", return_value=data):
            self.assertTrue(cities.san_jose_identity(row, inv)[1])
            permit["FacilityStreet"] = "250 Stockton St"
            self.assertIsNone(cities.san_jose_identity(row, inv)[1])

    def test_changed_units_stop_publication(self):
        metadata = {"id": cities.LA.dataset, "columns": [{"fieldName": "water_use", "name": "Water (gal)"}]}
        with patch.object(cities, "download", return_value=metadata), self.assertRaises(ValueError):
            cities.release(cities.LA, TODAY)
