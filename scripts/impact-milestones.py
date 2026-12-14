# /// script
# requires-python = ">=3.11"
# dependencies = ["requests>=2.32", "shapely>=2"]
# ///
"""Reproduce the Sept 1, 2026 Loudoun County building-permit snapshot.

The county's dashboard links to this exact layer. Its guide (pp. 4–5)
defines the dates, including the sentinel year 1000. A new edition needs
review against its own metadata before advancing the snapshot.
https://www.loudoun.gov/6439/Data-Center-Dashboard
https://www.loudoun.gov/DocumentCenter/View/223069/
"""
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import requests
from shapely.geometry import Point, shape

SRC = Path(__file__).resolve().parents[1] / "src"
LAYER = ("https://services1.arcgis.com/MxjRokvPm7bjslyR/arcgis/rest/services/"
         "Existing_DC_Buildings_Sept1_26/FeatureServer/0")
AS_OF = "2026-09-01"
SUFFIXES = {"CIRCLE": "CIR", "PARKWAY": "PKWY", "COURT": "CT", "DRIVE": "DR",
            "HIGHWAY": "HWY", "LANE": "LN", "BOULEVARD": "BLVD", "PLAZA": "PLZ",
            "ROAD": "RD", "PLACE": "PL"}


def street(value):
    return " ".join(SUFFIXES.get(s, s) for s in value.upper().replace(".", "").split())


def date(ms):
    if not ms:
        return None
    d = datetime.fromtimestamp(ms / 1000, tz=timezone.utc).date().isoformat()
    return d if "1990-01-01" <= d <= AS_OF else None


def catalog(name):
    return json.loads((SRC / "data" / f"{name}.json").read_text())


def match(features):
    """Require one county point and one atlas pin in one unambiguous building."""
    sites = {s["id"]: s for s in catalog("us-census-index") if s["state"] == "VA"}
    registry = catalog("registry-details")
    buildings = [(f["properties"]["facilityId"], shape(f["geometry"]))
                 for f in catalog("footprints-us")["features"]
                 if f["properties"]["zoneKind"] == "building" and f["properties"]["facilityId"] in sites]
    by_site = Counter(site for site, _ in buildings)
    by_permit = Counter(f["properties"]["PERMIT_NUM"] for f in features)
    candidates = defaultdict(list)
    for row in features:
        p = shape(row["geometry"])
        hits = [(site, poly) for site, poly in buildings if poly.covers(p)]
        for site, poly in hits:
            # Count even ambiguous points to avoid manufacturing a one-to-one match.
            if len(hits) == 1 and poly.contains(p) and poly.contains(Point(sites[site]["coordinates"])):
                candidates[site].append(row["properties"])
            else:
                candidates[site].append(None)
    for site, rows in sorted(candidates.items()):
        if len(rows) != 1 or not rows[0] or by_site[site] != 1:
            continue
        info = rows[0]
        permit = info["PERMIT_NUM"]
        if not permit or not re.fullmatch(r"[A-Z0-9-]+", permit) or by_permit[permit] != 1:
            continue
        address = (info["AM_BASE_ADDRESS"] or "").strip()
        known = registry.get(site, {}).get("streetAddress")
        if not address or (known and street(known) != street(address)):
            continue
        issued, final = date(info["BP_ISSUE_DT"]), date(info["BP_FINAL_DT"])
        if not issued:
            continue
        if info["BUILT_STATUS"] == "BUILT":
            if not final or int(final[:4]) != info["YEAR_BUILT"] or issued > final:
                continue
        elif info["BUILT_STATUS"] != "UNDER CONSTRUCTION" or final or info["YEAR_BUILT"] != 1000:
            continue
        yield dict(site=site, permit=permit, address=address, issued=issued, final=final)


def run():
    response = requests.get(LAYER + "/query", params={
        "where": "1=1", "outFields": "*", "outSR": 4326, "f": "geojson"
    }, timeout=30)
    response.raise_for_status()
    data = response.json()
    rows = data["features"]
    if data.get("exceededTransferLimit") or len(rows) != 249 or len({f["properties"]["OBJECTID"] for f in rows}) != 249:
        raise ValueError("Unexpected county inventory size. Inspect the edition before publishing.")
    completed = [f["properties"]["YEAR_BUILT"] for f in rows if f["properties"]["BUILT_STATUS"] == "BUILT"]
    if len(completed) != 199 or completed.count(1000) != 2 or not all(1990 <= y <= 2026 for y in completed if y != 1000):
        raise ValueError("County completion counts changed. Recheck the series and its description.")
    # Count the county's published building cohort independently of the atlas intersection.
    years = {str(year): completed.count(year) for year in range(1990, 2027)}
    permits = list(match(rows))
    if not permits:
        raise ValueError("No matched buildings")
    snapshot = dict(layer=LAYER, asOf=AS_OF, years=years, permits=permits)
    (SRC / "shared/milestones-loudoun.json").write_text(json.dumps(snapshot, indent=2) + "\n")
    print(f"{len(permits)} matched buildings, {sum(bool(p['final']) for p in permits)} with completion dates")


if __name__ == "__main__":
    run()
