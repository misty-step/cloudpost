"""Discover survey releases and check utility-level examples for county pages.

Texas uses a reported residential bill, with the Comptroller only for geography.
California uses the Board's assessment year and recomputes the published ratio.
Neither sample describes all households in a county.
"""
import argparse
import json
import re
import ssl
import sys
from collections import defaultdict
from contextlib import closing
from datetime import date
from decimal import Decimal
from html import unescape
from io import BytesIO
from pathlib import Path
from urllib.request import HTTPRedirectHandler, HTTPSHandler, build_opener

import certifi
import openpyxl

if __package__:
    from .meter_writer import require, validate_archive
else:
    from meter_writer import require, validate_archive

SHARED = Path(__file__).resolve().parents[1] / "src/shared"
TML = "https://www.tml.org"
TEXAS = TML + "/229/Water-Wastewater-Survey-Results"
DIRECTORY = "https://comptroller.texas.gov/taxes/sales/docs/city-rates.xlsx"
BOARD = "https://www.waterboards.ca.gov/drinking_water/certlic/drinkingwater/"


class FixedPublisher(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Unexpected redirect from water survey publisher")


def fetch(url):
    # Callers only construct URLs from fixed templates and validated numeric IDs.
    tls = HTTPSHandler(context=ssl.create_default_context(cafile=certifi.where()))
    with build_opener(FixedPublisher, tls).open(url, timeout=25) as res:
        require(res.status == 200, f"HTTP {res.status}")
        data = res.read(8_000_001)
        require(len(data) <= 8_000_000, "Oversized water rate release")
        return data


def workbook(data):
    validate_archive(data)
    book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
    for ws in book:
        if not (0 < (ws.max_row or 0) <= 20000 and 0 < (ws.max_column or 0) <= 110):
            book.close()
            raise ValueError("Unexpected workbook size")
    return closing(book)


def money(raw):
    match = re.fullmatch(r"\s*\$?\s*(\d{1,3}(?:\.\d{1,2})?)\s*", str(raw))
    if match:
        value = Decimal(match[1])
        if 0 < value < 1000:
            return value
    return None


def county_keys(areas, state):
    return {area["name"].removesuffix(" County").upper(): key
            for key, area in areas.items() if area["state"] == state and len(area["fips"]) == 5}


def release(links):
    by_year = defaultdict(set)
    for year, link in links:
        if 2020 <= int(year) <= date.today().year:
            by_year[int(year)].add(link)
    require(by_year, "No dated release")
    year = max(by_year)
    require(len(by_year[year]) == 1, "Conflicting release links")
    return year, next(iter(by_year[year]))


def sample(candidates):
    # Each municipality/system is an example. Select by reported size, never price.
    records = []
    for place, rows in sorted(candidates.items()):
        for _, row in sorted(rows, key=lambda item: (-item[0], item[1]["title"]))[:2]:
            records.append(dict(row, place=place, topic="water-price", kind="tariff", unit="USD / month"))
    return records


def tx_index(rows):
    header = next(rows)
    require(header[0] == "CityName" and header[3] == "CountyName", "Unexpected city directory")
    counties = defaultdict(set)
    for city, _, _, county, *_ in rows:
        if city and county:
            counties[city.strip().upper()].add(county.strip().upper())
    return counties


def tx_survey(rows, totals, counties, places, year, url, existing):
    columns, basis = next(rows), next(rows)
    require(columns[:4] == ("City", "Does the city provide and bill for water?", "Number of water customers",
                            "Monthly cost for residential water use for 5,000 gallons (based on 3/4-inch water meter)")
            and basis[3] == "(including base rate)", "Unrecognized water charge")
    responses = defaultdict(list)
    providers = 0
    for city, bills, customers, amount, *_ in rows:
        if not city:
            continue
        providers += bills == "Yes"
        responses[city.strip().upper()].append((city.strip(), bills, customers, amount))
    require((sum(map(len, responses.values())), providers) == totals,
            "Survey participation differs from the publisher's summary")
    result = defaultdict(list)
    for key, replies in responses.items():
        if len(replies) != 1 or len(counties.get(key, ())) != 1:
            continue
        place = places.get(next(iter(counties[key])))
        city, bills, customers, raw = replies[0]
        cost = money(raw)
        if not place or bills != "Yes" or cost is None or not 5 <= cost <= 250:
            continue
        if not re.fullmatch(r"[A-Za-z][A-Za-z .'-]{0,60}", city):
            continue
        prior = existing.get(place, {})
        if prior.get("city") == city and str(year) in prior["bills"]:
            continue  # Already charted. A revised amount must not silently replace it.
        customers = str(customers).replace(",", "").strip()
        size = int(customers) if re.fullmatch(r"\d{1,7}", customers) else 0
        if size == cost:
            # A count repeated in the adjacent bill field may be a copy error.
            continue
        result[place].append((size, dict(
            title=f"{city} · 5,000 gallons", value=float(cost), date=str(year),
            text=f"{city} reported ${cost:.2f} per month for 5,000 gallons of residential water on a ¾-inch meter. "
                 "This city example includes the base rate and excludes sewer.",
            source="Texas Municipal League · City water survey", url=url)))
    return sample(result)


def texas(areas):
    index = unescape(fetch(TEXAS).decode("utf-8"))
    archives = re.findall(
        r'href="/Archive\.aspx\?AMID=(\d+)"[^>]*>\s*(20\d\d) Water & Wastewater Survey Results',
        index, re.I)
    year, archive = release((year, archive) for archive, year in archives)
    totals = re.findall(rf"(\d+) cities participated in the {year} survey, with (\d+) reporting that they provide water service", index)
    require(len(totals) == 1, "Missing independent participant counts")
    listing = unescape(fetch(TML + "/Archive.aspx?AMID=" + archive).decode("utf-8"))
    ids = set(re.findall(rf'href="Archive\.aspx\?ADID=(\d+)"[^>]*>\s*<span>{year} Water & Wastewater Survey Results\s*</span>',
                         listing, re.I))
    require(len(ids) == 1, "No unique annual survey")
    url = TML + "/ArchiveCenter/ViewFile/Item/" + next(iter(ids))
    with workbook(fetch(DIRECTORY)) as directory:
        counties = tx_index(directory.worksheets[0].values)
    with workbook(fetch(url)) as book:
        require(len(book.worksheets) == 1, "Unexpected Texas survey layout")
        return tx_survey(book.worksheets[0].values, tuple(map(int, totals[0])), counties,
                         county_keys(areas, "TX"), year, url, json.loads((SHARED / "waterRatesData.json").read_text()))


def unique_systems(rows):
    index = {}
    for row in rows:
        if re.fullmatch(r"CA\d{7}", str(row[0])):
            index[row[0]] = None if row[0] in index else row
    return index


def ca_assessment(primary, secondary, places, year, url):
    left, right = next(primary), next(secondary)
    fields = ("PWSID", "Water System Name", "County", "Regulating Agency", "Type", "Size",
              "Number of Service Connections", "Population")
    charge = "Monthly Total Drinking Water Charges for 6 HCF"
    ratio = re.fullmatch(r"Extreme Water Bill \(Statewide Avg\. Water Rate \$(\d+\.\d{2})\)", str(right[10]))
    require(left[:8] == right[:8] == fields and left[8] == f"{year} SAFER Status"
            and left[11] == "Charge Customers for Water?" and right[9] == charge and ratio
            and left[12] == f"{charge} (Avg. ${ratio[1]})", "Water assessment basis changed")
    statewide = Decimal(ratio[1])
    result = defaultdict(list)
    checks = unique_systems(secondary)
    for pws, row in unique_systems(primary).items():
        ref = checks.get(pws)
        if not row or not ref or row[:8] != ref[:8] or row[4] != "COMMUNITY" or row[11] != "Yes":
            continue
        place = places.get(row[2])
        amount = money(row[12])
        percent = re.fullmatch(r"(\d{1,4}\.\d)%", str(ref[10]))
        if not place or not amount or money(ref[9]) != amount or not percent:
            continue
        # The Board rounds the statewide mean to cents and the ratio to tenths of a percent.
        if abs(Decimal(percent[1]) * statewide / 100 - amount) > statewide / 2000 + Decimal(percent[1]) / 20000:
            continue
        system = str(row[1]).strip()
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9. #&,/'()-]{1,74}", system):
            continue
        if type(row[6]) != int or row[6] <= 0:
            continue
        result[place].append((row[6], dict(
            title=f"{system} · 6 HCF", value=float(amount), date=str(year),
            text=f"The {year} assessment lists ${amount:.2f} a month for 600 cubic feet of residential drinking water "
                 f"({pws}). This system example uses earlier reports. The assessment year may differ from the rate year.",
            source="California State Water Board · Affordability assessment", url=url)))
    return sample(result)


def california(areas):
    page = fetch(BOARD + "needs.html").decode("utf-8")
    year, path = release((year, path) for path, year in re.findall(
        r'href="(documents/needs/(20\d\d)/\2affordability\.xlsx)"[^>]*>Affordability Assessment Data and Results',
        page, re.I))
    url = BOARD + path
    with workbook(fetch(url)) as book:
        return ca_assessment(book["Affordability Assessment"].values, book["Extreme Water Bill"].values,
                             county_keys(areas, "CA"), year, url)


def collect(areas):
    output = []
    for survey in (texas, california):
        try:
            rows = survey(areas)
            require(rows, "No verified municipal examples")
            print(f"{survey.__name__}: {len(rows)} examples in {len({r['place'] for r in rows})} counties",
                  file=sys.stderr)
            output.extend(rows)
        except Exception as exc:
            print(f"{survey.__name__} unavailable: {type(exc).__name__}: {str(exc)[:140]}", file=sys.stderr)
    require(output, "No water survey could be verified")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    records = collect(json.loads((SHARED / "areas.json").read_text())["groups"])
    args.output.write_text(json.dumps(records, separators=(",", ":")) + "\n")
