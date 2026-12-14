"""Find government building disclosures and infer their schema from column labels.

The catalog supplies host, dataset ID and labels. Check them again on the
publisher's portal before querying the rows. No scraped code or query syntax.
"""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode, urlsplit
import json
import math
import re
import time

import requests
from shapely.geometry import Point, shape

if __package__:
    from .discover_cities import street
else:
    from discover_cities import street

DATA = Path(__file__).resolve().parents[1] / "src/data"
CATALOG = "https://api.us.socrata.com/api/catalog/v1"
QUERIES = ("water benchmarking", "building energy water", "water use building",
           "energy benchmarking", "water consumption", "water withdrawals", "data center water")
HOST = re.compile(r"(?:[a-z0-9-]+\.)+gov|data\.cityofnewyork\.us|data\.(?:cityofchicago|kcmo|lacity)\.org")
DATASET = re.compile(r"[a-z0-9]{4}-[a-z0-9]{4}")
FIELD = re.compile(r"[a-z_][a-z_0-9]{0,100}")
MAX_ROWS = 10000
ROLES = {
    "address": ["building address", "street address", "address 1", "address", "property address"],
    "use": ["primary property type portfolio manager calculated", "primary property type epa calculated",
            "primary property type", "primary type", "primary property type self selected", "property type"],
    "period": ["year ending", "data year", "calendar year", "report year", "reporting year", "program year"],
    "property": ["property id", "reporting id", "building id", "benchmarking id", "id"],
    "number": ["number of buildings", "buildings included count", "of buildings"],
    "zip": ["postal code", "zip code", "building zip", "zip"],
    "lat": ["latitude", "building latitude"],
    "lon": ["longitude", "building longitude"],
    "name": ["property name", "building name", "facility name"],
    "status": ["compliance status", "reporting status", "compliance"],
    "estimated": ["estimated values water", "used estimated water values"],
    "metered": ["metered areas water"],
}
FACTORS = {"gal": 1, "gallons": 1, "kgal": 1000, "thousand gallons": 1000, "million gallons": 1000000}


def get(url, **params):
    for attempt in range(3):
        try:
            with requests.get(url, params=params, allow_redirects=False, timeout=(12 + attempt * 6, 35), stream=True) as r:
                if r.status_code != 200:
                    raise OSError(f"HTTP {r.status_code} from {url}")
                raw = bytearray()
                for chunk in r.iter_content(65536):
                    raw.extend(chunk)
                    if len(raw) > 24 * 1024 * 1024:
                        raise ValueError("Response exceeds 24 MiB")
                return json.loads(raw)
        except (OSError, requests.RequestException):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def normalized(raw):
    return " ".join(re.findall(r"[a-z0-9]+", raw.lower()))


def infer(columns):
    """Map labels to one coherent annual quantity, never an intensity or component."""
    labels = defaultdict(list)
    for label, key in columns:
        if FIELD.fullmatch(key):
            labels[normalized(label)].append(key)
    # A year on a bill or a January-only export does not establish annual coverage.
    if any(re.search(r"\b(?:monthly|month|quarter|quarterly|daily|week|weekly|billing period|billing date|reading date)\b", label)
           for label in labels if not label.endswith("weekly operating hours") and not label.startswith("alert ")):
        return None
    mapping = {}
    for role, names in ROLES.items():
        for name in names:
            if name in labels:
                if len(labels[name]) > 1:
                    return None
                mapping[role] = labels[name][0]
                break
    if "x coordinate" in labels and "y coordinate" in labels:
        mapping["x"], mapping["y"] = labels["x coordinate"][0], labels["y coordinate"][0]
    amounts = []
    for label, keys in labels.items():
        match = re.fullmatch(r"(?:annual |total )?water (?:use|consumption)(?: all water sources)? (.+)", label)
        if match and match[1] in FACTORS:
            amounts.extend((key, match[1]) for key in keys)
        if label.endswith((" building reporting id", " building id")) and len(keys) == 1:
            mapping.setdefault("property", keys[0])
    if len(amounts) != 1 or not {"address", "use", "property"} <= mapping.keys():
        return None
    if "period" not in mapping:
        # Submission year can differ from observation year. Require explicit
        # consumption-year wording in the dataset description for these releases.
        if len(labels.get("submission year", [])) != 1:
            return None
        mapping["submission"] = labels["submission year"][0]
    mapping["water"], mapping["units"] = amounts[0]
    return mapping


def resource_url(host, code):
    if not HOST.fullmatch(host) or not DATASET.fullmatch(code):
        raise ValueError("Invalid public dataset identifier")
    return f"https://{host}/resource/{code}.json"


def locator(link):
    try:
        u = urlsplit(link)
        if u.scheme != "https" or not HOST.fullmatch(u.netloc):
            return None
        # Ordinary government pages can also contain eight-character slugs
        # such as /news-info and /part-1039. Require a data portal or an
        # explicit Socrata path before treating a URL as a dataset.
        if not (re.search(r"(?:^|\.)(?:open)?data(?:\.|$)", u.netloc)
                or u.path.startswith(("/resource/", "/api/views/", "/d/", "/dataset/", "/api/v3/views/"))):
            return None
        ids = [p.removesuffix(".json").removesuffix(".csv") for p in u.path.split("/")]
        codes = [p for p in ids if DATASET.fullmatch(p)]
        if len(codes) == 1:
            return u.netloc, codes[0]
    except ValueError:
        pass
    return None


def find(query):
    batch = get(CATALOG, only="datasets", q=query, limit=250)
    found = set()
    for entry in batch["results"]:
        host = entry["metadata"]["domain"]
        resource = entry["resource"]
        if not HOST.fullmatch(host) or resource.get("provenance") != "official":
            continue
        if not DATASET.fullmatch(resource["id"]):
            continue
        if infer(zip(resource["columns_name"], resource["columns_field_name"])):
            found.add((host, resource["id"]))
    return found, len(batch["results"])


def read(key, today):
    host, code = key
    url = resource_url(host, code)
    meta = get(f"https://{host}/api/views/{code}")
    if (meta.get("id") != code or meta.get("provenance") != "official"
            or meta.get("viewType") != "tabular"):
        return None, []
    mapping = infer((col["name"], col["fieldName"]) for col in meta["columns"])
    if not mapping:
        return None, []
    if "submission" in mapping:
        found = re.search(r"\b(20\d\d) energy and water consumption\b", meta.get("description") or "", re.I)
        if not found:
            return None, []
        mapping["year"] = found[1]
    date = datetime.fromtimestamp(meta["rowsUpdatedAt"], timezone.utc).date().isoformat()
    if date > today:
        raise ValueError("Release is dated in the future")
    rows = get(url, **{"$where": f"upper({mapping['use']}) = 'DATA CENTER'", "$limit": MAX_ROWS})
    if not isinstance(rows, list) or len(rows) >= MAX_ROWS:
        raise ValueError("Incomplete or truncated response")
    source = dict(url=url, title=meta["name"][:220], publisher=meta.get("attribution") or host,
                  mapping=mapping, rows=len(rows), date=date)
    return source, rows


def prepare(row, source):
    m = source["mapping"]
    data = {role: str(row.get(field, "")).strip() for role, field in m.items()}
    if data["use"].lower() != "data center" or not data["address"] or not data["property"]:
        return None
    if not re.fullmatch(r"\d{1,13}(?:\.\d{1,12})?", data["water"]):
        return None
    if "submission" in m:
        if data["submission"] != m["year"]:
            return None
        data["period"] = data["submission"]
    if not re.fullmatch(r"20\d\d(?:-12-31(?:T00:00:00(?:\.000)?Z?)?)?", data["period"]):
        return None
    data["asOf"] = data["period"][:4] + "-12-31"
    if data["asOf"] > source["date"] or Decimal(data["water"]) <= 0:
        return None
    if "number" in m and data["number"] not in ("1", "1.0"):
        return None
    if "status" in m and data["status"].lower() not in ("submitted", "submitted data", "compliant", "complied", "in compliance"):
        return None
    if "estimated" in m and data["estimated"].lower() not in ("no", "false", "0"):
        return None
    if "metered" in m and data["metered"].lower() not in ("whole building", "whole property"):
        return None
    for name, value in row.items():
        if name.startswith("submission_status") and str(value).lower() != "submitted":
            return None
        if name.startswith(("alert_water_meter_has_less","alert_individual_monthly_meter")) and str(value).lower() != "ok":
            return None
    data["gallons"] = Decimal(data["water"]) * FACTORS[m["units"]]
    data["url"] = source["url"] + "?" + urlencode({
        m["property"]: data["property"], m.get("period") or m.get("submission"): data["period"],
    })
    return data


def position(row):
    try:
        if "lat" in row and "lon" in row:
            lat, lon = float(row["lat"]), float(row["lon"])
        else:
            # Accept reversed X/Y names only when coordinates give exactly
            # one possible US interpretation.
            x, y = float(row["x"]), float(row["y"])
            lat, lon = max(x,y), min(x,y)
        if 18 <= lat <= 72 and -180 <= lon <= -65:
            return lon, lat
    except (ValueError, KeyError):
        pass
    return None


def meters(a, b):
    return 111320 * math.hypot((a[0] - b[0]) * math.cos(math.radians(a[1])), a[1] - b[1])


def match(targets, sources):
    # Join the whole catalog, including covered addresses, to prevent selecting
    # a tenant or alias just because another record already has a quantity.
    index = json.loads((DATA / "us-census-index.json").read_text())
    details = json.loads((DATA / "registry-details.json").read_text())
    addresses = {}
    for site in index:
        info = details.get(site["id"], {})
        addresses[site["id"]] = street(info.get("streetAddress") or "")
    shapes = defaultdict(list)
    non_buildings = set()
    for f in json.loads((DATA / "footprints-us.json").read_text())["features"]:
        key = f["properties"]["facilityId"]
        shapes[key].append(shape(f["geometry"]))
        if f["properties"]["zoneKind"] != "building":
            non_buildings.add(key)
    by_address, points = defaultdict(list), []
    crosswalk = defaultdict(list)
    for src, records in sources:
        m = src["mapping"]
        for record in records:
            row = {k:str(record.get(v, "")).strip() for k,v in m.items()}
            pos = position(row)
            if pos and row["property"] and row.get("zip") and row.get("name"):
                crosswalk[urlsplit(src["url"]).hostname, row["property"],row["zip"],row["name"]].append(
                    (street(row["address"]), pos, src["url"]))
    for src, records in sources:
        for record in records:
            data = prepare(record, src)
            if not data:
                continue
            pos = position(data)
            # Municipal portals change schemas. An unchanged building ID,
            # name, ZIP and house number can supply the missing coordinates
            # from another release by the same publisher.
            if not pos and data.get("zip") and data.get("name"):
                refs = crosswalk[urlsplit(src["url"]).hostname, data["property"],data["zip"],data["name"]]
                if (refs and len({ref[0] for ref in refs}) == 1
                        and all(meters(r[1],refs[0][1]) < 40 for r in refs)
                        and refs[0][0].split()[:1] == street(data["address"]).split()[:1]):
                    pos = refs[0][1]
                    data["crosswalk"] = refs[0][0]
                    data["crossSource"] = refs[0][2]
            candidate = (src, record, data, pos)
            by_address[street(data["address"])].append(candidate)
            if pos:
                points.append(candidate)

    matched, checked, review, failures = {}, {}, [], []
    claims = []
    for site in targets:
        key, coords = site["id"], site["coordinates"]
        address = addresses[key]
        candidates = list(by_address.get(address, [])) if address else []
        polygons = shapes[key]
        for item in points:
            if meters(coords, item[3]) < 1500 and len(polygons) == 1 and polygons[0].contains(Point(item[3])) and item not in candidates:
                candidates.append(item)
        checked[key] = {"address": bool(address), "outlines": len(polygons), "candidates": 0}
        # A campus boundary can veto another match. It cannot identify a building.
        if key in non_buildings or len(polygons) > 1:
            continue
        verified = []
        for src, record, data, point in candidates:
            exact = bool(address) and address == data.get("crosswalk",street(data["address"]))
            if not point or meters(coords, point) > 150:
                continue
            inside = len(polygons) == 1 and polygons[0].contains(Point(point))
            if not (exact or inside) or ("crosswalk" in data and not (exact and inside)):
                continue
            checked[key]["candidates"] += 1
            competing = [s["id"] for s in index if s["id"] != key and meters(s["coordinates"], point) < 150
                         and (addresses[s["id"]] == street(data["address"]) or
                              addresses[s["id"]].startswith(street(data["address"]) + " ") or
                              any(g.contains(Point(point)) for g in shapes[s["id"]]))]
            if competing or (address and not exact):
                matched[key] = "City records overlap another building or conflict with the registered street."
                continue
            if not inside and ("number" not in src["mapping"] or meters(point,coords) > 90):
                matched[key] = "No unique outline or close, single-building address match."
                continue
            if not inside and data.get("name") and not record.get("all_property_uses"):
                name = street(site["name"])
                label = street(data["name"])
                if name not in label and not any(code in label.split() for code in re.findall(r"\b[A-Z]{2,5}\d{1,3}\b", name)):
                    matched[key] = "The city names a different property at the registered address."
                    continue
            if not inside and record.get("all_property_uses") and not re.fullmatch(
                    r"Data Center \([0-9.,]+\)",record["all_property_uses"]):
                matched[key] = "The building filing includes other uses."
                continue
            if "zip" in data:
                zip_code = str(details.get(key, {}).get("zipcode") or "")[:5]
                if zip_code and zip_code != data["zip"][:5]:
                    matched[key] = "Postal codes differ."
                    continue
            verified.append((src, record, data, inside))
        if not verified:
            if key in matched:
                review.append(dict(id=key, reason=matched[key], url=candidates[0][2]["url"]))
            continue
        latest = max(row[2]["asOf"] for row in verified)
        best = [r for r in verified if r[2]["asOf"] == latest]
        src, record, data, inside = best[0]
        if len({(r[2]["gallons"], r[2]["property"]) for r in best}) != 1:
            review.append(dict(id=key, reason="Conflicting building totals for " + latest, url=data["url"], asOf=latest))
            continue
        # Re-read the publisher's property-year without the discovery filter.
        try:
            fresh = get(data["url"])
            if fresh != [record]:
                if isinstance(fresh, list) and len(fresh) > 1:
                    review.append(dict(id=key, reason="Several filings for one property and year", url=data["url"], asOf=latest))
                else:
                    failures.append("Single property could not be confirmed at " + data["url"])
                continue
        except Exception as e:
            failures.append(f"{key} — {e}")
            continue
        identity = ("Its reporting point falls in the mapped facility outline." if inside else
                    "The registered street matches one building and its independently mapped location.")
        if data.get("crosswalk"):
            identity += (f" The city uses {data['crosswalk']} in another release for the same property number, "
                         f"name and ZIP. See {data['crossSource']}.")
        claims.append(dict(id=key, metric="annualWaterMgy", value=float(data["gallons"] / 1000000),
                           asOf=latest, reviewed=datetime.now(timezone.utc).date().isoformat(),
                           epistemic="filed", identity=identity,
                           basis=f"The building at {data['address']} reported {data['gallons']:,} gallons in {latest[:4]}. "
                                 "This is a building total for a property classified as a data center.",
                           source=dict(url=data["url"], title=src["title"] + ", property " + data["property"],
                                       publisher=src["publisher"], kind="municipal_or_court_record", date=src["date"])))
    return dict(claims=claims, review=review, failures=failures, matches=matched, checked=checked)


def collect(targets, links=()):
    today = datetime.now(timezone.utc).date().isoformat()
    datasets = {key for link in links if (key := locator(link))}
    failures, batches, unsupported = [], [], []
    searched = 0
    with ThreadPoolExecutor(max_workers=5) as pool:
        for query, task in [(q,pool.submit(find,q)) for q in QUERIES]:
            try:
                found, scanned = task.result()
                searched += scanned
                datasets.update(found)
            except Exception as e:
                failures.append(f"{query} — {e}")
        for key, task in [(k,pool.submit(read,k,today)) for k in sorted(datasets)[:100]]:
            try:
                source, rows = task.result()
                if source:
                    batches.append((source,rows))
                else:
                    unsupported.append(resource_url(*key))
            except Exception as e:
                failures.append(f"{key[0]} {key[1]} — {e}")
    if not batches:
        failures.append("No usable municipal catalog releases")
    result = match(targets if batches else [], batches)
    result["failures"].extend(failures)
    result.update(sources=[s for s,_ in batches], unsupported=unsupported, scanned=searched)
    return result
