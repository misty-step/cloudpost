"""Collect final annual residential prices from EIA-861, preserving checked history.

Nightly: python scripts/impact-prices.py --previous previous-prices.json --output out/research/prices.json
For a full re-read of every source, add --rebuild and review the resulting diff.
Only numeric vectors keyed by known identifiers enter nightly publications.
--rebuild also creates impactPricesProviders.json alongside the candidate data for review.
"""

import argparse
from copy import deepcopy
from datetime import date
from io import BytesIO
import json
from pathlib import Path
import sys
import unicodedata
from zipfile import ZipFile

import requests
from openpyxl import load_workbook

BASELINE = Path(__file__).resolve().parents[1] / "src/shared/impactPricesData.json"
BASE = "https://www.eia.gov/electricity/data"
STATES = set(("US AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI "
              "MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY").split())
PROVIDERS = BASELINE.with_name("impactPricesProviders.json")
FIRST_UTILITY_YEAR = 2016


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def download(path):
    with requests.get(f"{BASE}/{path}", timeout=(6, 25), stream=True, allow_redirects=False) as response:
        require(response.status_code == 200, f"{path} returned HTTP {response.status_code}")
        buf = bytearray()
        for part in response.iter_content(65536):
            buf.extend(part)
            require(len(buf) <= 16_000_000, "Oversized EIA response")
    return BytesIO(buf)


def rows(stream, title):
    with ZipFile(stream) as workbook:
        require(sum(entry.file_size for entry in workbook.infolist()) <= 48_000_000, "Oversized spreadsheet")
    book = load_workbook(stream, read_only=True, data_only=True, keep_links=False)
    try:
        sheet = book[title]
        require(sheet.max_row <= 25_000 and sheet.max_column <= 128, f"Unexpected {title} dimensions")
        yield from sheet.iter_rows(values_only=True)
    finally:
        book.close()


def positive(x):
    return type(x) in (int, float) and 0 < x < 1e11


def price(x):
    return positive(x) and x < 200 and round(x, 2) == x


def state_prices(lines, first):
    sectors, metrics, units = next(lines), next(lines), next(lines)
    require(sectors[2] == "RESIDENTIAL" and metrics[2:6] == ("Revenues", "Sales", "Customers", "Price")
            and tuple(s.lower() for s in units[:6]) ==
            ("year", "state", "thousand dollars", "megawatthours", "count", "cents/kwh"),
            "Residential price columns changed")
    result = {}
    for row in lines:
        year, state, revenue, sales, _, value = row[:6]
        if state is None and all(v is None for v in row[1:6]):  # publisher notes
            continue
        if first == 1970 and type(year) is int and 1960 <= year <= 1969:
            continue  # the first publication expressly lacks prices before 1970
        require(state in STATES and type(year) is int and first <= year < date.today().year,
                f"Unexpected state price row for {state} in {year}")
        require(positive(sales) and positive(revenue) and price(value), f"Missing price for {state} in {year}")
        # Use the published price. The archived 1997/98 tables have small differences
        # from the revenue calculation for seven entries, all below 0.064 cents.
        tolerance = 0.064 if year in (1997, 1998) else 0.0051
        require(abs(100 * revenue / sales - value) <= tolerance, f"Inconsistent price for {state} in {year}")
        annual = result.setdefault(year, {})
        require(state not in annual, f"Duplicate {state} price for {year}")
        annual[state] = value
    require(result and set(result) == set(range(first, max(result) + 1)), "Missing annual release")
    require(all(set(year) == STATES for year in result.values()), "Incomplete annual release")
    return result


def utility_prices(lines, year):
    sectors, metrics, tags = next(lines), next(lines), next(lines)
    i = sectors.index("RESIDENTIAL")
    require(tags[:5] == ("Data Year", "Utility Number", "Utility Name", "Part", "Service Type")
            and tags[5].startswith("Data Type\nO = Observed") and tags[6] == "State"
            and metrics[i:i+3] == ("Revenues", "Sales", "Customers")
            and tags[i:i+3] == ("Thousand Dollars", "Megawatthours", "Count"), "Utility columns changed")
    by_provider = {}
    for row in lines:
        if row[4] != "Bundled" or row[6] not in STATES or type(row[1]) is not int:
            continue
        key = f"{row[6]}-{row[1]}"
        revenues, sales, customers = row[i:i+3]
        # No averaging across balancing areas, imputation, or division by zero.
        if (key in by_provider or row[0] != year or row[3] != "A" or row[5] != "O"
                or not all(map(positive, (revenues, sales, customers))) or not isinstance(row[2], str)):
            by_provider[key] = None
            continue
        value = round(100 * revenues / sales, 2)
        by_provider[key] = (row[2].strip(), value) if price(value) else None
    return {k: v for k, v in by_provider.items() if v}


def normalize(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isalnum())


def territories(lines, year):
    # Match exact normalized place names within the state. Keep independent
    # city suffixes so that Baltimore City never matches Baltimore County.
    index = {}
    groups = json.loads(BASELINE.with_name("areas.json").read_text())["groups"]
    for place, row in groups.items():
        if len(row["fips"]) != 5:
            continue
        name = row["name"]
        for suffix in [" County", " Parish", " Borough", " Municipality", " Census Area"]:
            name = name.removesuffix(suffix)
        key = (row["state"], normalize(name))
        require(key not in index, f"Ambiguous census place {name}")
        index[key] = place
    fields = next(lines)
    j = fields.index("State")
    require(fields[j+1] == "County" and fields[:2] == ("Data Year", "Utility Number"),
            "Unexpected territory file")
    linked = set()
    midamerican = set()
    for row in lines:
        if row[0] != year or type(row[1]) is not int or not isinstance(row[j+1], str):
            continue
        state, county = row[j], normalize(row[j+1])
        key = f"{state}-{row[1]}"
        if key == "IA-12341":
            midamerican.add(county)
        if (state, county) in index:
            linked.add((key, index[state, county]))
    # The city itself names MidAmerican. Check county presence every year.
    # https://www.wdm.iowa.gov/residents/utilities
    if {"polk", "dallas"} <= midamerican:
        linked.add(("IA-12341", "west-des-moines"))
    return linked


def providers(year, last):
    folder = "zip" if year == last else "archive/zip"
    with ZipFile(download(f"eia861/{folder}/f861{year}.zip")) as files:
        def sheet(name, title):
            entry = files.getinfo(f"{name}_{year}.xlsx")
            require(entry.file_size < 5_000_000, "Oversized utility workbook")
            return rows(BytesIO(files.read(entry)), title)

        covered = territories(sheet("Service_Territory", "Counties" if year == 2016 else "Counties_States"), year)
        prices = utility_prices(sheet("Sales_Ult_Cust", "States"), year)
        matches = {(key, place) for key, place in covered if key in prices}
        require(matches, f"Empty utility release for {year}")
        return prices, matches


def rebuild_utilities(last):
    eligible, values = None, {}
    for year in range(FIRST_UTILITY_YEAR, last + 1):
        providers_now, linked = providers(year, last)
        eligible = eligible & linked if eligible is not None else linked
        for key, (_, value) in providers_now.items():
            values.setdefault(key, []).append(value)
    metadata = {}
    for key, place in sorted(eligible):
        metadata.setdefault(key, {"name": providers_now[key][0], "places": []})["places"].append(place)
    return {key: values[key] for key in metadata}, metadata


def append_utilities(old, last, metadata):
    values = deepcopy(old["utilities"])
    for year in range(old["through"] + 1, last + 1):
        providers_now, linked = providers(year, last)
        for key, history in values.items():
            # A missing observation, merger or change in coverage leaves this
            # provider's history intact for review. Never bridge a missing year.
            if (len(history) == year - FIRST_UTILITY_YEAR and key in providers_now
                    and providers_now[key][0] == metadata[key]["name"]
                    and all((key, place) in linked for place in metadata[key]["places"])):
                history.append(providers_now[key][1])
    return values


def validate(data, previous, metadata):
    require(type(data) is dict and set(data) == {"through", "states", "utilities"}, "Unexpected fields")
    last = data["through"]
    require(type(last) is int and 2025 <= last < date.today().year, "Expected a final annual EIA release")
    for group, keys, first in (("states", STATES, 1970), ("utilities", set(metadata), FIRST_UTILITY_YEAR)):
        require(type(data[group]) is dict and set(data[group]) == keys, f"Unexpected {group}")
        for key, values in data[group].items():
            minimum = 2025 if group == "utilities" else last
            require(type(values) is list and minimum - first + 1 <= len(values) <= last - first + 1
                    and all(map(price, values)),
                    f"Incomplete {key} history")
            if previous:
                old = previous[group][key]
                require(values[:len(old)] == old, f"Published history changed for {key}, review revision")


def refresh(old, metadata):
    def read(period, first):
        return state_prices(rows(download(f"state/xls/861/HS861%20{period}.xlsx"), "Total Electric Industry"), first)

    states = read("2010-", 2010)
    last = max(states)
    if not old:
        states.update(read("1960-1989", 1970))
        states.update(read("1990-2009", 1990))
    values = {key: ([] if not old else old["states"][key][:2010 - 1970]) for key in STATES}
    for year in sorted(states):
        for key, history in values.items():
            history.append(states[year][key])
    if old:
        utilities = append_utilities(old, last, metadata)
    else:
        utilities, metadata = rebuild_utilities(last)
    return {"through": last, "states": values, "utilities": utilities}, metadata


def save(output, data):
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix(".tmp")
    temp.write_text(json.dumps(data, sort_keys=True, separators=(",", ":")) + "\n")
    temp.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--rebuild", action="store_true", help="Read all historical releases for review")
    args = parser.parse_args()
    old = metadata = None
    if not args.rebuild:
        baseline = json.loads(BASELINE.read_text())
        old = json.loads(args.previous.read_text()) if args.previous and args.previous.exists() else baseline
        metadata = json.loads(PROVIDERS.read_text())
        validate(old, baseline, metadata)
    try:
        fresh, metadata = refresh(old, metadata)
        validate(fresh, old, metadata)
    except Exception as exc:
        if old:
            save(args.output, old)
            print(f"Preserving electricity prices through {old['through']}", file=sys.stderr)
        raise SystemExit(f"Could not verify annual prices. {exc}") from exc
    if args.rebuild:
        save(args.output.with_name(PROVIDERS.name), metadata)
    save(args.output, fresh)
    print(f"Verified US, 51 jurisdictions and {len(metadata)} utility histories, release {fresh['through']}")


if __name__ == "__main__":
    main()
