"""Discover state reports independently of the versioned award-table adapters."""

from datetime import datetime, timezone
from html.parser import HTMLParser
import json
import re
from urllib.parse import urljoin

import pymupdf
import requests

INDEX = {
    "IA": "https://opportunityiowa.gov/about/iowa-economic-development-authority/plans-reports",
    "IL": "https://dceo.illinois.gov/aboutdceo/reportsrequiredbystatute.html",
}
MODEL = (r"https://dceo\.illinois\.gov/content/soi/dceo/en/aboutdceo/reportsrequiredbystatute/"
         r"jcr:content/[a-zA-Z0-9_/]+/list\.model\.json")
DOCUMENT = {
    "IA": r"https://opportunityiowa\.gov/media/[0-9]+/download(?:\?inline=?)?",
    "IL": (r"https://dceo\.illinois\.gov/content/dam/soi/en/web/dceo/aboutdceo/"
           r"reportsrequiredbystatute/[a-zA-Z0-9_-]+\.pdf"),
}
TITLE = {
    "IA": (r"FY\s*(20\d\d) Iowa Economic Development Authority Annual Report"
           r"(?: \([0-9.]+ [KM]B\))?(?: Archived)?(?: \.pdf)?"),
    "IL": r"Data Center Investment Report (20\d\d)(?: - Updated)?",
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def get(url):
    # Only the two fixed index URLs and issuer-specific, validated paths.
    limit = 12_000_000 if re.fullmatch(DOCUMENT["IA"], url) or url.endswith(".pdf") else 2_000_000
    with requests.get(url, stream=True, allow_redirects=False, timeout=(8, 25)) as response:
        require(response.status_code == 200, f"State report HTTP {response.status_code}")
        raw = bytearray()
        for part in response.iter_content(65536):
            raw.extend(part)
            require(len(raw) <= limit, "Oversize state publication")
    return bytes(raw)


class Listings(HTMLParser):
    def __init__(self):
        super().__init__()
        self.href = None
        self.links = []
        self.feeds = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("data-api-url"):
            self.feeds.append(attrs["data-api-url"])
        if tag == "a":
            self.href = attrs.get("href")
            self.parts = []

    def handle_data(self, data):
        if self.href:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self.href:
            self.links.append((" ".join(" ".join(self.parts).split()), self.href))
            self.href = None


def discover(state, load):
    index = INDEX[state]
    page = Listings()
    page.feed(load(index).decode("utf-8"))
    links = page.links
    if state == "IL":
        # DCEO renders the statutory list from a public JSON asset feed.
        feeds = [urljoin(index, path) for path in page.feeds]
        models = [url for url in feeds if re.fullmatch(MODEL, url)]
        require(len(models) == 1, "Expected one Illinois statutory reports feed")
        assets = json.loads(load(models[0]))["filterItems"]
        links = [(a["title"], a["url"]) for a in assets if a.get("mimeType") == "pdf"]
    found = {}
    for title, href in links:
        match = re.fullmatch(TITLE[state], title, re.I)
        if not match:
            continue
        year = int(match[1])
        url = urljoin(index, href)
        require(re.fullmatch(DOCUMENT[state], url), f"Unexpected {state} report URL")
        require(2020 <= year <= datetime.now(timezone.utc).year, "Invalid report year")
        require(found.get(year, url) == url, f"Ambiguous {state} {year} report edition")
        found[year] = url
    require(found, f"No {state} reports found")
    return found


def verify(state, year, url, raw):
    require(re.fullmatch(DOCUMENT[state], url), "Unexpected report host or path")
    require(raw.startswith(b"%PDF-"), "Report is not a PDF")
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        require(not doc.needs_pass and 1 <= len(doc) <= 250, "Unexpected report structure")
        pages = [" ".join(p.get_text().split()) for p in doc]
    body = " ".join(pages)
    row = dict(id=f"state-report-{state.lower()}-{year}", place=state, medium="government",
               kind="context", topic="investment", value=None, unit=None)
    if state == "IA":
        require(re.search(rf"IEDA FY\s*{year} ANNUAL REPORT", body, re.I) and
                "High Quality Jobs" in body, "Missing IEDA year or program")
        section = "COMPLIANCE CUMULATIVE DATA BY STATUS"
        period = f"June 30, {year}"
        page = next((i for i, p in enumerate(pages, 1) if section in p and period in p), None)
        require(page, "Missing dated Iowa compliance section")
        row.update(source="Iowa Economic Development Authority", date=f"{year}-06-30",
                   project="Iowa incentive compliance reports",
                   title=f"Iowa award status through June {year}",
                   text="Iowa groups incentive contracts by status, including successful closures and ongoing obligations.",
                   limit="This statewide table spans industries. It cannot establish an individual data center’s performance.",
                   locator=f"FY {year} · PDF p. {page} · Compliance cumulative data by status")
        if f"FY{year-1} ANNUAL REPORT" in pages[page-1]:
            row["limit"] += " The running header shows the prior fiscal year. The table cutoff matches the index."
    else:
        require(f"Data Center Investment Program {year} Annual Report" in pages[0]
                and "Illinois Department of Commerce and Economic Opportunity" in body.replace(" & ", " and ")
                and f"December 31, {year}" in body, "Missing DCEO title, issuer or year")
        period = f"Calendar Year {year}" if year == 2020 else f"As of 12/31/{year}"
        page = next((i for i, p in enumerate(pages, 1)
                     if period in p and "Program Metric Category" in p), None)
        require(page, "Missing dated Illinois program summary")
        row.update(source="Illinois DCEO", date=f"{year}-12-31",
                   project="Illinois Data Center Investment Program",
                   title=f"Illinois data center incentives through {year}",
                   text="Illinois publishes a statewide summary of applications to its data center investment program.",
                   limit="Program applications and approvals cannot establish spending or jobs delivered at any project.",
                   locator=f"{year} annual report · PDF p. {page} · Program Metric Category")
        # Only promote a number when the named columns appear in the dated summary.
        amounts = re.findall(re.escape(period) + r" Applications Received (\d+) Applications Approved (\d+)\b",
                             pages[page-1])
        if len(amounts) == 1:
            received, approved = map(int, amounts[0])
            require(0 <= approved <= received, "Inconsistent application counts")
            row.update(value=approved, unit="applications",
                       title=f"{approved} Illinois incentive applications approved by the end of {year}",
                       text=f"The {year} program summary lists {received} applications received and {approved} approved.")
    row["url"] = f"{url}#page={page}"
    return row


def collect(load=get):
    records = []
    for state in INDEX:
        try:
            reports = discover(state, load)
        except (requests.RequestException, ValueError, KeyError, TypeError, RuntimeError) as exc:
            print("Report index unavailable", state, type(exc).__name__)
            continue
        for year, url in sorted(reports.items(), reverse=True):
            try:
                records.append(verify(state, year, url, load(url)))
            except (requests.RequestException, ValueError, KeyError, TypeError, RuntimeError) as exc:
                print("Unable to verify annual report", state, year, type(exc).__name__)
    print(len(records), "annual report summaries")
    return records
