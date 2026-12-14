# /// script
# requires-python = ">=3.11"
# dependencies = ["pyshp>=3,<4", "shapely>=2.1,<3"]
# ///
"""Build the overview locator in Albers equal-area coordinates from Census state boundaries."""
from hashlib import sha256
import json
from math import cos, radians, sin, sqrt
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlretrieve

import shapefile
from shapely import transform
from shapely.geometry import shape

BASE = Path(__file__).resolve().parents[1]
URL = 'https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_20m.zip'
SHA = '9340b6d995e971b2b4230518f4fa85e6cd9e7fe6811afabc90a6a8b1191530f6'


def albers(lon, lat, center, p1, p2):
    n = (sin(radians(p1)) + sin(radians(p2))) / 2
    theta = n * radians((lon-center+180) % 360 - 180)
    r = sqrt(cos(radians(p1))**2 + 2*n*(sin(radians(p1))-sin(radians(lat)))) / n
    return r * sin(theta), r * cos(theta)


def draw(geometry, box, projection):
    def project(x, y):
        return albers(x, y, *projection)
    projected = {k:transform(g, lambda xs,ys: tuple(zip(*(project(x,y) for x,y in zip(xs,ys)))),
                             interleaved=False) for k,g in geometry.items()}
    left, top, right, bottom = zip(*(g.bounds for g in projected.values()))
    x, y, w, h = box
    scale = min(w/(max(right)-min(left)), h/(max(bottom)-min(top)))
    dx = x + w/2 - scale*(min(left)+max(right))/2
    dy = y + h/2 - scale*(min(top)+max(bottom))/2
    for code,g in projected.items():
        simple = g.simplify(.62/scale)
        parts = getattr(simple, 'geoms', [simple])
        path = ''.join('M'+' '.join(f'{round(a*scale+dx)} {round(b*scale+dy)}' for a,b in r.exterior.coords)+'Z'
                       for r in parts if r.area*scale**2 > .7)
        yield code, dict(path=path, params=[*projection,scale,dx,dy])


def main():
    with TemporaryDirectory() as td:
        archive = Path(td)/'states.zip'
        urlretrieve(URL, archive)
        if sha256(archive.read_bytes()).hexdigest() != SHA:
            raise ValueError("Unexpected Census edition")
        with shapefile.Reader(str(archive)) as reader:
            states = {r.record.STUSPS: shape(r.shape.__geo_interface__) for r in reader.iterShapeRecords()
                      if int(r.record.STATEFP) <= 56}
    # Independent insets preserve geography within each state. Scales differ.
    ak, hi = states.pop('AK'), states.pop('HI')
    overview = dict(draw(states, (8,8,984,604), (-96,29.5,45.5)))
    overview.update(draw({'AK':ak}, (4,444,207,156), (-154,55,65)))
    overview.update(draw({'HI':hi}, (211,519,115,81), (-157,8,18)))
    assert len(overview)==51 and all(row['path'] for row in overview.values())
    (BASE/'src/client/lib/states.json').write_text(json.dumps(overview,separators=(',',':'),sort_keys=True)+'\n')


if __name__ == '__main__':
    main()
