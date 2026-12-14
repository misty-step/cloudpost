"""Annual residential water examples from the MWRA Advisory Board's national comparison."""
import argparse
from collections import defaultdict
import csv
from datetime import date
from decimal import Decimal
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import zipfile

import pymupdf

from local_history import CENSUS, ROOT, county_lookup, get
from local_official import HEADERS

BOARD = "https://www.mwraadvisoryboard.com/"
GAZETTEER = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip"
DIGEST = "49644173a453469d9bd77fb7a493b027f87567e209edaf2078aac7543ac2ee29"
HEADING = "COMPARATIVE ANNUAL RESIDENTIAL WATER & SEWER CHARGES FOR\nMAJOR UNITED STATES CITIES"
BASIS = "Water and sewer charges based on an annual water consumption of 120 HCF"


def dollars(raw):
    if not re.fullmatch(r"\$[1-9]\d{0,2}(?:,\d{3})?\.\d\d", raw):
        raise ValueError("Invalid dollar column")
    n = Decimal(raw[1:].replace(",", ""))
    if n > 25000:
        raise ValueError("Unexpected amount")
    return n


def parse(text, year):
    if f"{HEADING}\n{year}\n{BASIS}" not in text:
        raise ValueError("Unknown year, units or table")
    lines = text.strip().splitlines()
    end = lines.index("AVERAGE")
    if lines[:4] != ["Water", "Sewer", "Combined", "Change"] or end < 104 or (end-4) % 5:
        raise ValueError("Unexpected city comparison")
    cities = {}
    for i in range(4, end, 5):
        city = lines[i]
        if city in cities or not re.fullmatch(r"-?\d+\.\d+%", lines[i+4]):
            raise ValueError("Duplicate city or misaligned bill")
        cities[city] = tuple(map(dollars, lines[i+1:i+4]))
    # Reproduce all three printed averages. The national panel excludes the two local rows.
    panel = [row for city,row in cities.items() if city not in {"Boston, MA", "MWRA Service Area"}]
    for col, expected in enumerate(lines[end+1:end+4]):
        if (sum(row[col] for row in panel)/len(panel)).quantize(Decimal(".01")) != dollars(expected):
            raise ValueError("Printed average does not match the city rows")
    # Never use the percentage column, which concerns combined service and can be inconsistent.
    return {city:water for city, (water,sewer,total) in cities.items()
            if city != "MWRA Service Area" and water+sewer == total}


def locations(raw, locate):
    if sha256(raw).hexdigest() != DIGEST:
        raise ValueError("Unknown place edition")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        lines = archive.read("2025_Gaz_place_national.txt").decode("utf-8").splitlines()
    points = defaultdict(list)
    for row in csv.DictReader(lines, delimiter="|"):
        name = row["NAME"]
        if name == "Urban Honolulu CDP":
            city = "Honolulu"
        elif name.endswith((" city", " city (balance)")):
            city = name.removesuffix(" (balance)").removesuffix(" city").replace("St. ", "Saint ")
        else:
            continue
        points[city+", "+row["USPS"]].append(row)

    def lookup(city):
        if len(points[city]) != 1:
            return None
        point, = points[city]
        return locate(dict(state_abbrev=point["USPS"], jurisdiction_type="City",
                           longitude=point["INTPTLONG"], latitude=point["INTPTLAT"]))
    return lookup


def survey(pdf, year, url, lookup):
    with pymupdf.open(stream=pdf, filetype="pdf") as doc:
        if not 20 <= len(doc) <= 400:
            raise ValueError("Unexpected survey size")
        (page, text), = [(p.number+1, t) for p in doc if HEADING in (t := p.get_text())]
    for city, bill in parse(text, year).items():
        place = lookup(city)
        if not place:
            continue
        yield dict(place=place, topic="water-price", kind="tariff", date=str(year),
                   title=f"{city} · 12,000 cubic feet", value=float(bill), unit="USD / year",
                   source="MWRA Advisory Board · City comparison", url=f"{url}#page={page}",
                   text=f"The {year} survey gives an annual residential water charge for {city} at 12,000 cubic feet. "
                        "Sewer is excluded. The Census reference point places the city on this page. Service can cross county lines.")


def discover():
    home = get(BOARD, headers=HEADERS).decode()
    years = {2024, 2025}
    for y in re.findall(r"/document-library/(20\d\d)-annual-water-and-sewer-retail-rate-survey/", home):
        if 2025 < int(y) <= date.today().year:
            years.add(int(y))
    for year in sorted(years):
        index = BOARD + f"document-library/{year}-annual-water-and-sewer-retail-rate-survey/"
        links = set(re.findall(re.escape(BOARD) + r"wp-content/uploads/20\d\d/\d\d/[A-Za-z0-9_-]+\.pdf", get(index, headers=HEADERS).decode()))
        url, = [u for u in links if str(year) in u.rsplit("/",1)[1] and "survey" in u.lower()]
        yield year, url


def run():
    groups = json.loads((ROOT / "shared/areas.json").read_text())["groups"]
    lookup = locations(get(GAZETTEER), county_lookup(groups, get(CENSUS, 15000000)))
    records = []
    for year, url in discover():
        rows = list(survey(get(url, 20000000, headers=HEADERS), year, url, lookup))
        if len(rows) < 20:
            raise ValueError("Insufficient matching cities")
        records.extend(rows)
    return records


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    rows = run()
    print(len(rows), "annual city bills")
    args.output.write_text(json.dumps(rows))
