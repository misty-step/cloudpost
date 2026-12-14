# /// script
# requires-python = ">=3.11"
# dependencies = ["openpyxl==3.1.5", "pymupdf==2.2"]
# ///
"""Rebuild one municipal example per Texas county. Review the diff before shipping.

Texas Municipal League residential water surveys, 2017–25 PDFs and 2026 workbook:
https://www.tml.org/Archive.aspx?AMID=40 and https://www.tml.org/Archive.aspx?AMID=38
The Comptroller workbook is used only to verify city/county names, never utility service territories.
"""
import argparse
from collections import defaultdict
from io import BytesIO
import json
from pathlib import Path
import re
from statistics import median
from urllib.request import urlopen

import openpyxl
import pymupdf

ROOT = Path(__file__).resolve().parents[1] / "src/shared"
REPORTS = [115, 107, 158, 166, 186, 194, 207, 213, 217, 220]
CROSSWALK = "https://comptroller.texas.gov/taxes/sales/docs/city-rates.xlsx"


def fetch(cache, name, url):
    if cache and (cache / name).exists():
        return (cache / name).read_bytes()
    with urlopen(url, timeout=30) as res:
        data = res.read(8_000_001)
        if len(data) > 8_000_000:
            raise ValueError(f"Oversized survey {name}")
    return data


def sheet(data):
    book = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True)
    try:
        yield from book.worksheets[0].values
    finally:
        book.close()


def geographic_index(data):
    rows = sheet(data)
    header = next(rows)
    if (header[0], header[3]) != ("CityName", "CountyName"):
        raise ValueError("Unexpected Texas Comptroller columns")
    counties = defaultdict(set)
    for city, _, _, county, *_ in rows:
        if city and county:
            counties[city.strip()].add(county.strip())
    return counties


def pdf_rows(data, year):
    # Each report prints 5,000 gal before 10,000 gal and/or commercial
    # 50,000 gal. Check that order and the right edge of the currency column.
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        title = " ".join(doc[0].get_text().split())
        if not title.startswith(f"Residential and Commercial Water Costs Details {year} "):
            raise ValueError(f"Wrong title or year in {year}")
        for page in doc:
            words = page.get_text("words")
            header = [(round(x), text) for x, y, _, _, text, *_ in words if y < 135]
            if not (any(330 < x < 370 and t == "5,000" for x, t in header)
                    and any(x > 430 and t == "50,000" for x, t in header)):
                raise ValueError(f"Unexpected fee columns in {year}, page {page.number + 1}")
            for _, y, right, _, value, *_ in words:
                if not (373 < right < 401 and re.fullmatch(r"\d+\.\d\d", value)):
                    continue
                city = " ".join(w[4] for w in words if abs(w[1] - y) < 2 and w[0] < 173)
                if city and float(value) > 0:
                    yield city, float(value), page.number + 1


def workbook_rows(data):
    rows = sheet(data)
    columns, basis = next(rows), next(rows)
    if (columns[0] != "City" or columns[1] != "Does the city provide and bill for water?"
            or columns[3] != "Monthly cost for residential water use for 5,000 gallons (based on 3/4-inch water meter)"
            or basis[3] != "(including base rate)"):
        raise ValueError("Unexpected monthly water bill definition")
    for city, bills, _, raw, *_ in rows:
        value = re.fullmatch(r"\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*", str(raw))
        if bills == "Yes" and city and value and float(value[1]) > 0:
            yield city.strip(), float(value[1]), None


def collect(cache):
    areas = json.loads((ROOT / "areas.json").read_text())["groups"]
    counties = {v["name"].removesuffix(" County"): k for k, v in areas.items() if v["state"] == "TX"}
    index = geographic_index(fetch(cache, "city.xlsx", CROSSWALK))
    cities = defaultdict(dict)
    conflicts = set()
    for year, report in enumerate(REPORTS, 2017):
        raw = fetch(cache, str(report), f"https://www.tml.org/Archive.aspx?ADID={report}")
        rows = workbook_rows(raw) if year == 2026 else pdf_rows(raw, year)
        for city, value, page in rows:
            if len(index[city]) != 1 or not index[city].intersection(counties):
                continue
            if year in cities[city] and cities[city][year]["value"] != value:
                conflicts.add(city)
            cities[city][year] = {"value": value, "report": report, "page": page}
    candidates = defaultdict(list)
    for city, points in cities.items():
        if city in conflicts or len(points) < 3 or max(points) < 2023:
            continue
        values = [point["value"] for point in points.values()]
        # Hold an entire series with a possible unit mismatch out of this sample.
        # Never remove an isolated peak and calculate a change across it.
        if min(values) < median(values) / 2 or max(values) > median(values) * 2:
            continue
        place = counties[next(iter(index[city]))]
        candidates[place].append(city)
    result = {}
    for place, names in sorted(candidates.items()):
        city = min(names, key=lambda name: (-len(cities[name]), -max(cities[name]), name))
        result[place] = {"city": city, "bills": cities[city]}
    if len(result) < 25:
        raise ValueError("Incomplete Texas sample")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, help="Previously downloaded, unmodified reports")
    parser.add_argument("--output", type=Path, default=ROOT / "waterRatesData.json")
    args = parser.parse_args()
    args.output.write_text(json.dumps(collect(args.cache), separators=(",", ":")) + "\n")
