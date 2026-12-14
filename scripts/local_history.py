"""Dated registry events, and reported policy actions mapped to Census geography.

A directory insertion is never an opening. Noise as a topic in a local policy
discussion is never evidence of the sound produced by a facility.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from datetime import date
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import requests
import shapefile
from shapely import Point, STRtree
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1] / "src"
STUDY = "https://raw.githubusercontent.com/mjbommar/moratorium-data-2026/main/"
STATES = "https://github.com/mjbommar/moratorium-data-2026/blob/main/states/"
CENSUS = "https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_500k.zip"
DIGEST = "aa976c00b181939755d0da757f4c7c2dc0103c3b3b4530fb2a91c2bb62fc777c"


def get(url, maximum=6_000_000, headers=None):
    with requests.get(url, headers=headers, stream=True, allow_redirects=False, timeout=(7, 30)) as res:
        if res.status_code != 200:
            raise ValueError(f"HTTP {res.status_code}")
        data = bytearray()
        for chunk in res.iter_content(65536):
            data.extend(chunk)
            if len(data) > maximum:
                raise ValueError("Oversized release")
        return bytes(data)


def listing(r, site, place, number):
    if (r.get("country") != "US" or r.get("state") != site["state"] or r.get("status") != "ok"
            or r.get("id") != number or r.get("city", "").strip().casefold() != site["city"].strip().casefold()):
        return
    lon, lat = site["coordinates"]
    if not (abs(float(r["longitude"]) - lon) <= .0005 and abs(float(r["latitude"]) - lat) <= .0005):
        return
    stamp = date.fromisoformat(r["created"][:10])
    if not date(2000, 1, 1) <= stamp <= date.fromisoformat(r["updated"][:10]) <= date.today():
        return
    return dict(place=place, site=site["id"], title=site["name"][:100], date=stamp.isoformat(),
                topic="buildings", kind="registry", text="PeeringDB created this facility record. The opening date may differ.",
                source=f"PeeringDB · Facility {number}", url=f"https://www.peeringdb.com/api/fac/{number}")


def registry(groups):
    # Cross-check the live directory against the atlas ID, city, coordinates and state.
    rows = json.loads(get("https://www.peeringdb.com/api/fac?depth=0&country=US"))["data"]
    indexed = {r["id"]:r for r in rows}
    if len(indexed) != len(rows) or len(rows) < 500:
        raise ValueError("Incomplete or duplicate facility records")
    locations = {s:key for key,g in groups.items() if len(g["fips"]) == 5 for s in g["sites"]}
    details = json.loads((ROOT / "data/registry-details.json").read_text())
    ids = {k:v["registryMetadata"].get("peeringDbFacId") for k,v in details.items() if v.get("registryMetadata")}
    counts = Counter(ids.values())
    for site in json.loads((ROOT / "data/us-census-index.json").read_text()):
        k = site["id"]
        number = ids.get(k)
        if number not in indexed or counts[number] != 1 or k not in locations:
            continue
        try:
            record = listing(indexed[number], site, locations[k], number)
            if record:
                yield record
        except (TypeError, ValueError, KeyError, AttributeError):
            continue


def county_lookup(groups, raw):
    if sha256(raw).hexdigest() != DIGEST:
        raise ValueError("Unexpected Census edition")
    keys = {g["fips"]:k for k,g in groups.items() if len(g["fips"]) == 5}
    shapes, ids = [], []
    with TemporaryDirectory() as directory:
        path = Path(directory)/"county.zip"
        path.write_bytes(raw)
        with shapefile.Reader(str(path)) as reader:
            for item in reader.iterShapeRecords():
                if item.record.GEOID in keys:
                    ids.append(keys[item.record.GEOID])
                    shapes.append(shape(item.shape.__geo_interface__))
    if set(ids) != set(keys.values()):
        raise ValueError("Missing county geography")
    tree = STRtree(shapes)
    def lookup(row):
        matches = tree.query(Point(float(row["longitude"]), float(row["latitude"])), predicate="within")
        if len(matches) == 1:
            place = ids[matches[0]]
            county = groups[place]
            if county["state"] != row["state_abbrev"]:
                return
            if row["jurisdiction_type"] == "County" and row["jurisdiction"] != county["name"]:
                return
            return place
    return lookup


def policy(r, section, place, slug):
    name = r["jurisdiction"]
    day = r["date_enacted_iso"]
    if (not place or r["has_verify_tags"] != "False" or r["date_enacted_uncertainty"] != "exact"
            or r["enacted_status"] not in {"active","extended","expired","rescinded","replaced"}
            or json.loads(r["sectors"]) != ["data_center"] or date.fromisoformat(day) > date.today()
            or not re.fullmatch(r"[\w .,'’()–-]{2,62}",name)
            or not section.startswith(name+"\n") or f"`{day}` (exact)" not in section
            or "**Sectors:** data center\n" not in section
            or f'**Record ID:** `{r["moratorium_id"]}`' not in section
            or "[VERIFY" in section):
        return []
    anchor = re.sub(r"[^\w -]", "", name.lower()).replace(" ", "-")
    base = dict(place=place, date=day, kind="reported", url=STATES+slug+".md#"+anchor,
                source="M. J. Bommarito · Moratorium Data 2026 (CC BY 4.0)")
    rows = [dict(base, topic="buildings", title=f"{name} · Local policy",
                 text="The survey records a pause on data center development in this jurisdiction. The date refers to the action. Current restrictions may differ.")]
    if ("noise" in json.loads(r["trigger_categories"]) and re.search(r"\bnoise\b", r["trigger"], re.I)
            and "**What prompted it:** " + r["trigger"] in section):
        rows.append(dict(base, topic="noise", title=f"{name} · Policy concern",
                         text="The survey lists noise among the reasons for a local pause on data center development. Sound levels were not established by this record."))
    return rows


def policies(groups):
    rows = list(csv.DictReader(io.StringIO(get(STUDY+"data/moratorium_inventory.csv").decode("utf-8-sig"))))
    lookup = county_lookup(groups, get(CENSUS, 16_000_000))
    states = {r["state"].lower().replace(" ", "-") for r in rows if r["has_verify_tags"] == "False"}
    def read(slug):
        if not re.fullmatch("[a-z-]{2,32}",slug):
            return {}
        try:
            sections = get(STUDY+"states/"+slug+".md").decode().split("\n### ")[1:]
            return {m[1]:section for section in sections if (m:=re.search(r"\*\*Record ID:\*\* `([\w-]+)`",section))}
        except (requests.RequestException, ValueError):
            return {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        documents = dict(zip(states,pool.map(read, states)))
    for r in rows:
        slug = r["state"].lower().replace(" ", "-")
        section = documents.get(slug,{}).get(r["moratorium_id"])
        if section:
            try:
                yield from policy(r, section, lookup(r), slug)
            except (KeyError, ValueError, TypeError):
                continue


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    groups = json.loads((ROOT/"shared/areas.json").read_text())["groups"]
    records = []
    for fn in (registry, policies):
        try:
            results = list(fn(groups))
            print(fn.__name__,len(results),Counter(x["topic"] for x in results))
            records.extend(results)
        except (ValueError, KeyError, requests.RequestException) as exc:
            print(fn.__name__, "unavailable", type(exc).__name__)
    args.output.write_text(json.dumps(records, ensure_ascii=False))
    if not records:
        raise SystemExit("No verified public history")
