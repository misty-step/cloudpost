"""Discover single-building annual disclosures from municipal data portals.

City filings establish quantities. A separate Cloudpost registry address and
building identifier or an unambiguous outline establishes the site. Re-fetch
each selected filing by property and year before returning either measurement.
"""

import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import requests
from shapely.geometry import Point, shape

DATA = Path(__file__).resolve().parents[1] / "src" / "data"
WATER = "annualWaterMgy"
POWER = "annualElectricityMwh"
LIMIT = 5000


@dataclass(frozen=True)
class City:
    name: str
    state: str
    host: str
    dataset: str
    key: str
    year: str
    address: str
    zipcode: str
    use: str
    measures: tuple

    @property
    def url(self):
        return f"https://{self.host}/resource/{self.dataset}.json"


CHICAGO = City(
    "Chicago",
    "IL",
    "data.cityofchicago.org",
    "xq83-jr8c",
    "id",
    "data_year",
    "address",
    "zip_code",
    "primary_property_type",
    (
        (WATER, "water_use_kgal", "Water Use (kGal)"),
        (POWER, "electricity_use_kbtu", "Electricity Use (kBtu)"),
    ),
)
LA = City(
    "Los Angeles",
    "CA",
    "data.lacity.org",
    "9yda-i4ya",
    "building_id",
    "program_year",
    "building_address",
    "postal_code",
    "primary_property_1",
    ((WATER, "water_use", "TOTAL WATER USE (kgal)"),),
)
NYC = City(
    "New York",
    "NY",
    "data.cityofnewyork.us",
    "5zyy-y8am",
    "property_id",
    "report_year",
    "address_1",
    "postal_code",
    "primary_property_type",
    (
        (WATER, "water_use_all_water_sources", "Water Use (All Water Sources) (kgal)"),
        (POWER, "electricity_use_grid_purchase_1", "Electricity Use - Grid Purchase (kWh)"),
    ),
)
SEATTLE = City(
    "Seattle",
    "WA",
    "cos-data.seattle.gov",
    "teqw-tu6e",
    "osebuildingid",
    "datayear",
    "address",
    "zipcode",
    "epapropertytype",
    ((POWER, "electricity_kwh", "Electricity(kWh)"),),
)
KANSAS = City(
    "Kansas City",
    "MO",
    "data.kcmo.org",
    "p92b-cm6v",
    "benchmarking_id",
    "submission_year",
    "building_address",
    "building_zip",
    "primary_type",
    ((WATER, "water_use_all_water_sources", "Water Use (All Water Sources) (kgal)"),),
)
SAN_JOSE = City(
    "San José",
    "CA",
    "data.sanjoseca.gov",
    "ee0e571c-5007-4330-b3df-01ee5bdc91d3",
    "SAN JOSE BUILDING ID",
    "_calendar",
    "STREET",
    "ZIP CODE",
    "PRIMARY PROPERTY TYPE",
    (
        (WATER, "TOTAL WATER USE (kgal)", "TOTAL WATER USE (kgal)"),
        (POWER, "TOTAL ELECTRICITY USE (kWh)", "TOTAL ELECTRICITY USE (kWh)"),
    ),
)
CITIES = (CHICAGO, LA, NYC, SEATTLE, KANSAS, SAN_JOSE)
CKAN = "https://data.sanjoseca.gov/api/3/action/"
EPA = "https://echodata.epa.gov/echo/dfr_rest_services.get_dfr"

WORDS = {
    "SOUTH": "S",
    "NORTH": "N",
    "EAST": "E",
    "WEST": "W",
    "AVENUE": "AVE",
    "STREET": "ST",
    "BOULEVARD": "BLVD",
    "DRIVE": "DR",
    "PLACE": "PL",
    "ROAD": "RD",
    "SIXTH": "6TH",
    "EIGHTH": "8TH",
}


def street(address):
    # Preserve direction, house number, street type and unit designations.
    words = re.findall(r"[A-Z0-9]+(?:-[A-Z0-9]+)*", address.upper().replace("LA SALLE", "LASALLE"))
    return " ".join(WORDS.get(word, word) for word in words)


def registry():
    details = json.loads((DATA / "registry-details.json").read_text())
    sites = {s["id"]: s for s in json.loads((DATA / "us-census-index.json").read_text())}
    addresses = defaultdict(list)
    for key, site in sites.items():
        address = details.get(key, {}).get("streetAddress")
        if address:
            addresses[site["state"], street(address)].append(key)
    # The KC portal supplies coordinates even when the federal inventory
    # has no street address. Check every containing outline, never proximity.
    outlines = []
    for f in json.loads((DATA / "footprints-us.json").read_text())["features"]:
        key = f["properties"]["facilityId"]
        if sites.get(key, {}).get("state") == "MO":
            outlines.append((key, shape(f["geometry"])))
    return sites, details, addresses, outlines


def san_jose_identity(row, inventory):
    # Some registry street suffixes disagree with the local assessor.
    # Ignore only the suffix while finding candidates and require the federal
    # facility ID to confirm the full city street and postal code independently.
    sites, details, _, _ = inventory
    address = street(row["STREET"])
    matches = []
    for key, site in sites.items():
        if site["state"] != "CA":
            continue
        info = details.get(key, {})
        registry_street = street(info.get("streetAddress") or "")
        if not registry_street or registry_street.rsplit(" ", 1)[0] != address.rsplit(" ", 1)[0]:
            continue
        if info.get("zipcode") != row["ZIP CODE"]:
            continue
        matches.append(key)
    if len(matches) != 1:
        return None
    key = matches[0]
    frs = details[key].get("registryMetadata", {}).get("epaRegistryId")
    if not frs or not re.fullmatch(r"\d{12}", frs):
        return None
    record = download(EPA, p_id=frs, output="JSON")["Results"]
    if record["RegistryID"] == frs and any(
        r.get("EPASystem") == "FRS"
        and r.get("SourceID") == frs
        and street(r["FacilityStreet"]) == address
        and r["FacilityZip"] == row["ZIP CODE"]
        and r["FacilityCity"] == "SAN JOSE"
        and r["FacilityState"] == "CA"
        for r in record["Permits"]
    ):
        return (
            key,
            f"Registry EPA facility {frs} independently confirms {row['STREET']} and ZIP {row['ZIP CODE']} in San José.",
            None,
        )
    return key, None, "Federal facility record does not confirm the reported address"


def identify(city, row, inventory):
    """Return the independent match or a reason to withhold a plausible match."""
    sites, details, addresses, outlines = inventory
    if city == SAN_JOSE:
        return san_jose_identity(row, inventory)
    address = street(row[city.address])
    keys = addresses.get((city.state, address), [])
    if city == KANSAS:
        # The published column names are reversed. Assert local ranges before
        # using x as latitude and y as longitude.
        lon, lat = float(row["y_coordinate"]), float(row["x_coordinate"])
        if not (-95 < lon < -94 and 38 < lat < 40):
            raise ValueError("Kansas City coordinate order or region changed")
        point = Point(lon, lat)
        found = {key for key, polygon in outlines if polygon.contains(point)}
        if len(found) != 1:
            return None
        key = next(iter(found))
        original = details.get(key, {}).get("streetAddress")
        if (original and street(original) != address) or (keys and keys != [key]):
            return key, None, "City point conflicts with the registry street"
        if sites[key].get("mappedPolygonCount") != 1:
            return key, None, "City point falls inside a multi-building record"
        return (
            key,
            f"{row['building_name']} at {row[city.address]} falls inside one IM3 building outline in Kansas City.",
            None,
        )

    if not keys:
        return None
    if len(keys) != 1:
        # A benchmark naming the whole building belongs to that building
        # record, never to a colocated tenant.
        label = street(row.get("buildingname") or row.get("property_name") or "")
        buildings = [
            k
            for k in keys
            if "BUILDING" in street(sites[k]["name"]).split()
            and street(sites[k]["name"]) in label
            and sites[k].get("mappedPolygonCount") == 1
        ]
        if len(buildings) != 1:
            # Direct the ambiguity to the matching facility code, if one was filed.
            target = next((k for k in keys if label in street(sites[k]["name"]).split()), keys[0])
            return target, None, "Multiple registry facilities share this building"
        keys = buildings
    key = keys[0]
    site = sites[key]
    zipcode = str(details[key].get("zipcode") or "")[:5]
    if not zipcode or zipcode != str(row.get(city.zipcode) or "")[:5]:
        return key, None, "Street matches but the ZIP code is missing or inconsistent"
    # One tenant's address cannot establish ownership of an entire building's
    # meters. Require a code in the filing and inventory or a named building.
    name = street(site["name"])
    label = street(row.get("property_name") or row.get("buildingname") or row.get("organization") or "")
    codes = {w for w in name.split() if re.fullmatch(r"[A-Z]{2,5}\d{1,3}", w)}
    code = next((c for c in sorted(codes) if c in label.split()), None)
    building = len(name.split()) >= 2 and ("BUILDING" in name or name == address) and name in label
    if not code and not building:
        return key, None, "Street matches but the filing does not identify the registry facility or building"
    return (
        key,
        f"{code or site['name']} matches the registry name, {row[city.address]} and ZIP {zipcode}.",
        None,
    )


def eligible(city, row, metric):
    if row[city.use].strip().casefold() != "data center":
        return False
    if city == SAN_JOSE:
        return (
            row.get("ANNUAL BENCHMARKING STATUS") == "in compliance"
            and row.get("ANNUAL REPORTING YEAR") == str(int(row[city.year]) + 1)
            and row.get("CITY", "").casefold() == "san jose"
            and row.get("STATE") == "CA"
        )
    if city == KANSAS:
        return (
            row.get("submission_status_7") == "submitted"
            and row[city.year] == "2023"
            and row.get("building_city") == "Kansas City"
            and row.get("building_state") == "Missouri"
        )
    if city == SEATTLE:
        return (
            row.get("numberofbuildings") == "1"
            and row.get("compliancestatus") == "Compliant"
            and row.get("complianceissue") == "No Issue"
        )
    if city == CHICAGO:
        return row.get("of_buildings") == "1" and row.get("reporting_status") in (
            "Submitted",
            "Submitted Data",
        )
    if row.get("number_of_buildings") not in ("1", "1.0"):
        return False
    if city == LA:
        return row.get("compliance") == "COMPLIED"
    meter = "water" if metric == WATER else "energy"
    return (
        row.get("year_ending", "")[:10] == row[city.year] + "-12-31"
        and row.get("metered_areas_" + meter) == "Whole Property"
        and row.get("estimated_values_" + meter) == "No"
        and row.get("alert_" + meter + "_meter_has_less") == "Ok"
    )


def download(url, **params):
    # A slow portal should neither erase another city's results nor turn an
    # intermittent timeout into an empty disclosure.
    for attempt in range(2):
        try:
            response = requests.get(url, params=params, timeout=(12, 35), allow_redirects=False)
        except (requests.Timeout, requests.ConnectionError):
            if attempt:
                raise
            continue
        if response.status_code not in (502, 503, 504):
            break
    if response.status_code != 200:
        raise ValueError(f"HTTP {response.status_code} for {url}")
    return response.json()


def release(city, today):
    meta = download(f"https://{city.host}/api/views/{city.dataset}")
    labels = {col["fieldName"]: col["name"] for col in meta["columns"]}
    if meta["id"] != city.dataset or any(labels.get(col) != label for _, col, label in city.measures):
        raise ValueError("Published units or dataset changed")
    date = datetime.fromtimestamp(meta["rowsUpdatedAt"], UTC).date()
    if date > today:
        raise ValueError("Future release date")
    return date


def convert(metric, label, raw):
    if not re.fullmatch(r"\d{1,16}(?:\.\d{1,12})?", str(raw)):
        return None
    value = Decimal(str(raw))
    if value <= 0:
        return None
    if metric == WATER:
        return float(value / 1000), f"{value:,} thousand gallons of water"
    if label.endswith("(kBtu)"):
        return float(
            round(value / 3412, 3)
        ), f"{value:,} kBtu of electricity, converted at 3,412 kBtu per MWh"
    kind = "grid electricity" if "Grid Purchase" in label else "electricity"
    return float(value / 1000), f"{value:,} kWh of {kind}"


def jose_records(url):
    result = download(url)["result"]
    if result["total"] != len(result["records"]):
        raise ValueError("Truncated San José filing response")
    return result["records"]


def jose_url(resource, field, value):
    return (
        CKAN
        + "datastore_search?"
        + urlencode({"resource_id": resource, "filters": json.dumps({field: value}), "limit": LIMIT})
    )


def san_jose_filings(today):
    # The city's calendar year precedes the filing year by one. Inspect both
    # recent releases because a building may be exempt in the newest one.
    report = download(CKAN + "package_show", id=SAN_JOSE.dataset)["result"]
    releases = []
    for source in report["resources"]:
        year = re.fullmatch(r"BPO Calendar Year (20\d\d)", source["name"])
        if year and source["datastore_active"]:
            releases.append((year[1], source))
    if not releases:
        raise ValueError("Missing San José annual releases")
    rows = []
    for year, source in sorted(releases, key=lambda r: r[0], reverse=True)[:2]:
        date = (source["last_modified"] or source["created"])[:10]
        if not (year + "-12-31" <= date <= today.isoformat()):
            raise ValueError("Invalid annual release date")
        records = jose_records(jose_url(source["id"], SAN_JOSE.use, "data center"))
        if not records or any(field not in records[0] for _, field, _ in SAN_JOSE.measures):
            raise ValueError("Missing San José building records or changed units")
        rows.extend(dict(r, _calendar=year, _date=date, _resource=source["id"]) for r in records)
    return rows


def process(city, inventory, published, today):
    result = {"claims": [], "review": [], "failures": []}
    if city == SAN_JOSE:
        rows = san_jose_filings(today)
        date = today
    else:
        date = release(city, today)
        rows = download(city.url, **{"$where": f"upper({city.use}) = 'DATA CENTER'", "$limit": LIMIT})
    if not isinstance(rows, list) or not rows or len(rows) >= LIMIT:
        raise ValueError("Empty or truncated disclosure")
    # Keep the latest complete observation per property and metric. A missing
    # water field in a newer electricity filing must not erase an older year.
    selected = {}
    for r in sorted(rows, key=lambda r: r[city.year], reverse=True):
        year = r[city.year]
        if not re.fullmatch(r"20\d\d", year) or year + "-12-31" > date.isoformat():
            continue
        for metric, field, label in city.measures:
            if not eligible(city, r, metric):
                continue
            converted = convert(metric, label, r.get(field))
            if converted:
                selected.setdefault((r[city.key], metric), (r, converted))

    candidates = defaultdict(list)
    checks = {}
    matches = {}
    reviews = {}
    for (prop, metric), (row, (value, amount)) in selected.items():
        # Another registry entry at this address may be a tenant of a
        # building already covered by this exact municipal property filing.
        if published.get((city, prop, metric), "") >= row[city.year] + "-12-31":
            continue
        lookup = prop, row[city.year]
        if lookup not in matches:
            matches[lookup] = identify(city, row, inventory)
        match = matches[lookup]
        if not match:
            continue
        key, identity, reason = match
        year = row[city.year]
        period = year + "-12-31"
        if published.get((key, metric), "") >= period:
            continue
        url = (
            jose_url(row["_resource"], city.key, prop)
            if city == SAN_JOSE
            else city.url + "?" + urlencode({city.key: prop, city.year: year})
        )
        if reason:
            address = row[city.address].rstrip("`")
            reviews.setdefault(key, {"id": key, "reason": f"{address} — {reason}", "url": url})
            continue
        if url not in checks:
            try:
                # No type or compliance filter here. A second record with the
                # same property and year makes the original observation unsafe.
                if city == SAN_JOSE:
                    checks[url] = jose_records(url) == [
                        {k: v for k, v in row.items() if k not in ("_calendar", "_resource", "_date")}
                    ]
                else:
                    checks[url] = download(url) == [row]
                if not checks[url]:
                    result["failures"].append(f"{city.name} {prop} {year} changed or is not unique")
            except (requests.RequestException, ValueError) as err:
                checks[url] = False
                result["failures"].append(f"{city.name} {prop} {year}: {err}")
        if checks[url]:
            candidates[key, metric].append(
                {
                    "id": key,
                    "metric": metric,
                    "value": value,
                    "asOf": period,
                    "reviewed": today.isoformat(),
                    "epistemic": "filed",
                    "identity": identity,
                    "basis": f"{city.name} reports {amount} for the building at {row[city.address]} in {year}.",
                    "source": {
                        "title": f"{city.name} building disclosure, property {prop}, {year}",
                        "publisher": f"City of {city.name}",
                        "kind": "municipal_or_court_record",
                        "date": row.get("_date", date.isoformat()),
                        "url": url,
                    },
                }
            )
    for (key, _), claims in candidates.items():
        if len(claims) == 1:
            result["claims"].append(claims[0])
        else:
            reviews[key] = {
                "id": key,
                "reason": "Multiple municipal properties match one registry site",
                "url": claims[0]["source"]["url"],
            }
    result["review"] = list(reviews.values())
    return result


def collect():
    inventory = registry()
    published = {}
    for claim in json.loads((DATA / "site-evidence.json").read_text()):
        published[claim["id"], claim["metric"]] = claim["asOf"]
        url = urlsplit(claim["source"]["url"])
        for city in CITIES:
            if url.hostname == city.host and url.path.startswith("/resource/" + city.dataset + "."):
                for prop in parse_qs(url.query).get(city.key, []):
                    published[city, prop, claim["metric"]] = claim["asOf"]
    today = datetime.now(UTC).date()
    result = {"claims": [], "review": [], "failures": []}
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = {city: pool.submit(process, city, inventory, published, today) for city in CITIES}
        for city, job in jobs.items():
            try:
                partial = job.result()
                for key, values in result.items():
                    values.extend(partial[key])
            except (requests.RequestException, ValueError, KeyError, TypeError, OverflowError) as err:
                result["failures"].append(f"{city.name}: {err}")
    return result
