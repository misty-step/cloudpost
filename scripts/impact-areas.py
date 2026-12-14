# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely>=2.1,<3","pyshp>=3,<4"]
# ///
"""Rebuild Census point-in-polygon memberships. Keep unmatched points out of county totals."""
import hashlib
import math
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlretrieve

import shapefile
from shapely import Point, STRtree
from shapely.geometry import shape
from shapely import transform

ROOT = Path(__file__).resolve().parents[1]
KEYS = {"51107": "loudoun", "51153": "prince-william", "13077": "coweta",
        "22083": "richland", "1983910": "west-des-moines"}
URL = "https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_{}_500k.zip"


def boundaries(folder, layer, expected):
    archive = folder / (layer + ".zip")
    urlretrieve(URL.format(layer), archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
        raise ValueError("Census release changed. Review boundaries before updating.")
    with shapefile.Reader(str(archive)) as source:
        for feature in source.iterShapeRecords():
            record = feature.record
            if layer == "19_place" and record.NAME != "West Des Moines":
                continue
            yield record, shape(feature.shape.__geo_interface__)


def outline(polygon):
    # Small locator in a 210 by 115 viewBox. Project using local parallel spacing.
    left, bottom, right, top = polygon.bounds
    # The Aleutians straddle 180 degrees. Keep the islands and any pins together.
    wrapped = right > 180
    ratio = math.cos(math.radians((top + bottom) / 2))
    scale = min(196 / (ratio * (right - left)), 101 / (top - bottom))
    simple = polygon.simplify(1.1 / scale)
    def project(x, y):
        if wrapped:
            x %= 360
        return f"{round(105 + (x - (left + right)/2) * scale * ratio)} {round(57.5 - (y - (top + bottom)/2) * scale)}"
    return "".join("M" + " ".join(project(x, y) for x, y in part.exterior.coords) + "Z"
                   for part in getattr(simple, "geoms", [simple]) if part.area * scale**2 >= 2), project


def main():
    sites = json.loads((ROOT / "src/data/us-census-index.json").read_text())
    points = STRtree([Point(s["coordinates"]) for s in sites])
    groups, states, seen, locators = {}, {}, set(), {}
    coords = {s["id"]: s["coordinates"] for s in sites}
    with TemporaryDirectory() as temp:
        for layer, digest in [
            ("us_county", "aa976c00b181939755d0da757f4c7c2dc0103c3b3b4530fb2a91c2bb62fc777c"),
            ("19_place", "eaa8df4949e5dfb687b4c47b1c6f8a784935eb0572cf4fe49b137b7b6d7bbb70"),
        ]:
            for row, polygon in boundaries(Path(temp), layer, digest):
                ids = sorted(sites[i]["id"] for i in points.query(polygon, predicate="contains")
                             if sites[i]["state"] == row.STUSPS)
                if int(row.STATEFP) > 56:  # 50 states and DC, including county equivalents
                    continue
                key = KEYS.get(row.GEOID, row.GEOID)
                if layer == "us_county":
                    assert not seen.intersection(ids)
                    seen.update(ids)
                    states[row.STUSPS] = row.STATEFP + "000"
                else:
                    assert key == "west-des-moines", row.GEOID
                if polygon.bounds[2] - polygon.bounds[0] > 180:
                    polygon = transform(polygon, lambda x, y: (x % 360, y), interleaved=False)
                path, project = outline(polygon)
                locators[key] = [path, [project(*coords[i]) for i in ids]]
                groups[key] = dict(bounds=[round(n, 5) for n in polygon.bounds],
                                   name=row.NAMELSAD if layer == "us_county" else row.NAME,
                                   state=row.STUSPS, fips=row.GEOID, sites=ids)
    assert set(KEYS.values()) <= groups.keys()
    assert len(states) == 51 and len(seen) > .98 * len(sites)
    assert len(groups) == 3145 and sum(bool(g["sites"]) for g in groups.values()) == 444
    (ROOT / "src/client/lib/locators.json").write_text(json.dumps(
        locators, sort_keys=True, separators=(",", ":")) + "\n")
    print(len(groups), "local areas,", len(seen), "county matches of", len(sites))
    (ROOT / "src/shared/areas.json").write_text(json.dumps(
        dict(groups=groups, states=states), sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
