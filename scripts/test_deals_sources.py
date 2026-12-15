"""Offline tests for publisher checks, bounded discovery and evidence scope."""
import json
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

if __package__:
    from . import deals_sources as sources
else:
    import deals_sources as sources


DAY = "2024-03-01"
URL = "https://www.wvpe.org/wvpe-news/2024-03-01/data-center-jobs"
TITLE = "Amazon data center jobs in New Carlisle"
INTRO = "New Carlisle residents asked how many data center jobs would be local."
HTML = (f'<meta property="article:published_time" content="{DAY}T18:00:00-05:00">'
        f'<article><h1>{TITLE}</h1><p>{INTRO}</p></article>').encode()


class SourceTests(unittest.TestCase):
    def test_source_manifest(self):
        areas = json.loads((sources.MANIFEST.parents[1] / "src/shared/areas.json").read_text())["groups"]
        seen = set()
        for doc in json.loads(sources.MANIFEST.read_text()):
            url = urlsplit(doc["url"])
            self.assertEqual(url.scheme, "https")
            self.assertIn(url.netloc, sources.HOSTS)
            self.assertTrue(doc.get("passages") or doc.get("pages") or doc.get("video"))
            for row in doc["entries"]:
                self.assertNotIn(row["id"], seen)
                seen.add(row["id"])
                self.assertEqual(row["unit"] is None, row["value"] is None)
                self.assertNotIn("outcome", row)
                if "pages" in doc:
                    self.assertIn(str(row["page"]), doc["pages"])
                if row["place"] == "OH":
                    self.assertNotIn("site", row)
                    self.assertNotIn("deal", row)
                    self.assertIn("Licking", row["text"])
                else:
                    area = areas[row["place"]]
                    if "site" in row:
                        self.assertIn(row["site"], area["sites"])
                if row["kind"] == "plan":
                    self.assertEqual(row["stage"], "projected")
                    self.assertTrue(row["deal"])
                if row["medium"] in ("social", "video", "community"):
                    self.assertEqual(row["kind"], "account")
                    self.assertIsNone(row["value"])

    def test_checks_full_passage_and_publication_date(self):
        doc = dict(url=URL, date=DAY, passages=[sources.fingerprint(INTRO)], entries=[{"id": "jobs"}])
        self.assertEqual(sources.verify(doc, HTML), [{"id": "jobs", "date": DAY, "url": URL}])
        for old, new in [(b"jobs", b"trainees"), (b"2024-", b"2025-")]:
            with self.assertRaises(ValueError):
                sources.verify(doc, HTML.replace(old, new))

    def test_pdf_page_and_locator(self):
        with sources.pymupdf.open() as pdf:
            pdf.new_page().insert_text((75, 75), "A public meeting each year.")
            raw = pdf.tobytes()
        doc = dict(url=URL, date=DAY, pages={"1": sources.fingerprint("A public meeting each year.")},
                   entries=[dict(id="meeting", page=1)])
        with patch.object(sources, "download", return_value=raw):
            self.assertEqual(sources.check(doc), [{"id": "meeting", "date": DAY, "url": URL+"#page=1"}])
        doc["pages"]["1"] = sources.fingerprint("Two public meetings each year.")
        with self.assertRaises(ValueError):
            sources.verify(doc, raw)

    def test_video_is_bound_to_channel_and_headline(self):
        doc = dict(url="https://www.youtube.com/watch?v=abcdefghijkl", date=DAY,
                   video=dict(channel="studio", headline=sources.fingerprint(TITLE)), entries=[{"id": "tv"}])
        meta = dict(author_url="studio", title=TITLE, type="video", provider_name="YouTube")
        self.assertEqual(sources.verify(doc, json.dumps(meta))[0]["url"], doc["url"])
        for key in ("author_url", "title", "provider_name"):
            with self.assertRaises(ValueError):
                sources.verify(doc, json.dumps({**meta, key: "wrong"}))

    def test_only_follow_local_publisher_articles(self):
        urls = [URL, URL+"?next=evil", URL.replace("www.wvpe.org", "www.wvpe.org.example"),
                URL.replace("https:", "http:"), URL.replace("data-center-jobs", "../admin")]
        items = "".join(f"<item><link>{u}</link><title>{TITLE}</title>"
                        "<pubDate>Fri, 01 Mar 2024 18:00:00 GMT</pubDate></item>" for u in urls)
        xml = f"<rss><channel>{items}</channel></rss>".encode()
        self.assertEqual(list(sources.leads(URL, xml)), [(URL, TITLE, DAY)])
        with self.assertRaises(ValueError):
            list(sources.leads(URL, b"<!DOCTYPE rss>" + xml))
        with self.assertRaises(ValueError):
            sources.download("https://www.wvpe.org@localhost/path")

    def test_new_readings_never_become_measurements(self):
        row = sources.reading(URL, TITLE, DAY, HTML)
        self.assertEqual((row["place"], row["kind"], row["topic"]), ("18141", "account", "jobs"))
        self.assertIsNone(row["value"])
        self.assertNotIn("site", row)
        self.assertNotIn("deal", row)
        self.assertIsNone(sources.reading(URL, TITLE, DAY, HTML.replace(b"residents", b"and Starke County")))
        self.assertIsNone(sources.reading(URL, TITLE, DAY, HTML.replace(INTRO.encode(), b"An unrelated topic.")))
        self.assertIsNone(sources.reading(URL, TITLE+"!", DAY, HTML))
        self.assertIsNone(sources.reading(URL, TITLE, "2024-03-02", HTML))

    def test_publisher_failure_does_not_replay_manifest_rows(self):
        with patch.object(sources, "download", side_effect=sources.requests.Timeout):
            self.assertEqual(sources.check(dict(url=URL, entries=[{"id": "unavailable"}])), [])


if __name__ == "__main__":
    unittest.main()
