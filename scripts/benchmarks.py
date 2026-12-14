#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = ["requests==2.34.2", "shapely==2.2.0", "openpyxl==3.1.5"]
# ///
"""Recheck reviewed annual benchmarks and pass changes to the verifier.

Run with uv run scripts/benchmarks.py or Python with the dependencies above.
Writes a research receipt only. Missing or invalid published observations and
failed downloads return a nonzero status after all sources have been tried.
"""

import argparse
import csv
import io
import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import openpyxl
import requests
from shapely.geometry import Point, shape

DATA = Path(__file__).resolve().parents[1] / "src" / "data"
BILLS = "https://www.datacenterwaterleaks.com/data/wateruse.csv"
PREMISES = "https://gisweb.pwcva.gov/arcgis/rest/services/GTS/Cadastral/MapServer/0/query"
CHI = "https://data.cityofchicago.org/resource/xq83-jr8c.csv"
LA = "https://data.lacity.org/resource/9yda-i4ya.csv"
CEC = "https://www.energy.ca.gov"
RELEASES = CEC + "/programs-and-topics/programs/building-energy-benchmarking-program"
WATER = "annualWaterMgy"
POWER = "annualElectricityMwh"

# Reviewed building identities, separate from the values in site-evidence.json.
# Utility address -> site and billing company. Property ID -> site and street.
# A new tenant, a different address or a nearby building needs a fresh review.
PRINCE_WILLIAM = {
    "10100 Harry J Parrish Blvd Bldg 2": ("im3-va-cloudhq-mcc2", "CloudHQ"),
    "10281 Tanner Way": ("im3-va-amazon-iad-102", "Amazon"),
    "10301 Tanner Way": ("im3-va-amazon-iad-101", "Amazon"),
    "10321 Tanner Way": ("im3-va-amazon-iad-100", "Amazon"),
    "10880 Airman Ave": ("im3-va-cloudhq-mcc1", "CloudHQ"),
    "11150 Thomasson Barn Rd": ("im3-va-amazon-iad-133", "Amazon"),
    "11200 Thomasson Barn Rd": ("im3-va-amazon-iad-132", "Amazon"),
    "11660 Hayden Rd": (
        "peeringdb-6344-iron-mountain-data-center-manassas-va-2",
        "Iron Mountain Data Centers",
    ),
    "11680 Hayden Rd": ("im3-va-iron-mountain-va-1", "Iron Mountain Data Centers"),
    "14495 John Marshall Hwy": ("im3-va-amazon-iad-195", "Amazon"),
    "7060 Wellington Rd": ("im3-va-amazon-iad-73", "Amazon"),
    "7070 Wellington Rd": ("im3-va-amazon-iad-74", "Amazon"),
    "7400 Infantry Ridge Rd": ("im3-va-equinix-dc14", "Equinix"),
    "8190 Bethlehem Rd": ("im3-va-amazon-iad-96", "Amazon"),
    "8210 Bethlehem Rd": ("im3-va-amazon-iad-85", "Amazon"),
    "8217 Linton Hall Road": ("peeringdb-4760-digital-realty-gnv-8217-linton-hall", "Digital Realty"),
    "9040 Freedom Center Blvd": ("im3-va-amazon-iad-130", "Amazon"),
    "9400 Godwin Dr": ("im3-va-qts-manassas-dc1", "QTS Data Centers"),
    "9420 Godwin Dr": ("im3-va-qts-manassas-dc2", "QTS Data Centers"),
    "9450 Godwin Dr": ("im3-va-qts-manassas-dc3", "QTS Data Centers"),
    "9680 Innovation Dr": ("im3-va-amazon-iad-104", "Amazon"),
    "9740 Hornbaker Road": ("im3-va-stack-nva02b", "Amazon"),
    "9740 Innovation Dr": ("im3-va-aws", "Amazon"),
    "9750 Hornbaker Road": ("im3-va-stack-nva02a", "Amazon"),
}

CHICAGO = {
    "101185": ("im3-il-lakeside-technology-center", "350 E Cermak"),
    "157158": ("im3-il-qts-chicago", "2800 S. Ashland Ave"),
    "168367": ("im3-il-digital-realty-ord11", "600 S Federal St"),
    "255504": ("peeringdb-3014-tierpoint-chicago-polk", "601 W Polk St"),
}

LOS_ANGELES = {
    "483200839242": ("peeringdb-966-800-south-hope", "800 S HOPE ST"),
    "483693839668": ("im3-ca-drt-lax10", "600 W 7TH ST"),
    "484256839921": ("im3-ca-one-wilshire", "624 S GRAND AVE"),
    "490167843620": ("im3-ca-uspo-terminal-annex", "900 N ALAMEDA ST"),
}

CALIFORNIA = {
    "10858160": ("peeringdb-800-lightedge-san-diego-2-san2", "9725 scranton road"),
    "12530047": ("im3-ca-coresite-sv7", "3020 coronado drive"),
    "1557726": ("im3-ca-one-wilshire", "624 south grand avenue"),
    "16822870": ("im3-ca-ragingwire-ca3", "1625 west national drive"),
    "21382172": ("peeringdb-1698-sungard-as-sacramento", "11085 sun center drive"),
    "24218504": ("peeringdb-2980-databank-irvine-sna1", "17222 von karman avenue"),
    "24218505": ("peeringdb-10933-databank-irvine-sna2", "17400 von karman avenue"),
    "25789255": ("im3-ca-qts-santa-clara-2", "2807 mission college boulevard"),
    "2591054": ("im3-ca-kaiser-data-center", "2600 napa valley corporate drive"),
    "26965391": ("im3-ca-hurricane-electric-fremont-2", "48233 warm springs boulevard"),
    "27391355": ("peeringdb-6669-centersquare-los-angeles-lax4", "2301 west 120th street"),
    "27391356": ("peeringdb-6670-centersquare-los-angeles-lax5", "2681 kelvin ave"),
    "28411914": ("im3-ca-cologix-santa-clara-sv1-data-center", "2050 martin avenue"),
    "3423162": ("im3-ca-coresite-sv2", "1656 mccarthy boulevard"),
    "34530614": ("peeringdb-11927-t5-siliconvalley", "39800 eureka drive"),
    "3994487": ("im3-ca-coresite-sv4", "2972 stender way"),
    "4162425": ("im3-ca-ragingwire-ca2", "1312 striker avenue"),
    "4162477": ("im3-ca-ragingwire-ca1", "1200 striker avenue"),
    "4751064": ("im3-ca-digital-realty", "720 2nd street"),
    "4751425": ("im3-ca-365-main-street-data-center", "365 main street"),
    "4751426": ("im3-ca-digital-realty-san-francisco-sfo10", "200 paul ave"),
    "4752714": ("im3-ca-drt-lax12", "2260 east el segundo boulevard"),
    "4752732": ("im3-ca-drt-lax10", "600 west 7th street"),
    "4755349": ("im3-ca-digital-realty-silicon-valley-sjc11", "3011 lafayette street"),
    "4755573": ("im3-ca-digital-realty-silicon-valley-sjc10", "1100 space park drive"),
    "4938124": ("peeringdb-2643-centersquare-silicon-valley-sfo1", "2401 walsh avenue"),
    "4938943": ("peeringdb-2645-centersquare-silicon-valley-sfo2", "4700 old ironsides drive"),
    "4939020": ("peeringdb-2653-centersquare-silicon-valley-sfo3", "1400 kifer road"),
    "56973692": ("im3-ca-lumen-santa-clara", "3045 raymond street"),
    "57661592": ("im3-ca-csquare-sfo4", "1550 space park drive"),
    "6007591": ("peeringdb-966-800-south-hope", "800 south hope street"),
    "6180476": ("im3-ca-digital-realty-silicon-valley-sc1", "2220 de la cruz boulevard"),
    "6369001": ("peeringdb-4675-digital-realty-sjc-3205-alfred-st", "3205 alfred street"),
    "6863431": ("peeringdb-378-ocdc-orange-county-datacenter-santa-ana", "1400 south grand avenue"),
    "6873058": ("im3-ca-qts-sacramento", "1100 north market boulevard"),
    "69598492": ("im3-ca-coresite-sv9", "2915 stender way"),
    "99881887": ("im3-ca-serverfarm-lax1", "444 north nash street"),
}


def number(raw):
    value = Decimal(str(raw))
    if not value.is_finite() or value < 0:
        raise ValueError("invalid annual quantity")
    return value


class Review:
    def __init__(self, published):
        self.now = datetime.now(timezone.utc)
        self.published = {(r["id"], r["metric"]): r for r in published}
        self.checked = []
        self.candidates = []
        self.skipped = []
        self.failures = []
        self.sources = []

    def attempt(self, name, operation, *args):
        try:
            operation(self, *args)
        except Exception as exc:
            self.failures.append({"source": name, "reason": str(exc)[:350]})

    def get(self, url, **params):
        # All hosts are fixed here. The release index can supply only numeric
        # media IDs and paths matching the annual workbook naming convention.
        response = requests.get(url, params=params, timeout=(10, 60), allow_redirects=False)
        self.sources.append(
            {
                "url": response.url,
                "status": response.status_code,
                "lastModified": response.headers.get("Last-Modified"),
            }
        )
        if response.status_code != 200:
            raise ValueError(f"HTTP {response.status_code} at {url}")
        return response.content

    def record(self, site, metric, year, value, url, evidence):
        current = self.published.get((site, metric))
        as_of = f"{year}-12-31"
        if year >= self.now.year:
            self.skipped.append(f"{site} {year} is still open")
            return
        if current and current["asOf"] > as_of:
            return
        entry = {
            "id": site,
            "metric": metric,
            "asOf": as_of,
            "value": float(value),
            "url": url,
            "basis": evidence,
        }
        if current and as_of == current["asOf"]:
            self.checked.append(entry)
            if current["value"] == entry["value"] and current["source"]["url"] == url:
                return
            entry = {**entry, "reason": "revised value or citation"}
        else:
            entry["reason"] = "new reporting period" if current else "new observation"
        self.candidates.append(entry)

    def finish(self):
        checked = {(r["id"], r["metric"]) for r in self.checked}
        for key, row in self.published.items():
            if row["source"]["url"].startswith((BILLS, CHI, LA, CEC + "/sites/")) and key not in checked:
                self.failures.append(
                    {
                        "source": row["source"]["url"],
                        "reason": f"Could not verify {key[0]} {key[1]} for {row['asOf']}",
                    }
                )
        return {
            "checkedAt": self.now.isoformat(),
            "sources": self.sources,
            "checked": self.checked,
            "candidates": self.candidates,
            "skipped": self.skipped,
            "failures": self.failures,
        }


def prince_william(review):
    # The FOIA compilation's rounded coordinates can hit adjacent buildings.
    # Resolve full civic addresses from the county and check site outlines.
    rows = csv.DictReader(io.StringIO(review.get(BILLS).decode("utf-8-sig")))
    bills = defaultdict(list)
    for row in rows:
        address = row["Location"].strip()
        if row["Utility"].strip() != "Prince William Water Authority" or address not in PRINCE_WILLIAM:
            continue
        day = datetime.strptime(row["Date"], "%m/%d/%Y %H:%M")
        if day.year >= 2025:
            bills[address, day.year].append((day.month, row["Company"].strip(), row["Gallons"]))
    if not bills:
        raise ValueError("No utility records matched")
    numbers = ",".join(sorted({a.split()[0] for a in PRINCE_WILLIAM}))
    data = json.loads(
        review.get(
            PREMISES, f="json", where=f"StreetNumber in ({numbers})", outFields="Address,GPIN", outSR="4326"
        )
    )
    if data.get("exceededTransferLimit") or not data.get("features"):
        raise ValueError("Incomplete GIS address response")
    points = defaultdict(list)
    for feature in data["features"]:
        points[feature["attributes"]["Address"].upper()].append(feature)
    details = json.loads((DATA / "registry-details.json").read_text())
    outlines = json.loads((DATA / "footprints-us.json").read_text())["features"]
    polygons = [(f["properties"]["facilityId"], shape(f["geometry"])) for f in outlines]
    for (address, year), readings in sorted(bills.items()):
        site, company = PRINCE_WILLIAM[address]
        if sorted(month for month, _, _ in readings) != list(range(1, 13)):
            review.skipped.append(f"{address} {year} lacks 12 distinct monthly bills")
            continue
        if any(name != company for _, name, _ in readings):
            review.skipped.append(f"{address} {year} billing company changed")
            continue
        street = address.removesuffix(" Bldg 2").upper().replace(" ROAD", " RD")
        if len(points[street]) != 1:
            review.skipped.append(f"{address} needs an exact county premise")
            continue
        feature = points[street][0]
        registry = details.get(site, {}).get("streetAddress", "").upper()
        for full, short in (("BOULEVARD", "BLVD"), ("ROAD", "RD"), ("DRIVE", "DR")):
            registry = registry.replace(full, short)
        if registry:
            if registry != street:
                review.skipped.append(f"{address} conflicts with registry street {registry}")
                continue
            match = "registry street"
        else:
            p = Point(feature["geometry"]["x"], feature["geometry"]["y"])
            if {key for key, poly in polygons if poly.contains(p)} != {site}:
                review.skipped.append(f"{address} does not uniquely match a footprint")
                continue
            match = "unique facility outline"
        gallons = sum(number(qty) for _, _, qty in readings)
        review.record(
            site,
            WATER,
            year,
            gallons / 1_000_000,
            BILLS,
            f"{company}, {address}, {gallons} gallons in 12 bills. "
            f"County parcel {feature['attributes']['GPIN']}, {match}.",
        )


def municipal(review, url, identities):
    chicago = url == CHI
    key, date = ("id", "data_year") if chicago else ("building_id", "program_year")
    field = "primary_property_type" if chicago else "primary_property_1"
    query = {"$where": f"upper({field}) = 'DATA CENTER'", "$limit": 10000}
    data = list(csv.DictReader(io.StringIO(review.get(url, **query).decode("utf-8-sig"))))
    if not data or len(data) == 10000:
        raise ValueError("Empty or truncated building benchmark")
    groups = defaultdict(list)
    for row in data:
        if row[key] in identities:
            groups[row[key], int(row[date])].append(row)
    for (prop, year), records in sorted(groups.items()):
        site, address = identities[prop]
        r = records[0]
        current_address = r["address" if chicago else "building_address"]
        single = r["of_buildings" if chicago else "number_of_buildings"] == "1"
        filed = r["reporting_status"].startswith("Submitted") if chicago else r["compliance"] == "COMPLIED"
        if len(records) != 1 or current_address != address or not single or not filed:
            review.skipped.append(f"{site} {year} changed address, building count or filing status")
            continue
        source = f"{url}?{key}={prop}&{date}={year}"
        water = r["water_use_kgal" if chicago else "water_use"]
        if water and water != "Not Available":
            review.record(site, WATER, year, number(water) / 1000, source, f"{address}, {water} kgal")
        if chicago and r["electricity_use_kbtu"]:
            kbtu = number(r["electricity_use_kbtu"])
            review.record(site, POWER, year, round(kbtu / 3412, 3), source, f"{address}, {kbtu} kBtu")


def california(review, year, url):
    workbook = openpyxl.load_workbook(io.BytesIO(review.get(url)), read_only=True, data_only=True)
    try:
        rows = workbook.worksheets[0].iter_rows(values_only=True)
        if not str(next(rows)[0]).startswith(f"Information Reported for {year},"):
            raise ValueError("Unexpected report year")
        next(rows)
        header = next(rows)
        needed = {
            0: "Portfolio Manager Property ID",
            3: "Address 1",
            8: "Primary Property Type - Portfolio Manager-Calculated",
            12: "Electricity Use - Grid Purchase (kBtu)",
            30: "Used Estimated Energy Values",
            31: "Alert - Energy Meter has less than 12 full calendar months of data",
            34: "Year Ending",
            35: "Number of Buildings",
        }
        if any(header[i] != label for i, label in needed.items()):
            raise ValueError("California workbook columns or units changed")
        groups = defaultdict(list)
        for row in rows:
            if str(row[0]) in CALIFORNIA:
                groups[str(row[0])].append(row)
        if not groups:
            raise ValueError("No reviewed California properties in workbook")
        for prop, records in sorted(groups.items()):
            site, address = CALIFORNIA[prop]
            r = records[0]
            if (
                len(records) != 1
                or r[3] != address
                or r[8] != "Data Center"
                or r[12] is None
                or str(r[30]).lower() not in ("false", "0", "no")
                or r[31] != "Ok"
                or not str(r[34]).startswith(f"{year}-12-31")
                or int(r[35]) != 1
            ):
                review.skipped.append(f"{site} {year} changed identity or failed annual meter checks")
                continue
            # ENERGY STAR Portfolio Manager Thermal Energy Conversions, table 1.
            kbtu = number(r[12])
            review.record(
                site,
                POWER,
                year,
                round(kbtu / 3412, 3),
                url,
                f"Property {prop}, {address}, {kbtu} kBtu of purchased grid electricity",
            )
    finally:
        workbook.close()


def newer_releases(review):
    index = review.get(RELEASES).decode()
    matches = re.findall(
        r'href="(?:https://www.energy.ca.gov)?/media/(\d+)">Download submitted (\d{4}) benchmarking', index
    )
    if not matches:
        raise ValueError("No California workbook links found")
    for media, label in matches:
        year = int(label)
        if year <= 2025 or year >= review.now.year:
            continue
        page = review.get(f"{CEC}/media/{media}").decode()
        path = re.search(rf'href="(/sites/default/files/\d{{4}}-\d{{2}}/{year}_Download_ADA\.xlsx)"', page)
        if not path:
            raise ValueError(f"Missing annual workbook for {year}")
        review.attempt(f"California {year}", california, year, CEC + path.group(1))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("out/research/benchmarks.json"))
    args = parser.parse_args()
    review = collect()
    result = review.finish()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    print(
        f"{len(review.checked)} benchmarks checked, {len(review.candidates)} candidates, "
        f"{len(review.failures)} failures. See {args.output}"
    )
    return 1 if review.failures else 0


def collect():
    review = Review(json.loads((DATA / "site-evidence.json").read_text()))
    review.attempt("Prince William", prince_william)
    review.attempt("Chicago", municipal, CHI, CHICAGO)
    review.attempt("Los Angeles", municipal, LA, LOS_ANGELES)
    for year, folder in ((2024, "2025-10"), (2025, "2026-09")):
        url = f"{CEC}/sites/default/files/{folder}/{year}_Download_ADA.xlsx"
        review.attempt(f"California {year}", california, year, url)
    review.attempt("California releases", newer_releases)
    return review


if __name__ == "__main__":
    raise SystemExit(main())
