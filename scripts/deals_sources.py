"""Recheck cited passages and discover locally attributable coverage in public news feeds."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from email.utils import parsedate_to_datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit
from xml.etree import ElementTree

from bs4 import BeautifulSoup
import pymupdf
import requests

if __package__:
    from . import deals_notices, deals_watch, deals_social
else:
    import deals_notices, deals_watch, deals_social

# Only the checked-in source list and constrained article paths supply destinations.
# Feed data can add a reading, never a measurement or a finding of compliance.
MANIFEST = Path(__file__).with_suffix(".json")
MFP = "www.mississippifreepress.org"
WVPE = "www.wvpe.org"
FEEDS = (
    f"https://{MFP}/tag/amazon/feed/",
    f"https://{MFP}/tag/data-centers/feed/",
    f"https://{WVPE}/tags/data-center.rss",
    f"https://{WVPE}/tags/new-carlisle.rss",
    f"https://{WVPE}/tags/amazon-data-center.rss",
)
HOSTS = {MFP, WVPE, "www.youtube.com", "bsky.app", "iedc.in.gov", "mississippi.org",
         "www.entergy.com", "news.microsoft.com", "dam.assets.ohio.gov",
         "cdn.openai.com", "frederickcountymd.gov"}
MAX_BYTES = 6_000_000


def download(url):
    ref = urlsplit(url)
    if ref.scheme != "https" or ref.netloc not in HOSTS or ref.fragment:
        raise ValueError("Unapproved publisher")
    with requests.get(url, timeout=(5, 15), allow_redirects=False, stream=True,
                      headers={"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io/)"}) as response:
        if response.status_code != 200:
            raise ValueError("Publisher unavailable")
        content = bytearray()
        for block in response.iter_content(32768):
            if len(content) + len(block) > MAX_BYTES:
                raise ValueError("Document too large")
            content.extend(block)
        return bytes(content)


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).replace("\u200b", "").split())


def fingerprint(text):
    return sha256(normalized(text).encode()).hexdigest()


def date_of(page):
    tag = page.find("meta", property="article:published_time")
    if tag and tag.get("content"):
        return date.fromisoformat(tag["content"][:10]).isoformat()


def verify(doc, raw):
    # Revisions are held until attribution, numbers and scope can be re-established.
    # Fingerprints cover complete relevant paragraphs or PDF pages, not keywords.
    url = doc["url"]
    day = doc["date"]
    if date.fromisoformat(day) > date.today():
        raise ValueError("Future publication")
    if "pages" in doc:
        if not raw.startswith(b"%PDF-"):
            raise ValueError("Expected PDF")
        with pymupdf.open(stream=raw, filetype="pdf") as pdf:
            if pdf.page_count > 200 or any(fingerprint(pdf[int(n)-1].get_text()) != expected
                                          for n,expected in doc["pages"].items()):
                raise ValueError("Revised PDF")
    elif "video" in doc:
        # The public oEmbed response authenticates the outlet and headline only.
        # Never infer a statement from footage or an auto-generated transcript.
        item = json.loads(raw)
        if (item.get("type") != "video" or item.get("provider_name") != "YouTube" or
                item.get("author_url") != doc["video"]["channel"] or
                fingerprint(item["title"]) != doc["video"]["headline"]):
            raise ValueError("Video title or channel changed")
    else:
        page = BeautifulSoup(raw.decode("utf-8"), "html.parser")
        if date_of(page) != day and not (urlsplit(url).netloc == "iedc.in.gov" and
                                         "/"+day.replace("-","/")+"/" in url):
            raise ValueError("Publication date changed")
        paragraphs = {fingerprint(p.get_text(" ", strip=True)) for p in page.find_all("p")}
        if not doc["passages"] or not set(doc["passages"]) <= paragraphs:
            raise ValueError("Revised passage")
    return [dict(row, date=day, url=url+("#page="+str(row["page"]) if "page" in row else ""))
            for row in doc["entries"]]


def check(doc):
    try:
        url = doc["url"]
        if "video" in doc:
            from urllib.parse import quote
            url = "https://www.youtube.com/oembed?url="+quote(url, safe="")+"&format=json"
        rows = verify(doc,download(url))
        for row in rows:
            row.pop("page", None)
        return rows
    except (requests.RequestException, ValueError, KeyError, IndexError, TypeError, RuntimeError) as exc:
        print("Unable to recheck",doc["entries"][0]["id"],type(exc).__name__,flush=True)
        return []


def leads(feed, xml):
    if re.search(br"<!DOCTYPE|<!ENTITY",xml,re.I):
        raise ValueError("Unexpected DTD")
    domain = urlsplit(feed).netloc
    if domain not in (WVPE,MFP):
        raise ValueError("Unexpected publisher")
    prefix = "/wvpe-news/[0-9]{4}-[0-9]{2}-[0-9]{2}/" if domain == WVPE else "/"
    for row in ElementTree.fromstring(xml).findall("channel/item")[:20]:
        url = row.findtext("link") or ""
        if not re.fullmatch("https://"+re.escape(domain)+prefix+r"[a-z0-9][a-z0-9-]{3,210}/?",url):
            continue
        title = normalized(row.findtext("title") or "")
        if not re.search(r"\b(?:Amazon|data cent(?:er|re)s?|datacenters?|AWS)\b",title,re.I):
            continue
        try:
            published = parsedate_to_datetime(row.findtext("pubDate") or "").date()
        except (TypeError, ValueError, OverflowError):
            continue
        if published <= date.today():
            yield url, title, published.isoformat()


def reading(url, headline, day, raw):
    """Match the original article to the feed, its dateline and a local subject."""
    dom = BeautifulSoup(raw.decode("utf-8"),"html.parser")
    article = dom.find("article")
    if not article or not dom.h1 or day != date_of(dom) or normalized(dom.h1.get_text(" ",strip=True)) != headline:
        return
    if not 12 <= len(headline) <= 170 or len(headline.split()) > 20 or re.search(r"[<>\x00-\x1f]",headline):
        return
    origin = urlsplit(url).netloc
    routes = [(MFP,"28089",r"Madison County|Canton|Ridgeland"), (MFP,"28065","Jefferson Davis County"),
              (WVPE,"18141",r"New Carlisle|St\. Joseph County|South Bend"), (WVPE,"18149","Starke County")]
    intro = " ".join(p.get_text(" ",strip=True) for p in article.find_all("p")[:6])
    if not re.search(r"\bdata\s*cent(?:er|re)s?\b", intro,re.I):
        return
    matches = [(key, label) for host,key,label in routes if host == origin and
               re.search(r"\b(?:"+label+r")\b", intro) and re.search(r"\b(?:"+label+r")\b", headline+" "+intro[:250])]
    if len(matches) != 1:
        return
    issue = next((key for key,pattern in [
        ("water","water|drainage|flood"), ("noise","noise|sound levels"), ("tax","tax|valuation"),
        ("jobs","jobs?|training|workforce|employment"), ("electricity","energy|power|grid|electricity")
    ] if re.search(r"\b(?:"+pattern+r")\b",headline,re.I)), "community")
    return dict(id="press-"+sha256(url.encode()).hexdigest()[:24],place=matches[0][0],
                project="Local reporting",source="Mississippi Free Press" if origin == MFP else "WVPE",
                date=day,medium="news",kind="account",topic=issue,value=None,unit=None,url=url,
                title=headline,locator="Headline and opening paragraphs",
                text="The publisher covers data center development in this area. Open the report for interviews and context.",
                limit="The headline reflects the publisher’s framing. It cannot establish an outcome on its own.")


def scan(feed):
    try:
        return list(leads(feed,download(feed)))
    except (requests.RequestException, ValueError, ElementTree.ParseError):
        print("Feed unavailable", feed, flush=True)
        return []


def follow(item):
    url, title, day = item
    try:
        return reading(url,title,day,download(url))
    except (requests.RequestException, ValueError):
        return None


def collect():
    docs = json.loads(MANIFEST.read_text())
    with ThreadPoolExecutor(max_workers=5) as pool:
        checked = [row for rows in pool.map(check,docs) for row in rows]
        assigned = {doc["url"] for doc in docs}
        leads_by_url = {item[0]:item for batch in pool.map(scan,FEEDS) for item in batch if item[0] not in assigned}
        new = [row for row in pool.map(follow,list(leads_by_url.values())[:24]) if row]
    print(len(checked),"passage-backed entries,",len(new),"discovered readings",flush=True)
    if not checked:
        raise ValueError("No verified source documents")
    return sorted(checked + new + deals_notices.collect() + deals_watch.collect() + deals_social.collect(), key=lambda r: r["id"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output",type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(collect(),ensure_ascii=False,allow_nan=False)+"\n")
