import unittest
from unittest.mock import patch

from shapely.geometry import box

if __package__:
    from . import bulk_city as city
else:
    import bulk_city as city


OWNER = "maps.phl.data"
TODAY = "2026-12-14"
BUILDING = {
    "id": "building",
    "state": "PA",
    "mappedPolygonCount": 1,
    "coordinates": (-75.16, 39.965),
    "annualWaterMgy": None,
    "peakOrAvgWaterMgd": None,
}
OUTLINE = box(-75.17, 39.96, -75.15, 39.97)


def feature(**kwargs):
    attrs = {
        "portfolio_manager_id": 3830317,
        "street_address": "401 North Broad",
        "data_year": 2023,
        "primary_prop_type_epa_calc": "Data Center",
        "water_use_all_kgal": 7947.6,
        "num_of_buildings": "1",
        "benchmarking_status": "Complied",
    }
    return {"attributes": attrs | kwargs, "geometry": {"x": -75.16, "y": 39.965}}


def release(year=2023, *rows):
    rows = list(rows) or [feature(data_year=year)]
    layer = {"fields": [{"name": name} for name in rows[0]["attributes"]]}
    mapping = city.infer(layer, str(year)) | {"units": "kgal", "releaseYear": str(year)}
    url = city.PHL + f"properties_reported_{year}/FeatureServer/0"
    src = {
        "url": url,
        "title": "Annual report",
        "publisher": "City of Philadelphia",
        "mapping": mapping,
        "date": "2026-01-01",
    }
    return src, "PA", rows


def match(releases, other=None, other_outline=None, confirm=None):
    sites = {"building": BUILDING}
    outlines = {"building": [OUTLINE]}
    if other:
        sites["tenant"] = other
    if other_outline:
        outlines["tenant"] = [other_outline]
    with (
        patch.object(city, "inventory", return_value=(sites, {}, outlines)),
        patch.object(city, "get", return_value={"features": confirm or [feature()]}) as fetched,
    ):
        result = city.match([BUILDING], releases, TODAY)
    return result, fetched


class MunicipalWaterTests(unittest.TestCase):
    def test_new_release_only_from_public_city_namespace(self):
        url = city.PHL + "Properties_Reported_2030/FeatureServer"
        item = {
            "title": "Properties_Reported_2030",
            "url": url,
            "type": "Feature Service",
            "owner": OWNER,
            "access": "public",
        }
        self.assertEqual(city.locate(OWNER, item), (url + "/0", "2030"))
        for override in [
            {"url": url + "?redirect"},
            {"url": "https://other.invalid/"},
            {"owner": "other"},
            {"access": "private"},
            {"title": "Properties_Reported_2031"},
        ]:
            self.assertIsNone(city.locate(OWNER, item | override))

    def test_unambiguous_kgal_only(self):
        names = list(feature()["attributes"])
        for altered in [
            names + ["ADDRESS"],
            names + ["WATERUSE_ALLWATERSOURCES_KGAL"],
            ["water_use_all_kgal_per_sqft" if "kgal" in k else k for k in names],
        ]:
            with self.assertRaises(ValueError):
                city.infer({"fields": [{"name": n} for n in altered]}, "2023")

    def test_newest_filing_and_independent_reread(self):
        result, fetched = match([release(2020), release(2023), release(2021)])
        self.assertEqual(result["matches"], {})
        self.assertEqual(len(result["claims"]), 1)
        claim = result["claims"][0]
        self.assertEqual(claim["metric"], "annualWaterMgy")
        self.assertEqual(claim["value"], 7.9476)
        self.assertIn("7,947,600 gallons", claim["basis"])
        self.assertEqual(claim["asOf"], "2023-12-31")
        self.assertIn("portfolio_manager_id%3D3830317+AND+data_year%3D2023", claim["source"]["url"])
        fetched.assert_called_once_with(claim["source"]["url"])

    def test_covered_tenant_or_conflicting_outline_blocks_building(self):
        tenant = dict(BUILDING, id="tenant", annualWaterMgy=1.7, mappedPolygonCount=0)
        for other, outline in [(tenant, None), (dict(tenant, coordinates=(-75.8, 39.1)), OUTLINE)]:
            result, fetched = match([release()], other, outline)
            fetched.assert_not_called()
            self.assertEqual(result["claims"], [])
            self.assertIn("building", result["matches"])

    def test_whole_building_never_credited_to_tenant(self):
        tenant = dict(BUILDING, id="tenant", mappedPolygonCount=0)
        inventory = ({"building": BUILDING, "tenant": tenant}, {}, {"building": [OUTLINE]})
        with (
            patch.object(city, "inventory", return_value=inventory),
            patch.object(city, "get", return_value={"features": [feature()]}),
        ):
            both = city.match([BUILDING, tenant], [release()], TODAY)
            only_tenant = city.match([tenant], [release()], TODAY)
        self.assertEqual([c["id"] for c in both["claims"]], ["building"])
        self.assertEqual(only_tenant["claims"], [])
        self.assertIn("whole building", only_tenant["matches"]["tenant"])
        self.assertEqual(only_tenant["matches"], both["matches"])

    def test_invalid_scope_or_period(self):
        for changes in [
            {"num_of_buildings": 2},
            {"data_year": 2024},
            {"benchmarking_status": "Ineligible"},
            {"water_use_all_kgal": -1},
            {"water_use_all_kgal": "nan"},
            {"num_of_buildings": None},
            {"primary_prop_type_epa_calc": "Office"},
            {"meteredareas_water": "Common spaces only"},
        ]:
            self.assertIsNone(city.prepare(release(2023, feature(**changes))[0], feature(**changes), None))
        self.assertIsNone(city.prepare(release()[0], feature(), "410 North Broad"))

    def test_duplicate_or_changed_filing_is_held(self):
        for releases, again in [
            ([release(), release()], None),
            ([release()], [feature(water_use_all_kgal=1)]),
            ([release()], [feature(), feature()]),
        ]:
            result, _ = match(releases, confirm=again)
            self.assertEqual(result["claims"], [])
            self.assertEqual(result["review"][0]["id"], "building")

    def test_incomplete_bulk_download_is_rejected(self):
        with (
            patch.object(city, "get", return_value={"features": [feature()], "exceededTransferLimit": True}),
            self.assertRaises(ValueError),
        ):
            city.features("https://example.invalid")


if __name__ == "__main__":
    unittest.main()
