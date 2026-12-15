import unittest

from local_history import listing, policy
from local_publish import merge, search_update, valid
from local_discovery import assignments, links, outstanding
from local_official import domain, parse_page


class LocalPublicationTests(unittest.TestCase):
    def test_full_search_and_nightly_rotation(self):
        groups = {str(i):{"name":str(i),"state":"VA","sites":[1] if i<444 else []} for i in range(3145)}
        self.assertEqual(len(set(k for k,_ in assignments(groups, 123, True))),444)
        first = list(assignments(groups,123,False))
        second = list(assignments(groups,124,False))
        self.assertEqual(len(first),460)
        self.assertEqual(sum(bool(groups[k]["sites"]) for k,_ in first),444)
        self.assertNotEqual(first[16][0],second[16][0])
        self.assertNotEqual(dict(first)["0"],dict(second)["0"])
        self.assertEqual(len(set(k for d in range(169) for k,_ in assignments(groups,d,False))),3145)

    def test_deferred_searches_only(self):
        groups = {k:{"name":k,"state":"VA"} for k in ("a","b","c","d")}
        state = {k:{"search":{"web":s,"day":"2026-01-01"}} for k,s in
                 zip(groups, ["deferred","found","no-match","limited"])}
        self.assertEqual([k for k,_ in outstanding(groups,state,1)],["a","d"])

    def test_daily_sitemap_checks_do_not_starve_deferred_searches(self):
        groups = {str(i):{"name":str(i), "state":"VA"} for i in range(444)}
        coverage = {k:{"search":{"web":"limited", "day":"2026-01-01"}} for k in groups}
        searched = set()
        for n in [2,3,4]:
            day = f"2026-01-0{n}"
            batch = list(outstanding(groups, coverage, n))
            self.assertEqual(len(batch), 190)
            for key,_ in batch:
                searched.add(key)
                coverage[key]["search"] = search_update(coverage[key]["search"], {"status":"found"}, 1, day)
                self.assertNotIn("pendingSince", coverage[key]["search"])
            for row in coverage.values():
                row["search"] = search_update(row["search"], {"status":"deferred"}, 2, day)
                self.assertEqual(row["search"]["day"], day)
        self.assertEqual(searched, set(groups))

    def test_named_commitment_and_report(self):
        def rows(text):
            doc = "<title>Data center development</title><p>"+text+"</p>"
            return parse_page("test","https://example.gov/meeting",doc)
        plan = "In 2023, Example Corp pledged to create 230 permanent jobs at its North Fork data center."
        report = "On 2025-01-25, Example Corp reported creating 150 permanent positions at the North Fork data center."
        self.assertEqual(rows(plan)[0]["title"], rows(report)[0]["title"])
        self.assertEqual(rows(plan)[0]["kind"],"projection")
        self.assertEqual(rows(report)[0]["kind"],"reported")
        self.assertEqual(rows(report)[0]["value"],150)
        for bad in ["indirect", "construction", "up to 500", "full-time equivalent", "seasonal"]:
            self.assertFalse(rows(plan.replace("permanent",bad)))
        for bad in ["not pledged", "proposed", "may have pledged"]:
            self.assertFalse(rows(plan.replace("pledged",bad)))
        self.assertFalse(rows(report.replace("2025-01-25","2035-02-31")))
        self.assertFalse(rows(report.replace("North Fork ","")))

    def test_origin(self):
        for url in ["http://test.gov/", "https://test.gov.evil/", "https://x@test.gov/", "https://test.gov:8080"]:
            self.assertFalse(domain(url))
        self.assertEqual(links('data: {"result":{"content":[{"text":"URL: https://a.gov/doc"}]}}'),["https://a.gov/doc"])

    def test_source_conflict_and_history(self):
        text = ("<h1>Data centers</h1><p>In fiscal year 2025, data centers generated $1.2 billion in "
                "real and personal property tax revenue, representing 39% of the county’s overall budget.</p>")
        def read(t):
            return parse_page("a","https://a.gov/1",t)
        x = read(text)[0]
        self.assertEqual(x["value"],1200)
        self.assertTrue(valid(x,{"a":{}},{"a":["a.gov"]},"2026-11-30"))
        self.assertFalse(valid(dict(x,value=float("nan")),{"a":{}},{"a":["a.gov"]},"2026-11-30"))
        self.assertEqual(read(text.replace("generated","could generate")),[])
        self.assertEqual(read(text.replace("billion","dollars")),[])
        self.assertFalse(read("<h1>Data centers</h1><p>Noise ordinance</p>"))
        self.assertEqual(read("<h1>Data centers</h1><p>Noise from data centers</p>")[0]["kind"],"reference")
        saved, conflicts = merge([x],[dict(x,value=1800)],"2026-01-01")
        self.assertEqual([x],saved)
        self.assertEqual(len(conflicts),1)
        self.assertEqual(merge([x], [], "2026-12-01")[0],[x])
        self.assertEqual(merge([], [x,x],"2026-12-01")[0],[dict(x,checked="2026-12-01")])

    def test_registry_never_means_opening(self):
        r = dict(country="US",state="VA",status="ok",id=33,city="Reston",longitude=-77,latitude=39,
                 created="2018-09-12",updated="2025-01-01")
        site = dict(state="VA",city="Reston",coordinates=[-77,39],id="abc",name="Example")
        self.assertEqual(listing(r,site,"place",33)["kind"],"registry")
        for bad in [dict(r,state="MD"),dict(r,city="Richmond"),dict(r,id=44),dict(r,longitude=-76)]:
            self.assertIsNone(listing(bad,site,"place",33))

    def test_noise_record_requires_two_matching_fields_and_date(self):
        r = dict(jurisdiction="Test",date_enacted_iso="2025-02-02",date_enacted_uncertainty="exact",
                 has_verify_tags="False",enacted_status="expired",sectors='["data_center"]',
                 trigger_categories='["noise"]',trigger="noise concerns",moratorium_id="x")
        section = "Test\n`2025-02-02` (exact)\n**Sectors:** data center\n**Record ID:** `x`\n**What prompted it:** noise concerns"
        self.assertEqual(len(policy(r, section,"a","test")),2)
        self.assertEqual(len(policy(dict(r,trigger="water"),section,"a","test")),1)
        self.assertFalse(policy(dict(r,has_verify_tags="True"),section,"a","test"))
        self.assertFalse(policy(r,section,None,"test"))
