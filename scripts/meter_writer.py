"""Compile previously unseen municipal water delivery tables into tested row programs."""

import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from math import hypot
from datetime import UTC, date, datetime
from decimal import Decimal
from email.utils import parsedate_to_datetime
from html import unescape
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from xml.etree import ElementTree as ET

import openpyxl
import requests
from openpyxl.utils.datetime import from_excel

PORTAL = "https://www.thedalles.gov/business/google_data_centers/"
DIRECTORY = "https://www.datacenterpermits.org/reports/or-permit-record-2026-09/"
POINTS = ("https://services8.arcgis.com/8PAo5HGmvRMlF2eU/arcgis/rest/services/Oregon_Address_Points/"
          "FeatureServer/0/query?f=json&outSR=4326&where=County%3D%27Wasco+County%27+AND+ADDRESS_FULL+IN+"
          "%28%274200+Columbia+Road%27%2C%274400+River+Trail+Way%27%29&outFields=ADDRESS_FULL%2CCounty")
ASSETS = "https://cms8.revize.com/revize/dallesor/departments/"
REGISTRY = Path(__file__).resolve().parents[1] / "src/data/registry-details.json"
RULES = {
    "address": r"(?:service|premise|delivery) (?:address|location)",
    "meter": r"meter (?:number|id|no)",
    "date": r"(?:read|reading|meter read|meter reading) date",
    "event": r"(?:read|reading|meter reading|event) type",
}
VOLUME = r"(?:water delivered|delivered water|delivery volume|metered delivery) (1 000 gallons|thousand gallons|kgal|us gallons|gallons)"
LIMIT = 10_000_000


def require(ok, why):
    if not ok:
        raise ValueError(why)


def label(s):
    return " ".join(re.findall("[a-z0-9]+", str(s).lower()))


def workbook_link(url):
    parsed = urlsplit(url)
    return (parsed.scheme == "https" and re.fullmatch(r"(?:[a-z0-9-]+\.)+gov", parsed.netloc)
            and parsed.path.lower().endswith(".xlsx") and len(url) < 500
            and re.search(r"water|meter|billing", unquote(parsed.path), re.I))


def fetch(url):
    require(url in (PORTAL, DIRECTORY, POINTS) or workbook_link(url), "Unsupported publisher")
    location = url
    for _ in range(2):
        with requests.get(location, timeout=(12, 35), allow_redirects=False, stream=True) as response:
            if response.status_code in (301, 302):
                location = response.headers["Location"]
                require(url.startswith("https://www.thedalles.gov/departments/") and location.startswith(ASSETS)
                        and unquote(urlsplit(location).path) == "/revize/dallesor" + unquote(urlsplit(url).path),
                        "Unverified asset location")
                continue
            require(response.status_code == 200, f"HTTP {response.status_code}")
            data = bytearray()
            for part in response.iter_content(65536):
                data.extend(part)
                require(len(data) <= LIMIT, "Source too large")
            return bytes(data), response.headers.get("Last-Modified")
    raise ValueError("Repeated redirect")


def compile_program(url, sheet, sample):
    # Search for a unique header and emit typed projections. A changed unit or
    # shifted column has a different instruction stream and must be retested.
    options = []
    for n, row in enumerate(sample[:30]):
        columns = [label(v) for v in row]
        fields = {k: [i for i, v in enumerate(columns) if re.fullmatch(pattern, v)]
                  for k, pattern in RULES.items()}
        amount = [(i, m[1]) for i, v in enumerate(columns) if (m := re.fullmatch(VOLUME, v))]
        if len(amount) != 1 or any(len(v) != 1 for v in fields.values()):
            continue
        pos, unit = amount[0]
        factor = 1 if unit in ("gallons", "us gallons") else 1000
        operations = [["text", k, fields[k][0]] for k in ("address", "meter", "event")]
        operations += [["calendar", "date", fields["date"][0]], ["scale", "gallons", pos, factor]]
        options.append(dict(version=1, kind="meter", url=url, sheet=sheet, skip=n+1,
                            schema=columns, steps=operations))
    require(len(options) == 1, "No unique water-delivery header with explicit units")
    return options[0]


def execute(program, row):
    record = {}
    for op, key, idx, *args in program["steps"]:
        raw = row[idx]
        if op == "calendar":
            if isinstance(raw, datetime):
                raw = raw.date()
            record[key] = date.fromisoformat(str(raw))
        elif op == "text":
            require(isinstance(raw, (int, str)) and str(raw).strip(), "Missing identity")
            record[key] = " ".join(str(raw).upper().split())
        elif op == "scale":
            if raw is None and record["event"] in {"INITIAL METER READING", "INITIAL READING"}:
                record[key] = None
                continue
            require(re.fullmatch(r"\d{1,12}(?:\.\d{1,6})?", str(raw)), "Invalid volume")
            record[key] = Decimal(str(raw)) * args[0]
        else:
            raise ValueError("Invalid operation")
    return record


def validate_archive(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        require(len(z.infolist()) <= 300 and sum(f.file_size for f in z.infolist()) < 48_000_000,
                "Oversized workbook")
        for entry in z.infolist():
            if entry.filename.endswith((".xml", ".rels")):
                require(b"<!DOCTYPE" not in z.read(entry).upper(), "Unexpected XML declarations")


def generate(data, url, previous):
    validate_archive(data)
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
    candidates = []
    for n, sheet in enumerate(book):
        if not sheet.max_row or sheet.max_row > 100000 or not sheet.max_column or sheet.max_column > 96:
            continue
        sample = list(sheet.iter_rows(max_row=min(30,sheet.max_row), values_only=True))
        try:
            program = compile_program(url, sheet.title, sample)
        except ValueError:
            continue
        candidates.append((n, sheet, program))
    require(len(candidates) == 1, "No unique delivery worksheet")
    n, sheet, program = candidates[0]
    # Never interpret persisted instructions unless independently re-derived
    # from this download and identical to the compiler's result.
    old = next((p for p in previous if p == program), None)
    rows = list(sheet.values)
    title = label(" ".join(str(v) for r in rows[:program["skip"]-1] for v in r if v))
    items = rows[program["skip"]:]
    require(len(items) >= 12, "Insufficient records")
    observed = [execute(old or program, r) for r in items]
    # Synthesize counterexamples from the first real record.
    negative = 0
    for op, _, idx, *_ in program["steps"]:
        broken = list(items[0])
        broken[idx] = {"calendar":"2025-02-30", "text":"", "scale":"-1"}[op]
        try:
            execute(program, broken)
        except (TypeError, ValueError):
            negative += 1
    require(negative == len(program["steps"]), "An invalid input was accepted")
    report = dict(url=url, mode="replayed" if old else "generated", examples=min(10,len(items)-1),
                  heldOut=len(items)-min(10,len(items)-1), negative=negative, passed=False)
    return program, report, observed, n, title


def crosscheck(data, n, observed):
    """Independent verifier reads the raw Excel XML, including all held-out rows."""
    validate_archive(data)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            strings = ["".join(r.itertext()) for r in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        root = ET.fromstring(z.read(f"xl/worksheets/sheet{n+1}.xml"))
    rows = []
    for row in root.findall(".//{*}sheetData/{*}row"):
        fields = {}
        for c in row.findall("{*}c"):
            require(c.find("{*}f") is None, "Formula in delivery table")
            value = c.findtext("{*}v")
            if c.get("t") == "s":
                value = strings[int(value)]
            elif c.get("t") == "inlineStr":
                value = "".join(c.itertext())
            fields[re.sub(r"\d", "", c.get("r"))] = value
        rows.append(fields)
    # The alternate reader uses independent header signatures and unit logic.
    signatures = {
        "meter": {"meter id", "meter no", "meter number"},
        "address": {a + " " + b for a in ("service", "premise", "delivery") for b in ("address", "location")},
        "date": {"read date", "reading date", "meter read date", "meter reading date"},
        "event": {"read type", "reading type", "meter reading type", "event type"},
    }
    units = {"1 000 gallons": 1000, "thousand gallons": 1000, "kgal": 1000, "us gallons": 1, "gallons": 1}
    volumes = {noun + " " + unit: factor for noun in
               ("water delivered", "delivered water", "delivery volume", "metered delivery")
               for unit, factor in units.items()}
    headers = []
    for i, row in enumerate(rows[:30]):
        columns = {key: label(v) for key, v in row.items()}
        roles = {role: [k for k, name in columns.items() if name in allowed] for role, allowed in signatures.items()}
        quantity = [(k, volumes[name]) for k, name in columns.items() if name in volumes]
        if len(quantity) == 1 and all(len(v) == 1 for v in roles.values()):
            headers.append((i, {k: v[0] for k, v in roles.items()}, *quantity[0]))
    require(len(headers) == 1, "Cannot independently confirm one delivery table and unit")
    head, keys, volume, factor = headers[0]
    require(len(rows)-head-1 == len(observed), "Reading count changed")
    for raw, actual in zip(rows[head+1:], observed, strict=True):
        number = raw.get(volume)
        raw_date = raw[keys["date"]]
        reading = date.fromisoformat(raw_date) if "-" in raw_date else from_excel(float(raw_date)).date()
        expected = {"meter": raw[keys["meter"]].strip().upper(),
                    "address": " ".join(raw[keys["address"]].upper().split()),
                    "date": reading,
                    "event": raw[keys["event"]].strip().upper(),
                    "gallons": None if number is None else Decimal(number)*factor}
        require(expected == actual, "Independent reading disagrees")


def delivery(rows, street, year):
    entries = [r for r in rows if (r["address"]==street or r["address"].startswith(street+" "))
               and r["date"].year == year]
    if not entries:
        return None
    reads, swaps = [], Counter()
    for r in entries:
        suffix = r["address"][len(street):].strip()
        require(not suffix or re.fullmatch("[A-Z][0-9]{1,3}",suffix), "Unknown service unit")
        if r["event"] == "REGULAR METER READING":
            reads.append(r)
        else:
            require(r["event"] in ("METER REMOVAL","METER INSTALLATION") and r["gallons"]==0,
                    "Unaccounted meter adjustment")
            swaps[r["address"],r["date"]] += 1 if r["event"]=="METER INSTALLATION" else -1
    require(not any(swaps.values()), "Unmatched replacement")
    require(len({(r["meter"],r["date"].month) for r in reads})==len(reads), "Repeated reading")
    groups = defaultdict(Counter)
    for r in reads:
        groups[r["address"]][r["date"].month]+=1
    require(groups and all(len(g)==12 and len(set(g.values()))==1 for g in groups.values()), "Incomplete year")
    require(set(groups)=={r["address"] for r in entries},"Missing regular readings")
    for address in groups:
        for month in range(2,13):
            old, new = ({r["meter"] for r in reads if r["address"]==address and r["date"].month==m}
                        for m in [month-1,month])
            require(old==new or any(a==address and d.month==month for a,d in swaps),"Unexplained change of meter")
    total = sum(r["gallons"] for r in reads)
    require(total > 0, "No positive deliveries")
    return total, len(reads), min(r["date"] for r in reads), max(r["date"] for r in reads)


def identities(targets, text):
    registry = json.loads(REGISTRY.read_text())
    features = json.loads(fetch(POINTS)[0])["features"]
    points = defaultdict(list)
    for feature in features:
        attrs = feature["attributes"]
        if attrs["County"] == "Wasco County":
            points[attrs["ADDRESS_FULL"].upper().replace(" ROAD"," RD")].append(feature["geometry"])
    for anchor, body in re.findall(r'<tr id="([^"]+)"[^>]*>(.*?)</tr>', text, re.S):
        row = " ".join(unescape(re.sub("<[^>]+>", " ", body)).split())
        m = re.search(r"(.+?) – \w+ Design, LLC; (\d+ [A-Za-z ]+), The Dalles Wasco (33-\d+-ST-\d+)",row)
        if not m:
            continue
        title, street, permit = m.groups()
        place = title.split(" ",1)[1]
        street = street.upper()
        def matches(s):
            if s["operator"]!="GOOGLE" or s["state"]!="OR" or s["county"]!="Wasco County":
                return False
            address=registry.get(s["id"],{}).get("streetAddress")
            if address and address.replace(" ROAD"," RD")!=street:
                return False
            if len(points[street]) != 1:
                return False
            point = points[street][0]
            lon,lat = s["coordinates"]
            if hypot((lon-point["x"])*78000,(lat-point["y"])*111320)>100:
                return False
            return s["name"] in ("Google "+place+" Data Center", "Google Data Center "+place+" Oregon")
        matches_here = [s for s in targets if matches(s)]
        if len(matches_here)==1:
            yield matches_here[0], street, permit, DIRECTORY+"#"+quote(anchor)


def collect(targets, links, previous):
    result = dict(sources=[],claims=[],matches={},review=[],programs=[],tests=[],rejected=[],failures=[])
    candidates = {url for url in links if workbook_link(url)}
    candidates.update(p["url"] for p in previous if p.get("kind")=="meter" and workbook_link(p["url"]))
    try:
        page = fetch(PORTAL)[0].decode()
        found = [requests.utils.requote_uri(unescape(url)) for url in re.findall(r'href=\s*"([^"]+)"',page)
                 if workbook_link(url)]
        require(found, "No current meter release on the city portal")
        candidates.update(found)
    except Exception as error:
        result["failures"].append(str(error)[:180])
        found=[]
    for url in sorted(candidates,key=lambda u:u not in found)[:8]:
        try:
            data, modified = fetch(url)
            program,test,records,n,title = generate(data, url, previous)
            repeat,_ = fetch(url)
            crosscheck(repeat,n,records)
            test["passed"] = True
            result["programs"].append(program)
            result["tests"].append(test)
            result["sources"].append(dict(url=url,rows=len(records),title=program["sheet"],mapping=program["steps"]))
            if url not in found or "google design llc city of the dalles" not in title:
                continue
            released=parsedate_to_datetime(modified).date()
            require(released<=datetime.now(UTC).date(),"Release dated in the future")
            permits=fetch(DIRECTORY)[0].decode()
            year=min(max(r["date"].year for r in records),released.year-1)
            verified=list(identities(targets,permits))
            require(verified or not any(s["county"]=="Wasco County" and s["state"]=="OR" and s["operator"]=="GOOGLE" for s in targets),
                    "No independent building match")
            for site, street, permit, link in verified:
                measured=delivery(records,street,year)
                if not measured:
                    continue
                total,count,start,end=measured
                result["claims"].append(dict(id=site["id"],metric="annualWaterMgy",value=float(total/1000000),
                    asOf=f"{year}-12-31", reviewed=datetime.now(UTC).date().isoformat(), epistemic="filed",
                    basis=f"The city recorded {total:,} gallons delivered at {street} on {count} regular meter readings dated {start} through {end}. Reading periods can cross calendar years. This measures deliveries to the service address. The campus consumption figure has a different scope.",
                    identity=f"The Oregon permit listing for Design, LLC, {permit}, ties this Google site to the service address. Oregon’s address point is within 100 meters of the registered location.",
                    source=dict(url=url,date=released.isoformat(),title=f"Google meter readings for {street}",publisher="City of The Dalles",kind="municipal_or_court_record"),
                    corroboration=link))
        except Exception as error:
            result["rejected"].append(dict(url=url,reason=str(error)[:180]))
            if url in found:
                result["failures"].append(str(error)[:180])
    return result
