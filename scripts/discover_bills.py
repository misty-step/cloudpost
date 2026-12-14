"""Discover annual billed water at Prince William County data center premises.

The public billing compilation's coordinates are rounded. Match exact civic
addresses to county premise points and tax parcels, then use individual IM3
building outlines. A campus outline or a nearest neighbour cannot identify a bill.
"""

import calendar
import csv
import io
import json
import re
import time
from collections import defaultdict
from datetime import date, datetime, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from pathlib import Path

import requests
from shapely.geometry import Point, shape

DATA = Path(__file__).resolve().parents[1] / "src" / "data"
BILLS = "https://www.datacenterwaterleaks.com/data/wateruse.csv"
CATASTRE = "https://gisweb.pwcva.gov/arcgis/rest/services/GTS/Cadastral/MapServer"
AIR_SITES = "https://gisdata.deq.virginia.gov/arcgis/rest/services/public/EDMA/MapServer/294/query"
UTILITY = "Prince William Water Authority"
FIELDS = ["Company", "Utility", "Location", "Date", "Gallons", "X", "Y"]
SUFFIXES = {
    "ROAD": "RD",
    "DRIVE": "DR",
    "BOULEVARD": "BLVD",
    "AVENUE": "AVE",
    "HIGHWAY": "HWY",
    "COURT": "CT",
    "STREET": "ST",
}


def address(raw):
    parts = raw.upper().strip().rstrip(".").split()
    if not parts or not parts[0].isdigit():
        return ""
    parts[-1] = SUFFIXES.get(parts[-1], parts[-1])
    return " ".join(parts)


def get(url, **params):
    for attempt in range(2):
        try:
            response = requests.get(url, params=params, allow_redirects=False, timeout=(8, 30))
        except (requests.Timeout, requests.ConnectionError):
            if attempt:
                raise
        else:
            if response.status_code == 200:
                return response
            if attempt or response.status_code not in (502, 503, 504):
                raise ValueError(f"{url} returned HTTP {response.status_code}")
        time.sleep(1)


def features(url, **params):
    payload = get(url, **params).json()
    if payload.get("error") or payload.get("exceededTransferLimit") or "features" not in payload:
        raise ValueError(f"Incomplete geographic data from {url}")
    return payload["features"]


def monthly(text, today):
    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames != FIELDS:
        raise ValueError("Unexpected water bill columns or units")
    readings = defaultdict(lambda: defaultdict(list))
    for r in reader:
        if r["Utility"].strip() != UTILITY:
            continue
        # Keep the complete service address, including any suite or phase.
        key = address(r["Location"])
        if not key:
            continue
        day = datetime.strptime(r["Date"].split()[0], "%m/%d/%Y").date()
        month = 12 * day.year + day.month - 1
        if month < 12 * today.year + today.month - 1:
            readings[key][month].append((r["Company"].strip(), r["Gallons"]))
    if not readings:
        raise ValueError("No Prince William monthly data")
    return readings


def annual(readings):
    """Prefer a complete calendar year, otherwise the latest closed twelve months."""
    for end in sorted(readings, key=lambda m: (m % 12 == 11, m), reverse=True):
        months = range(end - 11, end + 1)
        if any(len(readings.get(m, ())) != 1 for m in months):
            continue
        names = {readings[m][0][0] for m in months}
        raw = [readings[m][0][1] for m in months]
        if (
            len(names) != 1
            or not next(iter(names))
            or not all(re.fullmatch(r"\d+(?:\.\d+)?", v) for v in raw)
        ):
            continue
        gallons = sum(Decimal(v) for v in raw)
        if gallons > 0:
            return end, names.pop(), gallons
    return None


def independent_totals(text):
    """Reparse a second response by column position and sum integer tenths of a gallon."""
    reader = csv.reader(io.StringIO(text))
    if next(reader, None) != FIELDS:
        raise ValueError("Water verification columns changed")
    totals = defaultdict(list)
    for name, utility, street, when, value, _, _ in reader:
        if utility.strip() != UTILITY:
            continue
        month, _, year = map(int, when.split()[0].split("/"))
        if not re.fullmatch(r"\d+(?:\.\d)?", value):
            tenths = None
        else:
            whole, _, part = value.partition(".")
            tenths = 10 * int(whole) + int(part or 0)
        totals[address(street), year, month].append((name.strip(), tenths))
    return totals


def corroborates(totals, street, end, company, gallons, original):
    total = 0
    for m in range(end, end - 12, -1):
        rows = totals.get((street, m // 12, m % 12 + 1), [])
        if len(rows) != 1 or rows[0][0] != company or rows[0][1] is None:
            return False
        if rows[0][1] != Decimal(original[m][0][1]) * 10:
            return False
        total += rows[0][1]
    return total == gallons * 10


def county(streets):
    """Fetch the county's two independent layers, preserving duplicate address and parcel records."""
    points, parcels = defaultdict(list), defaultdict(list)
    numbers = sorted({s.split()[0] for s in streets})
    for start in range(0, len(numbers), 64):
        where = "StreetNumber in (" + ",".join(numbers[start : start + 64]) + ")"
        for f in features(
            CATASTRE + "/0/query",
            f="json",
            where=where,
            outFields="Address,StreetNumber,StreetName,StreetType,PremiseAddressStatus,GPIN",
            outSR=4326,
        ):
            info = f["attributes"]
            street = address(info.get("Address") or "")
            if street in streets and info["PremiseAddressStatus"] in ("Permanent", "Planned"):
                points[street].append((info["GPIN"], Point(f["geometry"]["x"], f["geometry"]["y"])))
    pins = sorted({pin for candidates in points.values() for pin, _ in candidates if pin})
    for start in range(0, len(pins), 16):
        chunk = pins[start : start + 16]
        if not all(re.fullmatch(r"[0-9.-]+", pin) for pin in chunk):
            raise ValueError("Invalid county parcel identifier")
        query = "GPIN in (" + ",".join(f"'{pin}'" for pin in chunk) + ")"
        for f in features(
            CATASTRE + "/5/query",
            f="geojson",
            where=query,
            outFields="FullAddressShort,GPIN,CAMA_OWNER_CUR,UseDescription",
            outSR=4326,
        ):
            info = f["properties"]
            parcels[info["GPIN"]].append((info, shape(f["geometry"])))
    if not points or not parcels:
        raise ValueError("Empty Prince William address or parcel response")
    return points, parcels


def state_permits():
    records = features(
        AIR_SITES,
        f="json",
        where="STATUS_GROUP = 'Active' AND PLA_DATA_CENTER_YN = 'Y'",
        outFields="PLA_NAME,PLA_REG_NUM,FAC_L_ADDR_1",
        returnGeometry="false",
    )
    if not records:
        raise ValueError("Empty Virginia DEQ data center permit list")
    permits = defaultdict(list)
    for f in records:
        info = f["attributes"]
        permits[address(info["FAC_L_ADDR_1"] or "")].append(info)
    return permits


def grouped_permit(permits, street, name):
    # EPA can list a common mailing address for multiple Amazon buildings.
    # Accept this only where Virginia DEQ actually lists the individual code.
    code = re.fullmatch(r"Amazon IAD[- ]?(\d+)", name, re.I)
    if not code:
        return None
    for permit in permits.get(street, []):
        title = permit["PLA_NAME"]
        codes = set(re.findall(r"\bIAD[- ]?(\d+)\b", title, re.I))
        if "AMAZON" in title.upper() and len(codes) > 1 and code[1] in codes:
            return permit["PLA_REG_NUM"]
    return None


def buildings():
    sites = {
        r["id"]: r for r in json.loads((DATA / "us-census-index.json").read_text()) if r["state"] == "VA"
    }
    details = json.loads((DATA / "registry-details.json").read_text())
    outlines = json.loads((DATA / "footprints-us.json").read_text())["features"]
    shapes = {}
    for f in outlines:
        key = f["properties"]["facilityId"]
        if (
            key in sites
            and sites[key]["county"] in ("Prince William County", "Prince William")
            and f["properties"]["zoneKind"] == "building"
        ):
            shapes.setdefault(key, []).append(shape(f["geometry"]))
    known = {
        r["id"]
        for r in json.loads((DATA / "site-evidence.json").read_text())
        if r["metric"] in ("peakOrAvgWaterMgd", "annualWaterMgy")
    }
    known.update(
        k
        for k, r in sites.items()
        if r.get("peakOrAvgWaterMgd") is not None or r.get("annualWaterMgy") is not None
    )
    registry = {k: address(details.get(k, {}).get("streetAddress") or "") for k in sites}
    return sites, shapes, registry, known


def identify(street, company, point, parcel, info, inventory, permits):
    sites, shapes, registry, known = inventory
    if not parcel.is_valid or not parcel.covers(point):
        return None
    inside = {key for key, geometry in shapes.items() if any(parcel.contains(g.centroid) for g in geometry)}
    exact = {key for key in inside if any(g.contains(point) for g in shapes[key])}
    primary = address(info["FullAddressShort"] or "") == street
    if len(exact) == 1:
        site = next(iter(exact))
        method = "exact county premise point inside the building"
    elif not exact and len(inside) == 1 and primary:
        site = next(iter(inside))
        if not all(parcel.covers(g) for g in shapes[site]):
            return None
        method = "assessor street and one building wholly within the parcel"
    else:
        return None
    if site in known:
        return None
    if len(shapes[site]) != 1:
        return site, None, "More than one mapped building shares the site ID"
    name = sites[site]["name"]
    operator = sites[site]["operator"].upper()
    owner = (info["CAMA_OWNER_CUR"] or "").upper()
    match = f"Prince William parcel {info['GPIN']} at {street}, {method}."
    if registry[site] and registry[site] != street:
        if permits is None:
            return None
        permit = grouped_permit(permits, registry[site], name)
        if not permit:
            return site, None, f"County premise and registry address differ ({registry[site]})"
        match += f" Virginia DEQ {permit} lists this building under the registry's shared address."
    conflicting = [k for k, a in registry.items() if a == street and k != site]
    if any(k in known for k in conflicting):
        return None
    if conflicting:
        if permits is None:
            return None
        permit = grouped_permit(permits, street, name)
        if not permit:
            return site, None, "A separate registry record claims the same service address"
        match += f" Virginia DEQ {permit} groups this building with others at the registered address."
    if not (info["UseDescription"] or "").lower().startswith("datacenter"):
        return site, None, "County does not classify this tax parcel as a data center"
    if operator.startswith("REGISTRY COLOCATION"):
        if not primary:
            return site, None, "Unnamed operator and no exact assessor address"
    elif not company.upper().startswith(operator):
        # A billed customer and a facility operator can be different parties.
        # Require an independent link between the parcel owner and the operator.
        if operator not in owner:
            return site, None, f"Billing name {company} differs from operator {sites[site]['operator']}"
        match += " The assessor identifies the facility operator in the owner name."
    return site, match, None


def month_date(index):
    year, month = divmod(index, 12)
    return date(year, month + 1, calendar.monthrange(year, month + 1)[1])


def collect():
    result = {"claims": [], "review": [], "failures": []}
    today = datetime.now(timezone.utc).date()
    try:
        original = get(BILLS)
        readings = monthly(original.content.decode("utf-8-sig"), today)
        periods = {a: v for a, rows in readings.items() if (v := annual(rows))}
        if not periods:
            raise ValueError("No complete annual statements")
        modified = parsedate_to_datetime(original.headers["Last-Modified"]).date()
        if modified > today:
            raise ValueError("Billing release has a future date")
        points, parcels = county(readings)
        inventory = buildings()
        try:
            permits = state_permits()
        except (ValueError, KeyError, requests.RequestException) as error:
            result["failures"].append(f"Virginia DEQ: {error}")
            permits = None
        check = independent_totals(get(BILLS).content.decode("utf-8-sig"))
        candidates = defaultdict(list)
        for street, (end, company, gallons) in sorted(periods.items()):
            if len(points.get(street, [])) != 1:
                continue
            pin, point = points[street][0]
            if len(parcels.get(pin, [])) != 1:
                continue
            info, parcel = parcels[pin][0]
            match = identify(street, company, point, parcel, info, inventory, permits)
            if not match:
                continue
            site, identity, problem = match
            if problem:
                result["review"].append({"id": site, "reason": f"{street}: {problem}", "url": BILLS})
                continue
            if (
                not corroborates(check, street, end, company, gallons, readings[street])
                or month_date(end) > modified
            ):
                result["failures"].append(f"Billing period or amount could not be confirmed for {site}")
                continue
            period = f"{month_date(end - 11):%B %Y} through {month_date(end):%B %Y}"
            candidates[site].append(
                {
                    "id": site,
                    "metric": "annualWaterMgy",
                    "value": float(gallons / 1_000_000),
                    "epistemic": "reported",
                    "asOf": month_date(end).isoformat(),
                    "reviewed": today.isoformat(),
                    "identity": identity,
                    "basis": f"Prince William Water billed {gallons:,} gallons at {street} from {period}. "
                    f"The public dataset lists {company} for all 12 monthly bills at this address.",
                    "source": {
                        "title": f"Prince William Water bills, {street}, {period}",
                        "publisher": "Data Center Water Leaks",
                        "url": BILLS,
                        "kind": "public_reporting",
                        "date": modified.isoformat(),
                    },
                }
            )
        for site, matches in candidates.items():
            if len(matches) == 1:
                result["claims"].append(matches[0])
            else:
                result["review"].append(
                    {"id": site, "reason": "Multiple service addresses match this building", "url": BILLS}
                )
    except (
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        AttributeError,
        requests.RequestException,
        csv.Error,
    ) as error:
        result["failures"].append(f"Virginia bills: {error}")
    return result
