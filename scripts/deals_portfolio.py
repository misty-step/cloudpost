"""Operator statements are plans and self-reports, never independent findings."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal
from hashlib import sha256
import json
import re

from bs4 import BeautifulSoup
import pymupdf
import requests

if __package__:
    from .local_events import DATA, STATES, META, body, clean, meta_places, require
else:
    from local_events import DATA, STATES, META, body, clean, meta_places, require

DIRECTORY = META + "us-locations/"
STUDIES = "https://datacenters.google/discover-more/latest-news/?media-type=report&topic=economic-growth"
GOAL = ("https://blog.google/company-news/outreach-and-initiatives/sustainability/"
        "our-third-decade-climate-action-realizing-carbon-free-future/")
REPORT = re.compile(r"https://www\.gstatic\.com/marketing-cms/[a-f0-9]{2}/[a-f0-9]{2}/[a-f0-9]{28}/"
                    r"2024-impact-study-([a-z-]+)\.pdf")
AMAZON = "https://www.aboutamazon.com/news/"
# Each digest covers the first four content blocks. The original metadata
# date alone cannot catch later revisions like Louisiana's larger forecast.
ANNOUNCEMENTS = {
    "aws/aws-investment-georgia-ai-cloud-infrastructure": (
        "aeb3d60213e5e13c561615c370b221ae7cc64ef23efb950ad40668c8d277c577",
        "2025-01-07", "GA", "Georgia", 11, "an estimated", 550, "at least"),
    "aws/aws-investment-north-carolina-ai-cloud-infrastructure": (
        "b8ccabbcb3a336fffbe346dab740dbfa71c9077b135f1c850a9329f47976e936",
        "2025-06-04", "37153", "Richmond County, North Carolina", 10, "an estimated", 500, "at least"),
    "aws/amazon-pennsylvania-investment-cloud-infrastructure-ai-innovation": (
        "a327ccea0b3babf6f7a013f66519d60155ea9913d3f046fbc3e1011e1e632e8a",
        "2025-06-09", "PA", "Pennsylvania", 20, "at least", 1250, "at least"),
    "company-news/amazon-25-billion-mississippi-data-centers": (
        "88e7be2a86f42c9ec508f51a202d84c17e7a3e5bb7aed3f6ed9881251ca062f3",
        "2026-04-09", "MS", "Mississippi statewide", 25, "a combined", 2000, ""),
    "company-news/amazon-data-center-louisiana-new-jobs": (
        "0d36c607d73a0d17f278bff7287802148a094f699a57395c633b5ec12f243ca4",
        "2026-02-23", "LA", "Northwest Louisiana", 18, "", 750, "up to"),
    "company-news/amazon-15-billion-indiana-data-centers": (
        "95fbf30564778f32f74a247b34116c87396a76d12a2f810806186ef5d138cc78",
        "2025-11-24", "IN", "Northern Indiana", 15, "an estimated", 1100, "more than"),
    "company-news/amazon-3-billion-mississippi-data-center-investment": (
        "e8c5f24231a07c2de5c4589c0bf43a23139cbbf927a184d58dcf2b74357e7776",
        "2025-11-20", "28149", "Warren County, Mississippi", 3, "at least", 200, "at least"),
    "aws/aws-continues-to-invest-in-ohio": (
        "fd66fd1d0c5cda38832d549edb82d861f6517dce8ba22fa7be64b6b53efc85e5",
        "2023-06-26", "OH", "Ohio expansion", 10, "an additional", None, ""),
}


def download(url):
    require(url in {DIRECTORY, STUDIES, GOAL} or
            (url.startswith(AMAZON) and url[len(AMAZON):] in ANNOUNCEMENTS) or
            REPORT.fullmatch(url), "Unexpected operator link")
    with requests.get(url, stream=True, timeout=(5, 15), allow_redirects=False,
                      headers={"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io)"}) as response:
        require(response.status_code == 200, "Operator source unavailable")
        raw = bytearray()
        for chunk in response.iter_content(65536):
            raw.extend(chunk)
            require(len(raw) <= 8_000_000, "Oversize operator report")
        return bytes(raw)


def page(raw, url, field="published_time"):
    doc = BeautifulSoup(raw.decode("utf-8"), "html.parser")
    canonical = doc.select_one('link[rel="canonical"]')
    stamp = doc.select_one(f'meta[property="article:{field}"]')
    require(canonical and canonical.get("href") == url and stamp, "Wrong operator page")
    day = date.fromisoformat(stamp["content"][:10])
    require(date(2000, 1, 1) <= day <= date.today(), "Wrong publication date")
    return doc, day.isoformat()


def campus_investments(raw, catalog):
    # local_events reads employment and groundbreaking. This uses the
    # separate campus investment line, preserving the qualifier in the title.
    doc, modified = page(raw, DIRECTORY, "modified_time")
    found = {}
    for card in doc.select("article"):
        title, region, stats = (card.select_one(sel) for sel in (
            ".card__title", ".card__eyebrow-text", ".card__excerpt"))
        if not all((title, region, stats)):
            continue
        city = body(title)
        state = STATES.get(body(region).title())
        if not state or not re.fullmatch(r"[a-zA-Z .'-]{2,50}", city):
            continue
        for br in stats.select("br"):
            br.replace_with("\n")
        lines = [clean(line) for line in stats.get_text().splitlines() if clean(line)]
        if len(lines) != 4 or not re.fullmatch(r"20\d\d break ground", lines[1]):
            continue
        amount = re.fullmatch(r"\$(\d+(?:\.\d{1,3})?) (million|billion)(\+?) investment", lines[0])
        if not amount:
            continue
        value = int(Decimal(amount[1]) * (10**9 if amount[2] == "billion" else 10**6))
        if not 0 < value < 10**12:
            continue
        areas = {key for name, key in catalog.get(state, [])
                 if re.search(r"\b" + re.escape(city) + r"\b", name, re.I)}
        place = next(iter(areas)) if len(areas) == 1 else state
        deal = "meta-investment-" + state.lower() + "-" + re.sub("[^a-z]+", "-", city.lower()).strip("-")
        require(deal not in found, "Ambiguous Meta campus")
        label = ("At least " if amount[3] else "") + f"${amount[1]} {amount[2]}"
        found[deal] = dict(id=deal+"-"+str(value)+("-plus" if amount[3] else ""), deal=deal,
            project=f"Meta · {city}, {state}", place=place, date=modified, medium="company",
            topic="investment", stage="projected", kind="plan", value=value, unit="USD",
            url=DIRECTORY, source="Meta · US data centers", locator=f"{city}, {state} · Investment",
            title=label+" in campus investment",
            text=f"Meta lists {lines[0]} for its {city} data center. The date marks the directory revision.",
            limit="This campus figure may include earlier phases. Spending to date and legally binding terms are unknown.")
    return list(found.values())


def amazon(path, raw):
    digest, original, place, region, amount, bound, jobs, comparison = ANNOUNCEMENTS[path]
    url = AMAZON + path
    doc, day = page(raw, url)
    blocks = "\n".join(body(n) for n in doc.select("div.text")[:4])
    require(day == original and sha256(blocks.encode()).hexdigest() == digest, "Revised Amazon announcement")
    key = f"amazon-{place.lower()}-{day}"
    base = dict(place=place, project="Amazon · "+region, medium="company", kind="plan", stage="projected",
                source="Amazon", url=url, locator="Announcement · Opening four text blocks")
    caution = "This expansion can include several buildings. A company forecast cannot establish delivery."
    if place in ("MS", "28149"):
        caution = "Statewide and individual county figures overlap. Adding them would count the same plans twice."
    if place == "LA":
        yield dict(base, id=key+"-initial", deal=key+"-investment", date=day, topic="investment",
                   title="$12 billion before the expansion", value=12_000_000_000, unit="USD",
                   text="Amazon’s August update describes its February plan for two campuses.",
                   limit="The updated three-campus amount includes this earlier plan.")
        day = "2026-08-18"
        caution = "The August revision covers three campuses and replaces the earlier forecast."
    if place == "OH":
        day = "2024-12-24"
        caution = "This is the additional amount in the December update. It excludes the earlier $7.8 billion plan."
    title = clean(f"{bound} ${amount} billion for data center infrastructure")
    yield dict(base, id=key+"-investment", deal=key+"-investment", date=day, topic="investment",
               title=title[0].upper()+title[1:], value=amount*10**9, unit="USD",
               text=f"Amazon plans to invest {title} in {region}.", limit=caution)
    if jobs is not None:
        role = "full-time data center jobs" if place == "LA" else "new data center jobs"
        title = clean(f"{comparison} {jobs:,} {role}")
        yield dict(base, id=key+"-jobs", deal=key+"-jobs", date=day, topic="jobs",
                   title=title[0].upper()+title[1:], value=jobs, unit="jobs",
                   text=f"Amazon projects {title} for {region}. This excludes wider supply chain estimates.",
                   limit=caution)


def study_index(raw):
    doc = BeautifulSoup(raw.decode("utf-8"), "html.parser")
    items = {}
    for a in doc.select("a[data-cy=card][href]"):
        url = a["href"].strip()
        match = REPORT.fullmatch(url)
        label = a.select_one("[data-cy=card-title]")
        if not match or not label:
            continue
        state = match[1].replace("-", " ").title()
        if state in STATES and body(label) == state+" Impact Study: 2024":
            require(items.get(state, url) == url, "Competing editions")
            items[state] = url
    return items


def verify_goal(raw):
    doc, stamp = page(raw, GOAL)
    text_hash = "1b40b2f72e4814a33a4844789351393e1a43bc2a2144489c57ed7fb1a723eb22"
    require(stamp == "2020-09-14" and any(sha256(body(n).encode()).hexdigest() == text_hash
            for n in doc.select("p")), "Revised company goal")
    return dict(id="google-global-hourly-clean-energy", project="Google · Worldwide operations",
                place="US", medium="company", date=stamp, kind="context", topic="electricity",
                value=100, unit="%", due="2030", url=GOAL, source="Google · Sundar Pichai",
                locator="24/7 carbon-free energy by 2030 · Global commitment",
                title="Worldwide goal of carbon-free power every hour by 2030",
                text="Google announced one worldwide goal encompassing its US operations, including data centers.",
                limit="This global goal establishes no separate US state or individual campus commitments.")


def study(state, url, raw):
    match = REPORT.fullmatch(url)
    require(match and match[1].replace("-", " ").title() == state and raw.startswith(b"%PDF-"), "Wrong study")
    with pymupdf.open(stream=raw, filetype="pdf") as pdf:
        require(len(pdf) == 6 and clean(pdf[0].get_text()) == f"Impact Study {state}, US Data Center 2024",
                "Wrong state or report year")
        summary, economy, giving = (clean(pdf[i].get_text()) for i in (1, 2, 4))
    require("Google" in summary and "Economic Impact: 2021-2023" in economy, "Wrong scope")
    yield from indicators(state, url, summary, economy, giving)


def indicators(state, url, summary, economy, giving):
    code = STATES[state]
    key = "google-"+code.lower()
    base = dict(project="Google · "+state+" data centers", place=code, source="Google · 2024 impact study",
                medium="company", kind="reported")
    # Check against the summary and allow rounding to multiples of five.
    jobs = re.search(r"~([\d,]+) Includes ~([\d,]+) direct jobs, ~([\d,]+) indirect, and ~([\d,]+) induced", economy)
    if jobs and f"Annual jobs supported (2021-2023) ~{jobs[1]} " in summary:
        total, direct, indirect, induced = [int(s.replace(",", "")) for s in jobs.groups()]
        if 0 < total < 1_000_000 and abs(total - direct - indirect - induced) <= 5:
            for name, amount, label in [("total", total, "jobs supported"), ("direct", direct, "direct jobs supported")]:
                yield dict(base, id=key+"-jobs-2021-23-"+name, date="2023", topic="jobs",
                    locator="PDF p. 3 · Economic impact, 2021–2023 · Annual jobs", url=url+"#page=3",
                    title=f"About {amount:,} {label} annually", value=amount, unit="jobs",
                    text=f"Google models {direct:,} direct, {indirect:,} indirect and {induced:,} induced jobs per year in {state} over 2021–2023.",
                    limit="Direct jobs include contractors. The total includes the direct estimate. Neither is a count of permanent campus staff.")
    grants = re.search(r"Given to communities in 2022 and 2023 ~\$(\d+(?:\.\d+)?)([MK])\d? Surrounding Google’s data centers? in "+state, giving)
    if grants and f"in 2022 and 2023 ~${grants[1]}{grants[2]} " in summary:
        amount = int(Decimal(grants[1]) * (10**6 if grants[2] == "M" else 10**3))
        yield dict(base, id=key+"-giving-2022-23", date="2023", topic="community",
            locator="PDF p. 5 · Social impact, 2022–2023 · Giving", url=url+"#page=5",
            title=f"About ${amount:,} for nearby communities", value=amount, unit="USD",
            text=f"Google reports giving this amount to communities around its {state} data centers over 2022 and 2023.",
            limit="This is the combined figure for both years. It covers community support separately from tax receipts.")
    match = re.search(r"Percentage of electricity matched with carbon-free energy2,3 supply at every hour of every day "
                      r"at Google’s data centers? in "+state+r" (\d+)% \(2023\) \| (\d+)% \(2022\)", summary)
    if match and all(0 <= int(v) <= 100 for v in match.groups()):
        for year, percent in zip(("2023", "2022"), match.groups()):
            yield dict(base, id=key+"-hourly-clean-energy-"+year, date=year, topic="electricity",
                value=int(percent), unit="%", url=url+"#page=2", locator="PDF p. 2 · Environmental · Hourly matching",
                title=f"{percent}% hourly carbon-free energy matching in {year}",
                text=f"Google reports matching {percent}% of its {state} data centers’ electricity with carbon-free supply on an hourly basis in {year}.",
                limit="This metric differs from annual renewable credit purchases. These figures cover the state portfolio in the named year.")


ERRORS = (requests.RequestException, ValueError, KeyError, IndexError, RuntimeError, TypeError, OverflowError)


def collect(load=download):
    groups = json.loads((DATA/"shared/areas.json").read_text())["groups"]
    sites = {s["id"]: s for s in json.loads((DATA/"data/us-census-index.json").read_text())}
    catalog = meta_places(groups, sites)
    rows = []

    def attempt(url, parse, default):
        try:
            return parse(load(url))
        except ERRORS as error:
            print("Operator source unavailable or changed", url, type(error).__name__, flush=True)
            return default

    rows.extend(attempt(DIRECTORY, lambda raw: campus_investments(raw, catalog), []))
    studies = attempt(STUDIES, study_index, {})
    goal = attempt(GOAL, verify_goal, None)
    if goal:
        rows.append(goal)
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [pool.submit(attempt, AMAZON+path, lambda raw, p=path: list(amazon(p, raw)), []) for path in ANNOUNCEMENTS]
        jobs.extend(pool.submit(attempt, url, lambda raw, s=state, u=url: list(study(s, u, raw)), [])
                    for state, url in sorted(studies.items()))
        for job in jobs:
            rows.extend(job.result())
    print(len(rows), "operator records from Meta, Google and Amazon", flush=True)
    return rows
