"""Source changes must not silently turn an application into performance."""
import unittest
from hashlib import sha256
from unittest.mock import patch
import deals_northeast as ne
import deals_programs as programs


class SourceChecks(unittest.TestCase):
    def test_meeting_requires_its_own_decision(self):
        fixture = {u:" ".join(terms).encode() for u,terms in ne.ARTICLES.items()}
        fixture.update({ne.ME:b"terms",ne.RI:b"application"})
        with patch.dict(ne.DIGESTS,{u:sha256(fixture[u]).hexdigest() for u in ne.DIGESTS}):
            rows=list(ne.collect(fixture.get))
            self.assertEqual([r.get("stage") for r in rows],["projected","projected",None,"historical"])
            self.assertTrue(all("outcome" not in r for r in rows))
            self.assertEqual(rows[-1]["references"],[ne.VOTE])
            fixture[ne.VOTE]=b"No decision"
            fixture[ne.NH]=fixture[ne.NH].replace(b"15 megawatts",b"25 megawatts")
            self.assertEqual([r["place"] for r in ne.collect(fixture.get)],["RI"])
            fixture[ne.RI]=b"changed"
            self.assertEqual(list(ne.collect(fixture.get)),[])

    def test_collective_jobs_only(self):
        text=("December 12, 2025 Qualified Data Centers Jobs Creation Report the co-located businesses, "
              "and the contractors collectively at least 1,000 data center industry jobs reported and verified "
              "that as of December 1, 2025, a total of 2,972 have been created since January 1, 2016 "
              "Treasury has confirmed extended through December 31, 2050")
        rows=programs.michigan(text)
        self.assertEqual([(r["scope"],r["value"]) for r in rows],[("program",1000),("program",2972)])
        with self.assertRaises(ValueError):
            programs.michigan(text.replace("2,972","972"))

    def test_no_outcomes_from_washington_reports(self):
        text=("Data Centers in Urban Counties Six beneficiaries reported a total of 13 jobs in 2023 "
              "Eight beneficiaries reported 40 jobs in 2024 cumulative total is 53 new jobs "
              "Department of Revenue has not verified job numbers estimated $4.1 million in fiscal year 2023 "
              "$10.3 and $13.4 million in fiscal years 2024 and 2025 "
              "In 2026, estimated savings are expected to be about $14.6 million")
        self.assertTrue(all(r["kind"]=="reported" and "outcome" not in r for r in programs.washington(text)))
        with self.assertRaises(ValueError):
            programs.washington(text.replace("not verified","verified"))
