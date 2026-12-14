"""Check Ohio EPA's annual household water bill at 4,000 gallons per month.

Appendix C lists whole-dollar annual bills. Reconcile the *entire* column
against the independently tabulated statewide statistics before sampling.
"""
import argparse
from collections import Counter, defaultdict
from datetime import date
import json
from pathlib import Path
import re
from statistics import mean, median

import pymupdf
import requests

if __package__:
    from .local_rates import SHARED, county_keys, require
else:
    from local_rates import SHARED, county_keys, require

INDEX = ("https://epa.ohio.gov/divisions-and-offices/environmental-financial-assistance/"
         "reports-and-data/sewer-and-water-rate-survey")
BASE = "https://dam.assets.ohio.gov/image/upload/epa.ohio.gov/Portals/43/Rate%20Reports/"
VOLUMES = [f"{g:,}" for g in range(500, 8001, 500)]
CELL = re.compile(r"-|\d{1,3}(?:,\d{3})?")


def fetch(url):
    with requests.get(url, timeout=(6, 20), allow_redirects=False, stream=True) as response:
        require(response.status_code == 200, f"HTTP {response.status_code}")
        data = bytearray()
        for chunk in response.iter_content(65536):
            data.extend(chunk)
            require(len(data) <= 20_000_000, "Oversized Ohio EPA release")
        return bytes(data)


def editions(page, current):
    # Only the official directory and well-formed report names are eligible.
    urls = {2022: BASE + "Ohio_EPA_2022_Sewer_and_Water_Rate_Survey.pdf"}
    for year in range(2023, current + 1):
        urls[year] = BASE + f"{year}-Sewer-and-Water-Rate-Survey.pdf"
    listings = defaultdict(set)
    for name in re.findall(re.escape(BASE) + r"([\w-]+\.pdf)", page.replace("Rate Reports/", "Rate%20Reports/")):
        match = re.fullmatch(r"(?:Ohio_EPA_)?(20\d\d)[_-]Sewer[_-]and[_-]Water[_-]Rate[_-]Survey\.pdf", name, re.I)
        if match and int(match[1]) in urls:
            listings[int(match[1])].add(BASE + name)
    for year, links in listings.items():
        if len(links) == 1:
            urls[year] = next(iter(links))
        else:
            del urls[year]
    return urls


def table(lines, year):
    expected = [f"Appendix C – {year} Residential Water Rates for Varying Demand (500-8,000 gal/mo)",
                f"Annual Drinking Water Rates (in {year} $)", "System Name", "County",
                "Drinking Water Usage (gal/mo)"]
    if year == 2022:
        expected = ["Appendix C – Residential Water Rates for Varying Demand (500-8,000 gal/mo)",
                    "Annual Water Rates (in Dollars $)", "System Name", "County", "Water Usage (gal/mo)"]
    require(lines[:21] == expected + VOLUMES and re.fullmatch(r"C - \d+", lines[-1]),
            "Unexpected Ohio units, edition or column order")
    # Some names wrap across two lines. A dash is an empty cell, never zero.
    row = []
    for item in lines[21:-1]:
        row.append(item)
        if len(row) >= 18 and all(CELL.fullmatch(c) for c in row[-16:]):
            require(len(row) <= 19, "Ambiguous Ohio row boundary")
            if "-" not in row[-16:]:
                values = [int(c.replace(",", "")) for c in row[-16:]]
                require(values == sorted(values), "Non-monotone rate schedule")
                yield " ".join(row[:-17]), row[-17], values[VOLUMES.index("4,000")]
            row = []
    require(not row, "Truncated Ohio bill row")


def reconcile(values, text):
    money = r"[\d,]+\.\d\d"
    match = re.search(
        r"Table 2: Descriptive Statistics for Annual Household Water Rates \(n=(\d+)\) "
        r"Annual Water Rates \[\$/yr\] Reported Water (?:Usage|Demand) 4,?000 gal/mo(?:\*hh| Use) "
        rf"Median {money} ({money}) Mean {money} ({money}) St\. Dev\. {money} {money} "
        rf"Minimum {money} ({money}) Maximum {money} ({money})", text)
    require(match and values and len(values) == int(match[1]), "Ohio sample count does not reconcile")
    published = [float(n.replace(",", "")) for n in match.groups()[1:]]
    computed = [median(values), mean(values), min(values), max(values)]
    # Appendix C rounds each bill to dollars. Table 2 reports cents.
    require(all(abs(a-b) <= .505 for a, b in zip(published, computed)), "Ohio summary mismatch")


def extract(raw, year, url, counties):
    parsed = []
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        require(1 <= len(doc) <= 200, "Unexpected Ohio report length")
        cover = " ".join(doc[0].get_text().split())
        require(cover.startswith(f"{year} Ohio Sewer and Water Rate Survey ") and
                "Ohio Environmental Protection Agency" in cover, "Ohio issuer or survey year mismatch")
        sections = []
        for page in doc:
            lines = [s.strip() for s in page.get_text().splitlines() if s.strip()]
            if not lines:
                continue
            if lines[0].startswith("Appendix C") and "System Name" in lines[:5]:
                for system, county, cost in table(lines, year):
                    parsed.append((system, county, cost, page.number + 1))
            elif len(sections) < 15:
                sections.append(" ".join(lines))
    reconcile([r[2] for r in parsed], " ".join(sections))
    names = Counter(r[0].casefold() for r in parsed)
    for system, county, cost, page in parsed:
        place = counties.get(county.upper())
        if not place or names[system.casefold()] != 1 or cost <= 0:
            continue
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 &'.,()/-]{0,68}", system):
            continue
        named = re.search(r"^([A-Za-z ]+) (?:County|Co\.)(?: |$)", system)
        if named and named[1].upper() in counties and named[1].upper() != county.upper():
            continue
        yield dict(place=place, topic="water-price", date=str(year), kind="tariff", value=cost,
                   unit="USD / year", title=f"{system} · 4,000 gal/month",
                   text=f"Ohio EPA calculated ${cost:,} a year for a household using 4,000 gallons of water "
                        "each month. This system example excludes sewer and stormwater.",
                   source=f"Ohio EPA · Residential water survey, Appendix C, PDF p. {page}",
                   url=url + "#page=" + str(page))


def collect(areas):
    try:
        page = fetch(INDEX).decode("utf-8")
    except (requests.RequestException, ValueError) as exc:
        print("Survey index unavailable, checking Ohio EPA annual files:", type(exc).__name__)
        page = ""
    counties = county_keys(areas, "OH")
    candidates = defaultdict(lambda: defaultdict(list))
    for year, url in editions(page, date.today().year).items():
        try:
            rows = list(extract(fetch(url), year, url, counties))
        except Exception as exc:
            print(f"Ohio EPA {year} unavailable: {str(exc)[:95]}")
            continue
        print(f"Ohio EPA {year}: {len(rows)} verified residential water rows")
        for row in rows:
            candidates[row["place"]][row["title"]].append(row)
    require(candidates, "No Ohio survey verified")
    output = []
    for place, names in sorted(candidates.items()):
        # Prefer recent, repeated observations, breaking ties by system name.
        selected = min(names, key=lambda name: (-int(names[name][-1]["date"]), -len(names[name]), name))
        output.extend(names[selected])
    print(f"Ohio EPA: {len(output)} observations in {len(candidates)} counties")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    data = collect(json.loads((SHARED / "areas.json").read_text())["groups"])
    args.output.write_text(json.dumps(data, separators=(",", ":")) + "\n")
