"""Discover municipal ArcGIS filings. Attribute a building disclosure only to its single mapped outline."""

import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from decimal import Decimal
from urllib.parse import urlencode

from shapely.geometry import Point, shape

if __package__:
    from .bulk_catalog import DATA, get
    from .discover_cities import street
else:
    from bulk_catalog import DATA, get
    from discover_cities import street

SEARCH = "https://www.arcgis.com/sharing/rest/search"
PHL = "https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/"
DC = "https://maps2.dcgis.dc.gov/DCGIS/rest/services/DCGIS_DATA/Environment_Energy_WebMercator/FeatureServer/"
PUBLISHERS = {
    "maps.phl.data": ("City of Philadelphia", "PA", "properties_reported*"),
    "DCGISopendata": ("District of Columbia", "DC", "benchmarking"),
}
# Exact field names include the all-sources scope and unit. No partial matches
# on water intensity, costs or district chilled water.
FIELDS = {
    "type": ("primary_prop_type_epa_calc", "primarypropertytype_epacalc"),
    "water": ("water_use_all_kgal", "wateruse_allwatersources_kgal"),
    "property": ("portfolio_manager_id", "pmpropertyid"),
    "address": ("address", "street_address", "reportedaddress"),
    "year": ("data_year", "reportingyear"),
    "number": ("num_of_buildings",),
    "status": ("benchmarking_status", "reportstatus"),
    "metered": ("meteredareas_water",),
}
QUERY = {"f": "json", "outFields": "*", "outSR": 4326, "returnGeometry": "true"}


def locate(owner, item):
    """Rebuild the endpoint from the city's namespace before making any requests."""
    title = item["title"]
    if item["owner"] != owner or item["access"] != "public" or item["type"] != "Feature Service":
        return None
    if owner == "maps.phl.data":
        match = re.fullmatch(r"properties_reported_(20\d\d)", title, re.IGNORECASE)
        if match and item["url"] == PHL + title + "/FeatureServer":
            return item["url"] + "/0", match[1]
    if (
        owner == "DCGISopendata"
        and re.fullmatch(r"Building Energy Benchmarking( 20\d\d)?", title)
        and re.fullmatch(re.escape(DC) + r"\d{1,4}", item["url"])
    ):
        return item["url"], None
    return None


def infer(layer, year):
    names = [field["name"] for field in layer["fields"]]
    mapping = {}
    for role, choices in FIELDS.items():
        found = [name for name in names if name.lower() in choices]
        if len(found) > 1:
            raise ValueError("Ambiguous field for " + role)
        if found:
            mapping[role] = found[0]
    if not {"type", "water", "property", "address"} <= mapping.keys() or not (year or "year" in mapping):
        raise ValueError("Missing annual water, property, address, type or year field")
    return mapping


def features(url, **params):
    body = get(url, **params)
    if body.get("error") or body.get("exceededTransferLimit") or not isinstance(body.get("features"), list):
        raise ValueError("Incomplete ArcGIS response")
    return body["features"]


def read(item, url, year, today):
    layer = get(url, f="json")
    if layer.get("geometryType") != "esriGeometryPoint":
        raise ValueError("No property points")
    if url.startswith(PHL) and layer.get("serviceItemId") != item["id"]:
        raise ValueError("Publisher item does not match this service")
    mapping = infer(layer, year)
    modified = (layer.get("editingInfo") or {}).get("dataLastEditDate") or item["modified"]
    date = datetime.fromtimestamp(modified / 1000, UTC).date().isoformat()
    if date > today:
        raise ValueError("Release dated in the future")
    publisher, state, _ = PUBLISHERS[item["owner"]]
    rows = features(url + "/query", where=f"upper({mapping['type']})='DATA CENTER'", **QUERY)
    source = {
        "url": url,
        "publisher": publisher,
        "title": publisher + " building disclosures" + (" " + year if year else ""),
        "date": date,
        "rows": len(rows),
        "mapping": mapping | {"units": "kgal"},
    }
    if year:
        source["mapping"]["releaseYear"] = year
    return source, state, rows


def inventory():
    # Never narrow the identity check to missing sites. An overlapping outline
    # or already covered tenant can otherwise cause a second claim for a building.
    sites = {s["id"]: s for s in json.loads((DATA / "us-census-index.json").read_text())}
    details = json.loads((DATA / "registry-details.json").read_text())
    shapes = defaultdict(list)
    for f in json.loads((DATA / "footprints-us.json").read_text())["features"]:
        key = f["properties"]["facilityId"]
        if sites[key]["state"] in {"DC", "PA"} and f["properties"]["zoneKind"] == "building":
            shapes[key].append(shape(f["geometry"]))
    return sites, details, shapes


def identity(feature, state, inventory, targets):
    sites, _, polygons = inventory
    point = feature.get("geometry") or {}
    if not all(isinstance(point.get(k), (int, float)) for k in ("x", "y")):
        return []
    pos = Point(point["x"], point["y"])
    hits = [key for key, shapes in polygons.items() if any(p.contains(pos) for p in shapes)]
    if len(hits) != 1:
        return [(key, "Overlapping building outlines.") for key in hits if key in targets]
    key = hits[0]
    if sites[key]["state"] != state:
        return []
    if len(polygons[key]) != 1 or sites[key]["mappedPolygonCount"] != 1:
        return [(key, "The registry entry covers multiple buildings.")] if key in targets else []
    outline = polygons[key][0]
    reasons = []
    blocked = False
    for other, site in sites.items():
        if other == key or site["state"] != state or not outline.covers(Point(site["coordinates"])):
            continue
        if other in targets:
            reasons.append(
                (other, "The city reports on the whole building. This entry shares that location.")
            )
        if (
            other not in targets
            or site["annualWaterMgy"] is not None
            or site["peakOrAvgWaterMgd"] is not None
        ):
            blocked = True
    if key in targets:
        reasons.append(
            (key, "Another entry in this building may already have water evidence." if blocked else None)
        )
    return reasons


def prepare(source, feature, registered_address):
    fields = source["mapping"]
    attrs = feature["attributes"]
    row = {role: str(attrs.get(fields[role]) or "").strip() for role in FIELDS if role in fields}
    if row["type"].lower() != "data center" or not re.fullmatch(r"\d{1,15}", row["property"]):
        return None
    if not row["address"] or (registered_address and street(registered_address) != street(row["address"])):
        return None
    if row.get("number") not in ("1", "1.0"):
        return None
    if "status" in row and row["status"].lower() not in ("complied", "compliant", "submitted"):
        return None
    if "metered" in row and row["metered"].lower() not in ("whole building", "whole property"):
        return None
    year = row.get("year", fields.get("releaseYear"))
    if not year or not re.fullmatch("20[0-9]{2}", year) or fields.get("releaseYear", year) != year:
        return None
    if year + "-12-31" > source["date"] or not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,8})?", row["water"]):
        return None
    amount = Decimal(row["water"])
    if amount <= 0:
        return None
    # Confirm the property/year independently of row order and the discovery
    # filter. A second row for this property, even of another type, blocks it.
    condition = f"{fields['property']}={row['property']}"
    if "year" in fields:
        condition += f" AND {fields['year']}={year}"
    url = source["url"] + "/query?" + urlencode(dict(QUERY, where=condition))
    return {"year": year, "address": row["address"], "property": row["property"], "kgal": amount, "url": url}


def match(targets, releases, today):
    index = inventory()
    keys = {site["id"] for site in targets}
    candidates, matches, review, claims, failures = defaultdict(list), {}, [], [], []
    for src, state, rows in releases:
        for feature in rows:
            for key, reason in identity(feature, state, index, keys):
                data = None if reason else prepare(src, feature, index[1].get(key, {}).get("streetAddress"))
                if reason or not data:
                    matches[key] = (
                        reason or "No confirmed single-building annual water total at this location."
                    )
                    continue
                candidates[key].append((src, feature, data))
    for key, entries in candidates.items():
        year = max(entry[2]["year"] for entry in entries)
        latest = [row for row in entries if row[2]["year"] == year]
        src, feature, row = latest[0]
        reason = None
        if len(latest) != 1:
            reason = f"Several filings for the same building in {year}."
        else:
            try:
                if features(row["url"]) != [feature]:
                    reason = "A separate property query did not confirm a unique, unchanged filing."
            except (KeyError, TypeError, ValueError, OSError, OverflowError) as exc:
                failures.append(f"{key} — {exc}")
                matches[key] = "The city did not return the individual property filing."
                continue
        if reason:
            matches[key] = reason
            review.append({"id": key, "reason": reason, "url": row["url"], "asOf": year + "-12-31"})
            continue
        matches.pop(key, None)
        gallons = f"{row['kgal'] * 1000:,.8f}".rstrip("0").rstrip(".")
        claims.append(
            {
                "id": key,
                "metric": "annualWaterMgy",
                "value": float(row["kgal"] / 1000),
                "asOf": year + "-12-31",
                "reviewed": today,
                "epistemic": "filed",
                "identity": "The city reporting point falls inside the building's single, unique mapped outline.",
                "basis": f"The {year} filing for {row['address']} reports {gallons} gallons from all sources. "
                "The total covers one building classified as a data center.",
                "source": {
                    "title": src["title"] + ", property " + row["property"],
                    "url": row["url"],
                    "publisher": src["publisher"],
                    "date": src["date"],
                    "kind": "municipal_or_court_record",
                },
            }
        )
    return {"matches": matches, "review": review, "claims": claims, "failures": failures}


def collect(targets):
    today = datetime.now(UTC).date().isoformat()
    tasks, releases, failures = {}, [], []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for owner, (_, _, term) in PUBLISHERS.items():
            try:
                catalog = get(
                    SEARCH, f="json", num=100, q=f'owner:{owner} AND title:{term} AND type:"Feature Service"'
                )
                for item in catalog["results"]:
                    location = locate(owner, item)
                    if location and location[0] not in tasks:
                        tasks[location[0]] = pool.submit(read, item, *location, today)
                if catalog["nextStart"] != -1 or not catalog["results"]:
                    failures.append(f"Missing or truncated city catalog for {owner}")
            except (KeyError, TypeError, ValueError, OSError, OverflowError) as exc:
                failures.append(f"{owner} — {exc}")
        for url, task in sorted(tasks.items()):
            try:
                releases.append(task.result())
            except (KeyError, TypeError, ValueError, OSError, OverflowError) as exc:
                failures.append(f"{url} — {exc}")
    result = match(targets, releases, today)
    result["sources"] = [source for source, _, _ in releases]
    result["failures"].extend(failures)
    return result
