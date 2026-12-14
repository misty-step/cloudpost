import unittest
from datetime import date
from unittest.mock import patch

if __package__:
    from . import discover_agreement as agreement
else:
    import discover_agreement as agreement


CITY = (
    "Project Skyway refers to an area encompassing approximately 482 acres in the City of Pine Island and Pine Island Township. "
    "Ryan Companies Google Water Usage Last updated 6/30/2026 "
    "It is estimated that the campus would use a maximum of 321,000 gallons per day or less once the entire project area is built out. "
    "The city uses 110,000,000 gallons per year."
)
PROJECT = (
    "FAQs - Project Skyway Pine Island Ryan Companies Google has been announced as the tenant for the first data center. "
    "The initial phase is anticipated to be less than 15% of the total 321,000 gallons per day for the overall development (according to the adopted AUAR)."
)


class SkywayTests(unittest.TestCase):
    def test_full_buildout_only(self):
        self.assertEqual(agreement.forecast(CITY, PROJECT), (321000, date(2026, 6, 30)))
        with patch.object(agreement, "read", side_effect=[CITY, PROJECT]):
            result = agreement.collect()
        self.assertFalse(result["review"] or result["failures"])
        (claim,) = result["claims"]
        self.assertEqual(claim["value"], 0.321)
        self.assertTrue(claim["projection"])
        self.assertEqual(claim["source"]["url"], agreement.CITY)
        self.assertIn("first phase", claim["basis"])

    def test_conflict_or_missing_evidence(self):
        for wrong_city, wrong_project in [
            (CITY.replace("per day", "per year"), PROJECT),
            (CITY.replace("entire project area", "first phase"), PROJECT),
            (CITY, PROJECT.replace("321,000", "320,000")),
            (CITY, PROJECT.replace("Pine Island", "Other")),
            (CITY.replace("482", "180"), PROJECT),
            (CITY + CITY, PROJECT),
            (CITY, PROJECT + PROJECT),
        ]:
            with self.assertRaises(ValueError):
                agreement.forecast(wrong_city, wrong_project)

    def test_no_building_inherits_campus_estimate(self):
        with (
            patch.object(
                agreement.json,
                "loads",
                side_effect=[
                    [
                        {
                            "id": agreement.SITE,
                            "state": "MN",
                            "county": "Goodhue County",
                            "name": "Project Skyway",
                            "operator": "GOOGLE",
                        }
                    ],
                    {"features": [{"properties": {"facilityId": agreement.SITE, "zoneKind": "building"}}]},
                ],
            ),
            self.assertRaises(agreement.r.ReviewNeeded),
        ):
            agreement.verify()

    def test_service_outage_is_retryable(self):
        with patch.object(agreement, "read", side_effect=OSError("HTTP 503")):
            result = agreement.collect()
        self.assertFalse(result["claims"] or result["review"])
        self.assertTrue(result["failures"])
