import json
import unittest
from unittest.mock import patch

if __package__:
    from . import bulk_catalog as c
else:
    import bulk_catalog as c

COLUMNS = [
    ("Data Year","audit_year"), ("Address","street"), ("Reporting ID","building"),
    ("Water Use (All Water Sources) (kgal)","quantity"),
    ("Primary Property Type - Self Selected","use"), ("Buildings Included Count","num"),
    ("Latitude","lat"), ("Longitude","lng"), ("Compliance Status","status"),
]
ROW = dict(audit_year="2024",street="300 Bent Street",building="B1558",quantity="78.9",
           use="Data Center",num="1",status="Compliant",lat="42.3674",lng="-71.0867")
SOURCE = dict(url="https://data.cambridgema.gov/resource/72g6-j7aq.json",
              date="2026-01-05",title="City declarations",publisher="City",mapping=c.infer(COLUMNS))


class CatalogTests(unittest.TestCase):
    def test_unseen_headers_and_units(self):
        self.assertEqual(c.prepare(ROW,SOURCE)["gallons"],78900)
        for label, expected in [("Total Water Use (gal)",78.9),("Water consumption (million gallons)",78900000)]:
            columns = COLUMNS[:3] + [(label,"quantity")] + COLUMNS[4:]
            data = c.prepare(ROW, dict(SOURCE, mapping=c.infer(columns)))
            self.assertEqual(float(data["gallons"]), expected)
        self.assertIsNone(c.infer(COLUMNS+[("Water use (gal)","alternate")]))
        for label in ("Water Use Intensity (gal/ft²)", "Indoor water use (kgal)", "Water use (MG)",
                      "Water use", "Water cost (USD)", "Annual avoided water use (gallons)"):
            self.assertIsNone(c.infer(COLUMNS[:3]+[(label,"quantity")]+COLUMNS[4:]))

    def test_partial_period_cannot_qualify_as_an_annual_record(self):
        for label in ("Month", "Billing Period", "Quarter", "Water reading date"):
            self.assertIsNone(c.infer(COLUMNS + [(label, "date_field")]))
        self.assertIsNone(c.infer([("Year","yr")] + COLUMNS[1:]))
        self.assertIsNotNone(c.infer(COLUMNS + [("Office - Weekly Operating Hours", "office")]))
        alert="alert_individual_monthly_meter"
        self.assertIsNotNone(c.infer(COLUMNS + [("Alert - Individual monthly meter entry",alert)]))
        self.assertIsNone(c.prepare(ROW | {alert:"Flagged"},SOURCE))
        self.assertTrue(c.prepare(ROW | {alert:"Ok"},SOURCE))

    def test_catalog_outage_is_not_a_full_comparison(self):
        with patch.object(c,"find",side_effect=OSError("offline")):
            result=c.collect([dict(id="peeringdb-519-lumen-boston", coordinates=[-71.086779,42.367691])])
        self.assertFalse(result["checked"])
        self.assertTrue(result["failures"])

    def test_campus_boundary_cannot_establish_a_unique_building(self):
        target = dict(id="im3-nc-caldwell-county-2", coordinates=[-81.54,35.9])
        feature=next(f for f in json.loads((c.DATA / "footprints-us.json").read_text())["features"]
                     if f["properties"]["facilityId"]==target["id"] and f["properties"]["zoneKind"]=="campus")
        pt=c.shape(feature["geometry"]).representative_point()
        target["coordinates"]=[pt.x,pt.y]
        row=dict(ROW,street="123 Example Street",lat=str(pt.y),lng=str(pt.x))
        with patch.object(c,"get",return_value=[row]) as reread:
            result=c.match([target],[(SOURCE,[row])])
            self.assertEqual(result["checked"][target["id"]]["candidates"],0)
            reread.assert_not_called()

    def test_incomplete_buildings_and_bad_readings(self):
        for change in [dict(quantity="0"),dict(quantity="-1"),dict(quantity="N/A"),dict(use="Office"),
                       dict(audit_year="2024-04-30"),dict(audit_year="2026"),dict(num="2"),
                       dict(status="Non-Compliant"),dict(building="")]:
            self.assertIsNone(c.prepare(dict(ROW,**change),SOURCE))
        self.assertIsNone(c.infer(COLUMNS[:4]+[("Property type", "x where True")]+COLUMNS[5:]))

    def test_search_leads_reconstruct_only_valid_portal_ids(self):
        self.assertEqual(c.locator("https://data.cambridgema.gov/dataset/new/72g6-j7aq"),("data.cambridgema.gov","72g6-j7aq"))
        for url in ("https://www.ecfr.gov/part-1039", "https://www.portland.gov/open-data",
                    "https://www.deq.virginia.gov/news-info"):
            self.assertIsNone(c.locator(url))
        for root in ("https://data.cambridgema.gov.evil.example", "https://user@data.gov", "https://127.0.0.1",
                     "http://data.city.gov","https://data.gov:9001"):
            self.assertIsNone(c.locator(root+"/resource/72g6-j7aq.json"))

    def test_new_official_release_is_discovered_mapped_read_and_rechecked(self):
        data=dict(id="aaaa-bbbb",provenance="official",columns_name=[a for a,b in COLUMNS],
                  columns_field_name=[b for a,b in COLUMNS])
        response=dict(results=[dict(metadata=dict(domain="data.cambridgema.gov"),resource=data)])
        meta=dict(id="aaaa-bbbb",viewType="tabular",provenance="official",rowsUpdatedAt=1767225600,
                  name="Water and energy", columns=[dict(name=a,fieldName=b) for a,b in COLUMNS])
        target=dict(id="peeringdb-519-lumen-boston", coordinates=[-71.086779,42.367691])
        with patch.object(c,"get", side_effect=[response,meta,[ROW],[ROW]]) as read:
            found,_=c.find("water")
            src,rows=c.read(found.pop(),"2026-12-14")
            result=c.match([target], [(src,rows)])
            self.assertEqual(result["claims"][0]["value"],.0789)
            self.assertEqual(read.call_args.args[0],"https://data.cambridgema.gov/resource/aaaa-bbbb.json?building=B1558&audit_year=2024")
        with patch.object(c,"get",return_value=[dict(ROW,quantity="5")]):
            changed=c.match([target], [(src,rows)])
            self.assertEqual(changed["claims"],[])
            self.assertTrue(changed["failures"])

    def test_rows_omitted_from_a_matched_table_are_accounted_for(self):
        sites=[dict(id="peeringdb-519-lumen-boston",coordinates=[-71.086779,42.367691]),
               dict(id="im3-mo-platte-county",coordinates=[-94.673472,39.295658])]
        matched=c.match(sites,[(SOURCE,[])])
        self.assertEqual(set(matched["checked"]),{r["id"] for r in sites})
        self.assertEqual(matched["review"],[])
        self.assertEqual(matched["claims"],[])

    def test_unofficial_or_non_tabular_release_is_never_queried(self):
        with patch.object(c,"get",return_value=dict(id="abcd-efgh",provenance="community",viewType="tabular")) as read:
            self.assertEqual(c.read(("data.example.gov","abcd-efgh"),"2026-12-14"),(None,[]))
            read.assert_called_once()
