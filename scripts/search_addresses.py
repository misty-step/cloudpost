"""Municipal building addresses for search queries only. Never evidence of a bill."""

import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from shapely.geometry import Point, shape
from shapely.ops import unary_union

DATA = Path(__file__).resolve().parents[1] / "src/data"
URL = "https://logis.loudoun.gov/gis/rest/services/COL/LandRecords/MapServer/2/query"


def points(batch):
    bounds = unary_union(list(batch.values())).bounds
    envelope = ",".join(str(round(x, 6)) for x in bounds)
    params = dict(outSR=4326, inSR=4326, geometryType="esriGeometryEnvelope",
                  spatialRel="esriSpatialRelIntersects", geometry=envelope, returnGeometry="true",
                  f="json", outFields="AM_STD_BASE_ADDRESS,AM_TOWN,AM_ZIP")
    response = requests.get(URL, params=params, timeout=(8, 20), allow_redirects=False,
                            headers={"User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)"})
    if response.status_code != 200:
        raise OSError(f"Address service HTTP {response.status_code}")
    result = response.json()
    if result.get("exceededTransferLimit") or not isinstance(result.get("features"), list):
        raise ValueError("Incomplete address response")
    if result.get("spatialReference", {}).get("wkid") != 4326:
        raise ValueError("Unexpected address projection")
    return [(Point(f["geometry"]["x"], f["geometry"]["y"]), f["attributes"]) for f in result["features"]]


def resolve(buildings, records, registry):
    occupants, addresses = defaultdict(set), defaultdict(set)
    for site, polygon in buildings.items():
        street = registry.get(site, {}).get("streetAddress")
        if street:
            occupants[street.strip().upper()].add(site)
        for point, fields in records:
            if not polygon.contains(point):
                continue
            street = " ".join((fields.get("AM_STD_BASE_ADDRESS") or "").upper().split())
            addresses[site].add(street)
            occupants[street].add(site)
    hints = {}
    for site, choices in addresses.items():
        if len(choices) != 1 or registry.get(site, {}).get("streetAddress"):
            continue
        street = next(iter(choices))
        if len(occupants[street]) == 1 and re.fullmatch(r"[0-9]{1,6} [A-Z0-9 .'-]{3,70}", street):
            hints[site] = street
    return hints


def collect():
    registry = json.loads((DATA / "registry-details.json").read_text())
    sites = {s["id"] for s in json.loads((DATA / "us-census-index.json").read_text())
             if s["state"] == "VA" and s["county"] == "Loudoun County"}
    shapes = defaultdict(list)
    for f in json.loads((DATA / "footprints-us.json").read_text())["features"]:
        props = f["properties"]
        if props["facilityId"] in sites and props["zoneKind"] == "building":
            shapes[props["facilityId"]].append(shape(f["geometry"]))
    buildings = {i: unary_union(ps) for i, ps in shapes.items()}
    groups = defaultdict(dict)
    for site, polygon in buildings.items():
        pt = polygon.centroid
        groups[(int(pt.x * 45), int(pt.y * 45))][site] = polygon
    # Check every building, including those already covered, before calling a
    # street unique. Never retain unrelated addresses from the bounding boxes.
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = [row for group in pool.map(points, groups.values()) for row in group]
    return resolve(buildings, rows, registry)
