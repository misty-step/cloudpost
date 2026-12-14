"""Check independent table and geography matches with synthetic examples."""
import unittest

if __package__:
    from . import local_texas as t
else:
    import local_texas as t


class Abatements(unittest.TestCase):
    def setUp(self):
        self.groups = {"48085": {"name": "Collin County", "state": "TX"}}
        common = {t.CAD: "Collin CAD", t.UNIT: "Allen City", t.ZONE: "Zone 4",
                  "Record ID": "000001234", "Abatement Status": "Active"}
        self.summary = {**common, "Property Owner(s) Name": "Example Inc"}
        self.details = {**common, t.OWNER: "Example Inc", "NAICS Code": "518210",
                        t.SIGNED: "1/7/2022", t.START: "01/01/2023", t.END: "12/31/2032",
                        "Taxing Unit Name": "Allen City", "Taxing Unit Type": "Lead Taxing unit",
                        "Year 1 Abatement": "25%"}

    def observations(self, parts):
        return list(t.agreements([self.summary], parts, self.groups))

    def test_sector_evidence_keeps_its_broader_scope(self):
        row, = self.observations([self.details])
        self.assertEqual((row["place"], row["date"], row["kind"]), ("48085", "2022-01-07", "registry"))
        self.assertIn("Hosting industry", row["title"])
        self.assertIn("25%", row["text"])
        self.assertIn("cannot establish a data center", row["text"])

    def test_different_schedules_are_not_summed(self):
        self.summary[t.ZONE] = self.details[t.ZONE] = "Example Data Center"
        row, = self.observations([self.details, {**self.details, "Year 1 Abatement": "100%"}])
        self.assertIn("Data center", row["title"])
        self.assertIn("vary", row["text"])
        self.assertNotIn("%", row["text"])

    def test_no_agreement_when_owner_or_dates_disagree(self):
        for col, value in [(t.OWNER, "Other"), (t.CAD, "Other CAD"), (t.SIGNED, "1/1/1900"),
                           (t.END, "n/a"), ("NAICS Code", "5415"), ("Year 1 Abatement", "125%")]:
            self.assertEqual(self.observations([{**self.details, col: value}]), [])


class Registrations(unittest.TestCase):
    def setUp(self):
        self.data = {"DC111222": ("Example Campus", "2024-01-01", {"example corp"})}
        self.site = {"id": "one", "coords_precision": "site", "lat": 33, "lon": -96.6,
                     "county": "Collin", "name": "Example Campus", "documents": [{"url": t.REGISTER}],
                     "incentives": [{"body": "Texas Comptroller", "date": "2024-01-01",
                                     "terms": "State registration DC111222"}]}

    def observations(self, sites):
        return list(t.registrations(self.data, sites, lambda r: "48085" if r["jurisdiction"] == "Collin County" else None))

    def test_verify_county_identity_and_effective_date(self):
        row, = self.observations([self.site])
        self.assertIn("state omits addresses", row["text"])
        self.assertEqual(row["url"], t.REGISTER)
        self.assertEqual(self.observations([self.site, dict(self.site, id="two")]), [])
        for key, value in [("county", "Other"), ("name", "Other"), ("coords_precision", "area")]:
            self.assertEqual(self.observations([{**self.site, key: value}]), [])
        self.site["incentives"][0]["date"] = "2025-01-01"
        self.assertEqual(self.observations([self.site]), [])

    def test_registration_numbers_agree_for_all_three_roles(self):
        headings = ["Data Center", "Effective Date", "Owner Name", "Owner Registration Number",
                    "Occupant Name", "Occupant Registration Number", "Operator Name",
                    "Operator Registration Number", "Exemption End Date"]
        values = ["Example Campus", "1/1/2024", "Example Corp", "DC111222-OW1",
                  "Example Corp", "DC111222-OC1", "Example Corp", "DC111222-OP1", ""]
        html = "<table><thead>" + "".join(f"<th>{x}</th>" for x in headings) + "</thead><tbody><tr>"
        html += "".join(f"<td>{v}</td>" for v in values) + "</tr></tbody></table>"
        self.assertEqual(t.registered(html), self.data)
        self.assertEqual(t.registered(html.replace("DC111222-OP1", "DC999111-OP1")), {})
        self.assertEqual(t.registered(html + html), {})


if __name__ == "__main__":
    unittest.main()
