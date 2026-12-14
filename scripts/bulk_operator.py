"""Discover annual operator disclosures. Match US locations to whole campuses.

The independent IM3 campus outline, its location label and the operator's
directory are the identity evidence. No campus total goes to a building.
"""

import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path

import pymupdf
import requests
from shapely.geometry import Point, shape

DATA = Path(__file__).resolve().parents[1] / "src/data"
ROOTS = {
    "Google": "https://sustainability.google/",
    "Meta": "https://sustainability.atmeta.com/sustainability-report/",
    "Microsoft": "https://www.microsoft.com/en-us/corporate-responsibility/topics/sustainability/report/",
}
DIRECTORIES = {
    "Google": "https://datacenters.google/locations/",
    "Meta": "https://datacenters.atmeta.com/us-locations/",
}
MESA = "https://citydata.mesaaz.gov/resource/dzpk-hxfb.json?permit_number=PMT24-12148"
STATES = dict(zip(
    "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(),
    ("Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|"
     "Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|"
     "Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|"
     "New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|"
     "South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|"
     "Wisconsin|Wyoming").split("|"), strict=True))
HEADERS = {"User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)"}
LITERS_PER_GALLON = 3.785411784


@dataclass(frozen=True)
class Water:
    place: str
    state: str
    withdrawn: float | None
    consumed: float | None
    page: int
    withdrawal_page: int


def get(url, redirect=False):
    try:
        return download(url, redirect)
    except (requests.Timeout, requests.ConnectionError):
        return download(url, redirect)


def download(url, redirect):
    with requests.get(url, headers=HEADERS, timeout=(8, 45), stream=True, allow_redirects=False) as r:
        if redirect and r.status_code in (301, 302, 307, 308):
            return r.headers["Location"]
        if redirect or r.status_code != 200:
            raise OSError(f"Unexpected HTTP {r.status_code} from {url}")
        buf = bytearray()
        for piece in r.iter_content(65536):
            buf.extend(piece)
            if len(buf) > 48 * 1024 * 1024:
                raise ValueError("Operator document exceeds 48 MiB")
        return bytes(buf)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def release(operator, today):
    # Construct links from the publisher's year or file token only. The two
    # asset redirects are never followed outside their fixed CDN and path.
    page = get(ROOTS[operator]).decode()
    pattern = {
        "Google": r"/reports/google-(20\d\d)-environmental-report/",
        "Meta": r"/asset/(20\d\d)-sustainability-report[/'\"]",
        "Microsoft": r"https://aka\.ms/SustainabilityFactsheet(20\d\d)\b",
    }[operator]
    years = [int(y) for y in re.findall(pattern, page) if int(y) <= today.year]
    require(years, "No dated report on publisher page")
    year = max(years)
    if operator == "Google":
        content = get(ROOTS[operator] + f"reports/google-{year}-environmental-report/").decode()
        files = set(re.findall(
            rf'href="(/files/[a-f0-9]+/download-[a-f0-9]+\.pdf)"[^>]*aria-label="Download {year} Environmental Report"',
            content))
        require(len(files) == 1, "No unique report PDF")
        url = ROOTS[operator].rstrip("/") + files.pop()
    elif operator == "Meta":
        url = get(f"https://sustainability.atmeta.com/asset/{year}-sustainability-report/", True)
        require(re.fullmatch(
            rf"https://sustainability\.atmeta\.com/wp-content/uploads/{year}/\d\d/Meta-{year}-Sustainability-Report\.pdf", url),
            "Unverified Meta asset")
    else:
        url = get(f"https://aka.ms/SustainabilityFactsheet{year}", True)
        require(re.fullmatch(r"https://cdn-dynmedia-1\.microsoft\.com/is/content/microsoftcorp/microsoft/"
                             rf"msc/documents/presentations/CSR/{year}-Microsoft-Environmental-Data-Fact-Sheet-PDF\.pdf", url),
                "Unverified Microsoft asset")
    return year, url


def number(raw):
    if raw in ("–", "-", "—"):
        return None
    require(re.fullmatch(r"(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", raw), "Unexpected number or unit")
    value = float(raw.replace(",", ""))
    require(math.isfinite(value), "Nonfinite water volume")
    return value


def unique_page(pages, heading):
    found = [(i, lines) for i, lines in enumerate(pages, 1) if heading in lines]
    require(len(found) == 1, f"Expected one table for {heading}")
    return found[0]


def google_rows(pages, year):
    heading = "Water use by data center location"
    page, lines = unique_page(pages, heading)
    start = lines.index(heading)
    header = " ".join(lines[start:start + 7])
    require(re.fullmatch(rf"{heading} {year} Location Unit Withdrawal\d* Discharge Consumption", header),
            "Unrecognized Google water columns or period")
    rows = []
    for i, line in enumerate(lines):
        match = re.fullmatch(r"([A-Za-z .'-]+), ([A-Z]{2})\d*", line)
        if not match or match[2] not in STATES:
            continue
        # For sites with several water sources, withdrawals include subtotals.
        j = i + 1
        while lines[j] in {"Potable water", "Reclaimed wastewater", "Non-potable water"}:
            j += 1
        require(lines[j] == "Million gallons", "Google unit changed")
        withdrawn = number(lines[j + 1])
        end = j + 2 + (j - i - 1)
        discharge, consumed = number(lines[end]), number(lines[end + 1])
        if None not in (withdrawn, discharge, consumed):
            require(abs(withdrawn - discharge - consumed) <= 0.151, "Google water balance disagrees")
        rows.append(Water(match[1], match[2], withdrawn, consumed, page, page))
    return rows


def meta_table(pages, measure, year):
    header = f"Water {measure} by facility (in million gallons)"
    page, lines = unique_page(pages, header)
    start = lines.index(header) + 1
    years = []
    while re.fullmatch(r"20\d{2}", lines[start]):
        years.append(int(lines[start]))
        start += 1
    require(years and years == list(range(years[0], year + 1)), "Meta water year sequence changed")
    result = {}
    for i in range(start, len(lines)):
        match = re.fullmatch(r"([A-Za-z .'-]+) \(([A-Z]{2})\)", lines[i])
        if not match or match[2] not in STATES:
            continue
        key = match.groups()
        require(key not in result, "Duplicate Meta location")
        values = [number(x) for x in lines[i + 1:i + 1 + len(years)]]
        require(len(values) == len(years), "Truncated Meta row")
        result[key] = values[-1]
    return page, result


def meta_rows(pages, year):
    wp, withdrawals = meta_table(pages, "withdrawal", year)
    cp, consumption = meta_table(pages, "consumption", year)
    require(withdrawals.keys() == consumption.keys(), "Meta water tables have different locations")
    return [Water(*key, value, consumption[key], cp, wp) for key, value in withdrawals.items()]


def microsoft_rows(pages, year):
    page, lines = unique_page(pages, f"Table 15 – FY{year % 100:02d} Datacenter water and electricity use by location")
    require(re.search(r"Electricity consumption \(MWh\) Water withdrawal\d* \(ML\)", " ".join(lines))
            and f"ended June 30, {year}" in " ".join(pages[page]), "Microsoft period or withdrawal units changed")
    rows = []
    for i, line in enumerate(lines):
        if line != "United States of America":
            continue
        m = re.fullmatch(r"([A-Za-z .'-]+) \(([A-Z]{2})\)", lines[i - 1])
        require(m and m[2] in STATES, "Unrecognized Microsoft US location")
        number(lines[i + 1])  # Electricity comes before withdrawal.
        ml = number(lines[i + 2])
        rows.append(Water(*m.groups(), None if ml is None else ml / LITERS_PER_GALLON, None, page, page))
    return rows


def report(operator, raw, edition):
    require(raw.startswith(b"%PDF-"), "Publisher did not return PDF")
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        require(not doc.needs_pass and len(doc) <= 400, "Unsupported annual report")
        revision = datetime.strptime(doc.metadata["modDate"][2:10], "%Y%m%d").date()
        require(revision.year >= edition, "Report predates publisher edition")
        pages = [[x.strip() for x in p.get_text().splitlines() if x.strip()] for p in doc]
    parser = {"Meta": meta_rows, "Google": google_rows, "Microsoft": microsoft_rows}[operator]
    rows = parser(pages, edition - 1)
    require(rows and len({(r.place, r.state) for r in rows}) == len(rows), "Empty or duplicate location list")
    for row in rows:
        if None not in (row.consumed, row.withdrawn):
            require(row.consumed <= row.withdrawn, "Consumption exceeds withdrawal")
    return revision, rows


def directory(operator):
    """A separate publication confirms the operator's own place name and state."""
    text = get(DIRECTORIES[operator]).decode()
    if operator == "Google":
        locations = re.findall(r'"location": "([A-Za-z .-]+), ([A-Za-z ]+)", "latitude": [^,]+, '
                               r'"longitude": [^,]+, "inDevelopment": false', text)
    else:
        fields = re.findall(r'<p class="card__eyebrow-text">\s*([A-Za-z ]+?)\s*</p>\s*'
                            r'<h3 class="card__title">\s*([A-Za-z .-]+?)\s*</h3>', text)
        locations = [(place, state) for state, place in fields]
    require(locations, "Missing operator directory")
    return [(place.casefold(), state.casefold()) for place, state in locations]


def campus_index(features):
    entries = defaultdict(list)
    for feature in features:
        p = feature["properties"]
        if p["zoneKind"] == "campus":
            entries[p["facilityId"]].append((p["label"], shape(feature["geometry"])))
    return entries


def mesa_permit(address):
    # The IM3 outline says only “Google Data Center”. A city-issued sign
    # permit verifies the exact address, operator and municipality.
    records = json.loads(get(MESA))
    if len(records) != 1:
        return False
    permit = records[0]
    return (permit.get("permit_number") == "PMT24-12148" and permit.get("status") == "Finaled"
            and permit.get("property_address") == address == "7232 E ELLIOT RD"
            and "GOOGLE" in permit.get("description_of_work", ""))


def owner(site, operator):
    aliases = {
        "Google": {"google", "google llc"},
        "Meta": {"meta", "meta platforms, inc."},
        "Microsoft": {"microsoft", "microsoft corporation"},
    }
    return site["operator"].casefold() in aliases[operator]


def location_match(operator, water, sites, campuses, details, targets, result):
    """Return at most one whole-campus record. Inspect siblings even if already covered."""
    place = water.place
    labels = {f"{operator} {place} Data Center", f"{place} {operator} Data Center",
              f"{operator} {place} Campus"}
    matches = result["matches"]
    named, mapped = [], []
    for site in sites:
        if site["state"] != water.state:
            continue
        key = site["id"]
        if owner(site, operator) and (site["city"] == place or place in site["name"] or site["county"] == place):
            if key in targets:
                matches[key] = f"{operator} reports {place} as a location. No separate quantity for this record."
            if site["catalogTier"] == "flagship" and site["city"] == place:
                named.append(site)
        # A building code, even one with an attached campus polygon, does not
        # authorize publishing the location total as a building measurement.
        generic = (site["name"].startswith("Data Center Facility — ")
                   and site["operator"] == "Registry Colocation / Enterprise Operator")
        allowed = (owner(site, operator) and
                   (site["name"] in labels | {operator} or site["name"].startswith(operator + " Facility — ")))
        for label, polygon in campuses.get(key, ()):
            is_mesa = (operator, place, water.state, label) == ("Google", "Mesa", "AZ", "Google Data Center")
            if label not in labels and not is_mesa:
                continue
            if key in targets:
                matches[key] = f"{label} is a location total. The catalog record may describe a subset."
            if not (generic or allowed) or not polygon.is_valid or not polygon.covers(Point(site["coordinates"])):
                continue
            if is_mesa and not mesa_permit(details.get(key, {}).get("streetAddress")):
                continue
            mapped.append((site, label, polygon))
    # Curated records own a site when both IM3 and a dossier describe the
    # identical campus. Never reassign an existing figure to a second ID.
    if named:
        if len(named) != 1:
            return None
        site = named[0]
        if site["id"] not in targets:
            return None
        if site["name"] != f"{operator} {place} AI Campus" and site["name"] not in labels:
            return None
        return site, f"The reviewed {site['city']}, {site['state']} campus and {operator}’s directory identify the same site."
    if len(mapped) != 1:
        return None
    site, label, polygon = mapped[0]
    key = site["id"]
    if key not in targets:
        return None
    for other in sites:
        if other["id"] == key or other["state"] != site["state"] or not polygon.covers(Point(other["coordinates"])):
            continue
        if owner(other, operator) and (other["id"] not in targets or other["catalogTier"] == "flagship"):
            return None
        if other["id"] in targets and owner(other, operator):
            matches[other["id"]] = f"{operator} gives one total for the enclosing {place} campus."
    identity = (f"The IM3 campus boundary labeled {label} identifies this site in {site['county']}, "
                f"{site['state']}. The figure covers the whole campus.")
    if label == "Google Data Center":
        identity += " Mesa permit PMT24-12148 identifies Google at the catalog address, 7232 E Elliot Rd."
    return site, identity


def evidence(operator, water, site, identity, year, url, title, revision, today):
    if water.consumed:
        value, page = water.consumed, water.page
        meaning = "consumed"
    elif water.withdrawn:
        value, page = water.withdrawn, water.withdrawal_page
        meaning = "withdrawn"
    else:
        return None
    fiscal = operator == "Microsoft"
    end = date(year, 6, 30) if fiscal else date(year, 12, 31)
    require(end <= revision <= today, "Invalid report revision or period")
    period = f"the fiscal year ending June 30, {year}" if fiscal else str(year)
    basis = f"{operator} reports {value:,.4f}".rstrip("0").rstrip(".")
    basis += f" million US gallons {meaning} at {water.place}, {water.state}, during {period}."
    if operator == "Meta":
        basis += " Meta rounds to whole millions."
        if water.consumed == 0:
            basis += " Consumption rounds to zero, so the exact volume consumed is unknown."
        if site["id"] == "meta-kuna-idaho" and year < 2026:
            basis += " This period predates the September 2026 launch."
    if fiscal:
        basis += " Converted from megaliters. Microsoft excludes commissioning and may estimate missing bills."
    return dict(id=site["id"], metric="annualWaterMgy", value=round(value, 6),
                epistemic="disclosed", asOf=end.isoformat(), reviewed=today.isoformat(), basis=basis,
                identity=identity, source=dict(title=f"{title}, page {page} (PDF revision)",
                                               publisher=operator, kind="operator_disclosure",
                                               url=f"{url}#page={page}", date=revision.isoformat()))


def collect(targets):
    today = datetime.now(timezone.utc).date()
    result = dict(claims=[], review=[], failures=[], sources=[], matches={})
    active = {r["id"] for r in targets if r.get("annualWaterMgy") is None and r.get("peakOrAvgWaterMgd") is None}
    sites = json.loads((DATA / "us-census-index.json").read_text())
    details = json.loads((DATA / "registry-details.json").read_text())
    campuses = campus_index(json.loads((DATA / "footprints-us.json").read_text())["features"])
    for operator, landing in ROOTS.items():
        url = landing
        try:
            edition, url = release(operator, today)
            revision, rows = report(operator, get(url), edition)
            title = {
                "Google": f"Google {edition} Environmental Report",
                "Meta": f"Meta {edition} Sustainability Report",
                "Microsoft": f"Microsoft {edition} Environmental Data Fact Sheet",
            }[operator]
            mapping = ("June fiscal year, location withdrawals in ML converted to million US gallons"
                       if operator == "Microsoft" else
                       "Calendar year and US location, consumption and withdrawals in million US gallons")
            result["sources"].append(dict(url=url, title=title, rows=len(rows), mapping=mapping))
            places = directory(operator) if operator in DIRECTORIES else []
            for row in rows:
                try:
                    choice = location_match(operator, row, sites, campuses, details, active, result)
                    if not choice:
                        continue
                    site, identity = choice
                    # Microsoft reports market totals. No individual building
                    # or multi-city project can inherit a market observation.
                    location = (row.place.casefold(), STATES[row.state].casefold())
                    if places.count(location) != 1:
                        continue
                    item = evidence(operator, row, site, identity, edition - 1, url, title, revision, today)
                    if item:
                        result["claims"].append(item)
                        result["matches"].pop(site["id"], None)
                    else:
                        result["matches"][site["id"]] = "Published values are missing or round to zero."
                except Exception as exc:
                    result["failures"].append(f"{operator} {row.place}: {str(exc)[:160]}")
        except Exception as exc:
            result["failures"].append(f"{url}: {str(exc)[:180]}")
    return result
