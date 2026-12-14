"""Match Northern Virginia utility records to independently mapped buildings.

Fairfax bills are dated by issue. Use the four actual statements issued in a
calendar year, with an adjacent bill confirming the cadence. Loudoun's separate
water-benefit ledger can yield a lead, never a bill or a water-use quantity.
"""

import csv
import io
import json
import re
from collections import defaultdict
from datetime import UTC, date, datetime
from email.utils import parsedate_to_datetime
from itertools import pairwise

import requests
from shapely.geometry import Point, shape

if __package__:
    from . import discover_bills as billing
else:
    import discover_bills as billing


FAIRFAX = "https://services1.arcgis.com/ioennV6PpG5Xodq0/arcgis/rest/services/Address_Points/FeatureServer/0/query"
LOUDOUN = "https://logis.loudoun.gov/gis/rest/services/COL/LandRecords/MapServer/2/query"
BENEFITS = "https://www.datacenterwaterleaks.com/data/wateroffsets.csv"
UTILITY = "Fairfax Water Water Authority"
ERRORS = (ValueError, KeyError, IndexError, TypeError, AttributeError, requests.RequestException, csv.Error)


def note(result, url, title, count, mapping):
    result["sources"].append({"url": url, "title": title, "rows": count, "mapping": mapping})


def normalize(value):
    words = value.upper().replace(".", "").split()
    if words:
        words[-1] = billing.SUFFIXES.get(words[-1], words[-1])
    return " ".join(words)


def inventory():
    # Use every building, including ones already covered. Removing them before
    # the spatial join would make shared premises appear unique.
    outlines = defaultdict(list)
    sites = {
        s["id"]
        for s in json.loads((billing.DATA / "us-census-index.json").read_text())
        if s["state"] == "VA"
    }
    details = json.loads((billing.DATA / "registry-details.json").read_text())
    for f in json.loads((billing.DATA / "footprints-us.json").read_text())["features"]:
        key = f["properties"]["facilityId"]
        if key in sites and f["properties"]["zoneKind"] == "building":
            outlines[key].append(shape(f["geometry"]))
    streets = {k: normalize(v.get("streetAddress") or "") for k, v in details.items() if k in sites}
    return outlines, streets


def premises(result, url, addresses, outlines):
    # Only numeric house numbers enter the ArcGIS filter. Compare every suffix
    # (including building letters), town and ZIP supplied by the source locally.
    nums = sorted({m[1] for s in addresses if (m := re.match(r"^([0-9]{1,6})\b", s))})
    if not nums:
        raise ValueError("No numbered civic addresses")
    fairfax = url == FAIRFAX
    records = []
    for i in range(0, len(nums), 20):
        chunk = nums[i : i + 20]
        clause = (
            "STREET_NUM in (" + ",".join(f"'{n}'" for n in chunk) + ")"
            if fairfax
            else "AD_ADDRESS in (" + ",".join(chunk) + ")"
        )
        fields = (
            "ADDRESS_1,ADDRESS_STATUS,PARCEL_PIN"
            if fairfax
            else "AM_STD_BASE_ADDRESS,AM_TOWN,AM_ZIP,AD_MCPI,AD_POINT_TYPE"
        )
        records.extend(billing.features(url, f="json", where=clause, outFields=fields, outSR=4326))
    if not records:
        raise ValueError("Empty county address layer")
    county = "Fairfax" if fairfax else "Loudoun"
    note(
        result,
        url,
        county + " County address points",
        len(records),
        "Exact service address and unique point inside an individual IM3 building",
    )
    points = defaultdict(list)
    for f in records:
        a = f["attributes"]
        if fairfax:
            if a["ADDRESS_STATUS"] != "Current":
                continue
            street, pin = normalize(a["ADDRESS_1"]), a["PARCEL_PIN"]
        else:
            if a["AD_POINT_TYPE"] != "2":
                continue
            street = normalize(f"{a['AM_STD_BASE_ADDRESS']} {a['AM_TOWN']} {a['AM_ZIP']}")
            pin = a["AD_MCPI"]
        if street in addresses:
            points[street].append((pin, f.get("geometry")))
    for street, matches in points.items():
        if len(matches) != 1:
            continue
        pin, xy = matches[0]
        if not pin or not xy:
            continue
        pt = Point(xy["x"], xy["y"])
        inside = [k for k, geoms in outlines.items() for g in geoms if g.contains(pt)]
        if len(inside) == 1 and len(outlines[inside[0]]) == 1:
            yield inside[0], street, pin


def ledger(text):
    rows = csv.DictReader(io.StringIO(text), strict=True)
    if rows.fieldnames != billing.FIELDS:
        raise ValueError("Unexpected water billing schema or units")
    bills = defaultdict(list)
    for r in rows:
        if None in r or None in r.values():
            raise ValueError("Malformed utility row")
        if r["Utility"].strip() == UTILITY:
            day = datetime.strptime(r["Date"].split()[0], "%m/%d/%Y").date()
            bills[normalize(r["Location"])].append((day, r["Company"].strip(), r["Gallons"]))
    if not bills:
        raise ValueError("No Fairfax Water statements")
    return bills, rows.line_num - 1


def year_billed(entries, released):
    # Fairfax Water's quarterly rule is published at https://www.fairfaxwater.org/node/403 .
    # Require an observed sequence including the preceding quarter. Never
    # multiply a partial year or combine several meters in one quarter.
    for year in sorted({d.year for d, _, _ in entries if d.year < released.year}, reverse=True):
        rows = sorted(e for e in entries if date(year - 1, 10, 1) <= e[0] <= date(year, 12, 31))
        if len(rows) != 5 or [(d.year, (d.month - 1) // 3) for d, _, _ in rows] != [(year - 1, 3)] + [
            (year, q) for q in range(4)
        ]:
            continue
        if len({name for _, name, _ in rows}) != 1 or not rows[0][1]:
            continue
        if not all(76 <= (b[0] - a[0]).days <= 106 for a, b in pairwise(rows)):
            continue
        if not 350 <= (rows[-1][0] - rows[0][0]).days <= 380:
            continue
        if all(re.fullmatch("[0-9]{1,13}", g) for _, _, g in rows):
            gallons = sum(int(g) for _, _, g in rows[1:])
            if gallons > 0:
                return year, gallons, rows


def verify(text, street, period):
    """Reparse the second download by position, independently total each dated bill."""
    year, gallons, rows = period
    reader = csv.reader(io.StringIO(text), strict=True)
    if next(reader, None) != billing.FIELDS:
        return False
    readings = []
    for name, utility, address, raw_date, value, _, _ in reader:
        if utility.strip() != UTILITY or normalize(address) != street:
            continue
        month, day, y = map(int, raw_date.split()[0].split("/"))
        if y == year or (y == year - 1 and month >= 10):
            readings.append((date(y, month, day), name.strip(), value))
    return rows == sorted(readings) and gallons == sum(int(v) for d, _, v in readings if d.year == year)


def permit_for(site, street, registry, permits):
    # Some EPA records list a common mailing address such as 4101-A.
    # Require an actual state permit listing this building code and any
    # sibling code that also claims the billing address.
    code = re.fullmatch(r"Amazon IAD[- ]?(\d+)", site["name"], re.IGNORECASE)
    if not code:
        return None
    addresses = {registry.get(site["id"]) or street}
    siblings = {k for k, v in registry.items() if v == street and k != site["id"]}
    if siblings:
        addresses.add(street)
    if len(addresses) != 1:
        return None
    numbers = {code[1]}
    for k in siblings:
        sibling = re.fullmatch(r"im3-va-amazon-iad-?(\d+)", k)
        if not sibling:
            return None
        numbers.add(sibling[1])
    matches = []
    for record in permits:
        if normalize(record.get("FAC_L_ADDR_1") or "") not in addresses:
            continue
        title = record["PLA_NAME"].upper()
        groups = re.findall(r"\bIAD[- ]?(\d+(?:/\d+)*)\b", title)
        ids = {n for g in groups for n in g.split("/")}
        if "AMAZON" in title and numbers <= ids and (street in addresses or len(ids) > 1):
            matches.append(record["PLA_REG_NUM"])
    return matches[0] if len(matches) == 1 else None


def fairfax(result, targets, outlines, registry, today):
    first = billing.get(billing.BILLS)
    released = parsedate_to_datetime(first.headers["Last-Modified"]).date()
    if released > today:
        raise ValueError("Future utility release")
    bills, count = ledger(first.content.decode("utf-8-sig"))
    note(
        result,
        billing.BILLS,
        "Virginia utility bills",
        count,
        "Fairfax Water, Company and Location to service address, four quarterly Date and Gallons rows per calendar year",
    )
    permits = [p for group in billing.state_permits().values() for p in group]
    note(
        result,
        billing.AIR_SITES,
        "Virginia DEQ data center permits",
        len(permits),
        "Facility street and individual IAD code in the permit name",
    )
    second = billing.get(billing.BILLS).content.decode("utf-8-sig")
    grouped = defaultdict(list)
    for key, street, pin in premises(result, FAIRFAX, bills, outlines):
        if key in targets:
            grouped[key].append((street, pin))
    for key, matches in grouped.items():
        if len(matches) != 1:
            result["matches"][key] = "Multiple billing addresses inside one mapped building."
            continue
        street, pin = matches[0]
        period = year_billed(bills[street], released)
        if not period:
            result["matches"][key] = (
                f"{street} lacks a full year of unique quarterly bills with a prior billing date."
            )
            continue
        year, gallons, rows = period
        site = targets[key]
        permit = permit_for(site, street, registry, permits)
        if (
            not permit
            or site["operator"].upper() != rows[0][1].upper()
            or site["operator"].upper() != "AMAZON"
        ):
            result["matches"][key] = (
                f"{street} lacks agreement between the billed operator, registry and Virginia permit."
            )
            continue
        if not verify(second, street, period):
            result["failures"].append(f"Unconfirmed Fairfax bill dates or amounts at {street}")
            continue
        identity = (
            f"Fairfax County’s service address point on parcel {pin} falls inside only the {site['name']} building. "
            f"Virginia DEQ permit {permit} lists its code."
        )
        if registry.get(key) and registry[key] != street:
            identity += (
                f" The permit and registry use {registry[key]} for multiple buildings. "
                f"The bill uses {street}. The county point links that address to this building."
            )
        result["claims"].append(
            {
                "id": key,
                "metric": "annualWaterMgy",
                "value": gallons / 1_000_000,
                "epistemic": "reported",
                "asOf": f"{year}-12-31",
                "reviewed": today.isoformat(),
                "identity": identity,
                "basis": f"Fairfax Water billed Amazon {gallons:,} gallons at {street} on four quarterly statements issued in {year}, dated {rows[1][0]} through {rows[-1][0]}. The year refers to billed supply at this address. Meter periods can cross calendar years.",
                "source": {
                    "title": f"Fairfax Water bills, {street}, {year}",
                    "url": billing.BILLS,
                    "publisher": "Data Center Water Leaks",
                    "kind": "public_reporting",
                    "date": released.isoformat(),
                },
            }
        )


def loudoun(result, targets, outlines):
    rows = csv.DictReader(io.StringIO(billing.get(BENEFITS).content.decode("utf-8-sig")), strict=True)
    if rows.fieldnames != [
        "Company",
        "Project",
        "Partner ",
        "Watershed",
        "Category",
        "Date",
        "Gallons",
        "X",
        "Y",
    ]:
        raise ValueError("Unexpected Loudoun benefit ledger")
    addresses = {
        normalize(r["Project"])
        for r in rows
        if r["Company"] == "Amazon"
        and r["Category"] == "Recycled Water"
        and r["Partner "].strip() == "Loudoun County -Central System"
    }
    note(
        result,
        BENEFITS,
        "Water benefit projects",
        rows.line_num - 1,
        "Amazon recycled-water project addresses only. No benefit volume counts as water supply.",
    )
    for key, street, _ in premises(result, LOUDOUN, addresses, outlines):
        if key in targets and targets[key]["operator"].upper() == "AMAZON":
            result["matches"][key] = (
                f"{street} appears in a recycled-water benefit ledger without a verified utility delivery."
            )


def collect(targets):
    result = {"claims": [], "review": [], "failures": [], "sources": [], "matches": {}}
    missing = {
        s["id"]: s
        for s in targets
        if s["state"] == "VA" and s.get("peakOrAvgWaterMgd") is None and s.get("annualWaterMgy") is None
    }
    if not missing:
        return result
    outlines, registry = inventory()
    try:
        fairfax(result, missing, outlines, registry, datetime.now(UTC).date())
    except ERRORS as error:
        result["failures"].append(f"Fairfax bills: {error}")
    try:
        loudoun(result, missing, outlines)
    except ERRORS as error:
        result["failures"].append(f"Loudoun water leads: {error}")
    return result
