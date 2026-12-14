"""Discover local forecasts and project events in Georgia DRI filings and operator reports.

Dates are filing, groundbreaking or fact sheet dates. An operator's two publications
corroborate its statement, never an independent count of workers or tax receipts.
"""
import argparse
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup

DATA = Path(__file__).resolve().parents[1] / "src"
GA = "https://apps.dca.ga.gov/DRI/"
GOOGLE = "https://datacenters.google/locations/"
META = "https://datacenters.atmeta.com/"
DC = re.compile(r"\bdata[ -]?cent(?:er|re)s?\b", re.I)
NUM = r"(?:\d{1,3}(?:,\d{3})+|\d+)"
COUNT = rf"~?{NUM}\+?"
SUMMARY = "MainBodyContent_AppSummaryControl1_fvAppSummary_"
STATES = dict(zip(("Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|"
                   "Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|"
                   "Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|"
                   "Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|"
                   "North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|"
                   "South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|"
                   "Wisconsin|Wyoming").split("|"), (
                   "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT "
                   "NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split()))


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def clean(value):
    return " ".join(value.split())


def body(node):
    return clean(node.get_text(" "))


def get(link, pdf=False):
    # Follow only Meta's registered asset → dated PDF redirect.
    for step in range(3):
        parts = urlsplit(link)
        allowed = "datacenters.atmeta.com" if pdf or link.startswith(META) else "apps.dca.ga.gov"
        if not pdf and link.startswith(GOOGLE):
            allowed = "datacenters.google"
        require(parts.scheme == "https" and parts.netloc == allowed, "unexpected origin")
        with requests.get(link, timeout=(5, 15), allow_redirects=False, stream=True,
                          headers={"User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)"}) as r:
            if pdf and r.is_redirect:
                link = r.headers["Location"]
                continue
            require(r.status_code == 200, f"HTTP {r.status_code}")
            raw = bytearray()
            for chunk in r.iter_content(65536):
                raw.extend(chunk)
                require(len(raw) <= 12_000_000, "unexpected size")
            if pdf:
                require(raw.startswith(b"%PDF-"), "not PDF")
                return link, bytes(raw)
            return BeautifulSoup(raw.decode("utf-8-sig"), "html.parser")
    raise ValueError("redirect chain")


def unique(doc, field):
    nodes = doc.find_all(id=field)
    require(len(nodes) == 1, "missing or duplicate " + field)
    return nodes[0]


def field(doc, key):
    return body(unique(doc, key))


def filed(value):
    parsed = datetime.strptime(value, "%m/%d/%Y").date()
    require(date(2000, 1, 1) <= parsed <= date.today(), "filing date")
    return parsed.isoformat()


def georgia_index(doc, groups):
    """Discover IDs from both named data centers and mixed technology classifications."""
    counties = {a["name"].removesuffix(" County"): key for key, a in groups.items()
                if a["state"] == "GA" and len(a["fips"]) == 5}
    table = unique(doc, "MainBodyContent_dvSubmissions")
    require([body(n) for n in table.find_all("th")][:8] == [
        "DRI ID", "Project", "Development Type", "County", "City", "RDC",
        "Initial Info Form Submitted", "Current Status"], "DRI index columns")
    seen = set()
    for tr in table.find_all("tr"):
        cells = [body(n) for n in tr.find_all("td", recursive=False)]
        if len(cells) != 10 or not DC.search(" ".join(cells[1:3])):
            continue
        num, title, _, county, city, _, when, status = cells[:8]
        if not (re.fullmatch(r"\d{1,7}", num) and county in counties and 1 <= len(title) <= 70
                and re.fullmatch(r"[\w .,&'()/–-]+", title)
                and tr.find("a", href=f"AppSummary.aspx?driid={num}")):
            continue
        require(num not in seen, "ambiguous DRI ID")
        seen.add(num)
        yield (counties[county], num, title, county, city, filed(when), status)


def labelled(doc, key, caption):
    """Check the semantic row as well as the field ID, excluding nearby unrelated numbers."""
    tag = unique(doc, key)
    row = tag.find_parent("tr")
    require(row, "missing row")
    cols = row.find_all("td", recursive=False)
    require(len(cols) == 2 and body(cols[0]) == caption and body(cols[1]) == body(tag), "changed field")
    return body(tag)


def forecasts(doc):
    tax = labelled(doc, "MainBodyContent_fvFormAdditional_LocalTaxRevenuesLabel",
                   "Estimated annual local tax revenues (i.e., property tax, sales tax) likely to be "
                   "generated by the proposed development:")
    jobs = labelled(doc, "MainBodyContent_fvFormAdditional_Label1",
                    "Estimated number of full time employees (FTEs) to be generated:")
    # Only literal, nonzero single amounts. No inference from build-out value, multipliers or ranges.
    m = re.fullmatch(rf"(?:[~±]|\+-|\+/-)?\s*\$\s*({NUM})(?:\.00)?", tax)
    if m and 0 < (n := int(m[1].replace(",", ""))) <= 1_000_000_000:
        yield "tax", n, "USD / year", (
            f"The application projects about ${n:,} in annual local taxes. "
            "The figure covers the proposed development and does not establish actual receipts.")
    if re.fullmatch(NUM, jobs) and 0 < (n := int(jobs.replace(",", ""))) < 50_000:
        yield "jobs", n, "FTEs", (
            f"The application forecasts {n:,} full-time equivalent jobs for the development. "
            "The form does not establish actual hiring or how long the positions last.")


def georgia(row, read=get):
    place, num, title, county, city, when, status = row
    summary = read(GA + "AppSummary.aspx?driid=" + num)
    require(field(summary, SUMMARY + "ProjectNameLabel") == title and
            field(summary, SUMMARY + "JurisdictionNameLabel") ==
            (county if city.lower() == "unincorporated" else city) and
            filed(field(summary, SUMMARY + "DateFormSubmittedInitialLabel")) == when and
            field(summary, SUMMARY + "DRIStatusTextLabel") == status, "summary mismatch")

    def form(which):
        part = f"{which}Form.aspx?driid={num}"
        require(unique(summary, SUMMARY + f"hlnk{which}Form").get("href") == part, "form link")
        doc = read(GA + part)
        prefix = f"MainBodyContent_fvForm{which}_"
        require(field(doc, "MainBodyContent_lblDriId") == f"DRI #{num}" and
                field(doc, prefix + "ProjectNameLabel") == title, "project mismatch")
        return doc, GA + part, field(doc, prefix + "SubmittingGovernmentNameLabel")

    initial, url, govt = form("Initial")
    description = field(initial, "MainBodyContent_fvFormInitial_ProjectDescriptionLabel")
    require(govt and DC.search(description) and not re.search(
        r"\b(?:no|exclude[ds]?|not|prohibit(?:s|ed)?)\b.{0,35}data[ -]?center", description, re.I),
        "unconfirmed project type")
    common = dict(place=place, title=title, source=f"Georgia DCA · Regional review #{num}")
    status_note = (" The review was " + status.lower() + "." if status in {"Withdrawn", "Terminated"}
                   else " The filing alone does not establish approval or construction.")
    yield dict(common, topic="buildings", date=when, kind="plan", url=url,
               text=f"A proposal including data center development was filed for regional review in "
                    f"{county} County.{status_note}")
    additional_date = field(summary, SUMMARY + "DateFormSubmittedAdditionalLabel")
    if not additional_date or status != "Completed":
        return
    submitted = filed(additional_date)
    require(submitted >= when, "out-of-order forms")
    extra, url, agency = form("Additional")
    require(govt == agency and field(extra, "MainBodyContent_fvFormAdditional_DRI_IDLabel") == num,
            "supplement mismatch")
    for topic, n, unit, text in forecasts(extra):
        yield dict(common, topic=topic, date=submitted, kind="projection",
                   url=url, value=n, unit=unit, text=text)


def meta_index(doc):
    for card in doc.select("article"):
        title, state, stats, asset = (card.select_one(css) for css in
            (".card__title", ".card__eyebrow-text", ".card__excerpt", "a.card__primary-cta[href]"))
        if not all((title, state, stats, asset)):
            continue
        name, state = body(title), body(state).title()
        link = asset["href"].removesuffix("%20")
        if state not in STATES or not re.fullmatch(r"[a-zA-Z .'-]{2,50}", name) or not re.fullmatch(
                re.escape(META) + r"asset/[a-z0-9-]+/", link):
            continue
        for br in stats.select("br"):
            br.replace_with("\n")
        lines = [clean(s) for s in stats.get_text().splitlines() if clean(s)]
        if len(lines) != 4:
            continue
        year = re.fullmatch(r"(20\d\d) break ground", lines[1])
        workers = re.fullmatch(rf"({COUNT}) skilled trade workers on site at peak construction", lines[2])
        jobs = re.fullmatch(rf"({COUNT}) operational jobs supported once completed", lines[3])
        if year and workers and jobs:
            yield name, state, link, year[1], workers[1], jobs[1]


def meta_places(groups, sites):
    rows = {}
    for key, a in groups.items():
        if len(a["fips"]) != 5:
            continue
        for site in a["sites"]:
            name = sites[site]["name"]
            if re.match(r"^(Meta|Facebook)\b", name, re.I):
                rows.setdefault(a["state"], []).append((name, key))
    return rows


def meta_records(row, link, content, catalog):
    name, state, _, year, workers, jobs = row
    stamp = re.fullmatch(re.escape(META) + r"wp-content/uploads/(20\d\d)/(0[1-9]|1[012])/[\w.-]+\.pdf", link)
    require(stamp and 2000 <= int(year) <= int(stamp[1]) and
            "-".join(stamp.groups()) <= date.today().isoformat()[:7], "edition")
    content = clean(content)
    matches = {area for facility, area in catalog.get(STATES[state], [])
               if re.search(r"\b" + re.escape(name) + r"\b", facility, re.I)}
    require(len(matches) == 1 and f"{name} Data Center".lower() in content.lower() and
            re.search(rf"\b{state}\b", content) and "datacenters.atmeta.com" in content, "campus identity")
    base = dict(place=matches.pop(), title=f"Meta {name} data center", url=link,
                source=f"Meta · {name} fact sheet, page 1")
    if re.search(rf"Broke ground on the {re.escape(name)} Data Center {year}\b", content, re.I):
        yield dict(base, topic="buildings", kind="reported", date=year,
                   text=f"Meta reports breaking ground in {year}. Operations can begin later.")
    for caption, expected, unit, label in (
            ("Operational jobs supported(?: once completed)?", jobs, "operating jobs", "operational jobs"),
            ("Skilled trade workers on site at peak construction", workers, "peak workers",
             "skilled tradespeople at peak construction")):
        amounts = re.findall(rf"\b{caption} ({COUNT})(?= |$)", content, re.I)
        if amounts != [expected]:
            continue
        n = int(re.sub(r"\D", "", expected))
        if not 0 < n < 100_000:
            continue
        display = ("about " if expected.startswith("~") else "at least " if expected.endswith("+") else "") + f"{n:,}"
        forecast = ("operational jobs supported once completed" in content.lower()
                    if unit == "operating jobs" else "Broke ground" not in content)
        yield dict(base, title=f"Meta {name} · {unit}", topic="jobs", date="-".join(stamp.groups()),
                   kind="projection" if forecast else "reported",
                   text=f"Meta lists {display} {label}. The date marks the fact sheet upload. "
                        "These campus figures cannot establish how many local residents were hired.")


def meta(row, catalog):
    import pymupdf
    link, raw = get(row[2], pdf=True)
    with pymupdf.open(stream=raw, filetype="pdf") as pdf:
        require(1 <= len(pdf) <= 8, "booklet length")
        yield from meta_records(row, link, pdf[0].get_text(), catalog)


def google_index(doc, groups, sites):
    """Resolve an operator's directory through Census areas or unique catalog city matches."""
    by_city = {}
    by_county = {}
    for key, a in groups.items():
        if len(a["fips"]) != 5:
            continue
        state = a["state"]
        by_county[state, a["name"]] = key
        for sid in a["sites"]:
            if sites[sid]["name"].startswith("Google "):
                by_city.setdefault((state, sites[sid]["city"]), set()).add(key)

    pages = {}
    for node in doc.select("li > a[href]"):
        url = urljoin(GOOGLE, node["href"])
        if not re.fullmatch(re.escape(GOOGLE) + "[a-z-]+/", url):
            continue
        location = body(node).removesuffix(" (in development)")
        town, _, state = location.rpartition(", ")
        if state not in STATES:
            continue
        code = STATES[state]
        county = town.split(", ")[-1]
        matches = by_city.get((code, town), set())
        key = by_county.get((code, county))
        if key:
            locality = county
        elif len(matches) == 1:
            locality, key = town, next(iter(matches))
        else:
            continue
        pages.setdefault((url, state), {})[locality] = key
    for (url, state), localities in pages.items():
        yield url, state, localities


def google(row, read=get):
    url, state, localities = row
    doc = read(url)
    canonical = doc.select_one('link[rel="canonical"]')
    require(canonical and canonical.get("href") == url and doc.h1 and
            body(doc.h1).split(", ")[-1] == state and doc.title and
            "Google Data Center Location" in body(doc.title), "location page")
    for card in doc.select('[aria-label="Milestones"] [data-cy="card"]'):
        title, desc = card.select_one('[data-cy="card-title"]'), card.select_one('[data-cy="card-description"]')
        if not title or not desc:
            continue
        year, line = body(title), body(desc)
        if not (re.fullmatch(r"20\d\d", year) and int(year) <= date.today().year and DC.search(line)):
            continue
        names = [name for name in localities if re.search(r"\b" + re.escape(name) + r"\b", line)]
        if len(names) != 1 or re.search(r"\b(?:and|but|except|no|not|cancel|abandon|defer|delay)\w*\b",
                                      line.replace("builds and opens", "opens"), re.I):
            continue
        name = names[0]
        mention = re.escape(name)
        event = None
        if re.match(r"Google (?:officially )?(?:builds and )?opens ", line) or re.fullmatch(
                rf"The {mention}, {re.escape(state)} data center comes online\.", line):
            event = "opening"
        elif re.match(r"Google (?:breaks ground on|begins building|begins construction of) ", line):
            event = "construction"
        elif line.startswith("Google announces ") and re.search(
                r"\b(?:build|develop|development|expansion|additional|new|location)\b", line):
            event = "expansion" if "expansion" in line else "announcement"
        if not event:
            continue
        phrase = {"opening": "reports opening a data center", "construction": "reports starting construction",
                  "expansion": "announced plans to expand its data center footprint",
                  "announcement": "announced plans for data center development"}[event]
        yield dict(place=localities[name], topic="buildings", date=year,
                   title=f"Google · {name} · {event}",
                   text=f"Google {phrase} in {name}, {state}.",
                   kind="plan" if event in ("expansion", "announcement") else "reported",
                   source=f"Google · {state} milestones", url=url)


# Already covered at site level in src/shared/milestones.ts. Scoped to a single
# event or report edition so future publications at the same campus can enter.
SITE_HISTORY = {
    ("41065", "Google", "buildings", "2006"), ("41065", "Google", "buildings", "2015"),
    ("40119", "Google", "buildings", "2025"), ("19155", "Google", "buildings", "2012"),
    ("19153", "Meta", "buildings", "2013"), ("04013", "Meta", "buildings", "2021"),
    ("16001", "Meta", "buildings", "2022"), ("richland", "Meta", "buildings", "2024"),
    ("51087", "Meta", "jobs", "2026-09"),
}


def run():
    groups = json.loads((DATA / "shared/areas.json").read_text())["groups"]
    sites = {s["id"]: s for s in json.loads((DATA / "data/us-census-index.json").read_text())}
    catalog = meta_places(groups, sites)
    results, failures = [], []

    def check(task):
        label, adapter, args = task
        rows = []
        try:
            rows.extend(adapter(*args))
            return rows, None if rows else [label, "no supported records"]
        except (requests.RequestException, ValueError, RuntimeError, KeyError, IndexError, TypeError) as error:
            return rows, [label, str(error)[:110] if type(error) is ValueError else type(error).__name__]

    tasks = []
    for key, index, url, args, make_task in [
        ("Georgia DCA", georgia_index, GA + "Submissions.aspx", (groups,),
         lambda row: ("DRI #" + row[1], georgia, (row,))),
        ("Google", google_index, GOOGLE, (groups, sites),
         lambda row: ("Google " + row[1], google, (row,))),
        ("Meta", meta_index, META + "us-locations/", (),
         lambda row: ("Meta " + row[0], meta, (row, catalog))),
    ]:
        try:
            discovered = list(index(get(url), *args))
            require(discovered, "empty index")
            print(key, "candidates", len(discovered), flush=True)
            tasks.extend(map(make_task, discovered))
        except (requests.RequestException, ValueError) as exc:
            failures.append([key, type(exc).__name__])
    with ThreadPoolExecutor(max_workers=3) as pool:
        for rows, failure in pool.map(check, tasks):
            results.extend(rows)
            if failure:
                failures.append(failure)
    return [item for item in results if (item["place"], item["source"].split()[0],
                                         item["topic"], item["date"]) not in SITE_HISTORY], failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--failures", type=Path)
    args = parser.parse_args()
    records, failed = run()
    print(f"{len(records)} project observations, {len(failed)} skipped candidates or feeds")
    args.output.write_text(json.dumps(records, ensure_ascii=False) + "\n")
    if args.failures:
        args.failures.write_text(json.dumps(failed) + "\n")
    if not records:
        raise SystemExit("No verified project evidence")
