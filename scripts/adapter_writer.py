"""Compile bounded data-only programs from publisher labels and observed rows.

Only a single-building, annual Socrata disclosure can reach catalog.match.
Daily withdrawals and unlocated CSV rows are useful leads, never annual claims.
"""
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from decimal import Decimal
from fractions import Fraction
from urllib.parse import urlsplit
from uuid import UUID

if __package__:
    from . import bulk_catalog as catalog
else:
    import bulk_catalog as catalog

CKAN = "https://data.sanjoseca.gov/api/3/action/"
MAX_LEADS = 16
MAX_SAMPLE = 300
ROLES = {
    **catalog.ROLES,
    "address": catalog.ROLES["address"] + ["street", "street address 1"],
    "use": catalog.ROLES["use"] + ["facility type", "building type"],
    "property": [key for key in catalog.ROLES["property"] if key != "id"] + ["building id espm", "program id", "facility id"],
    "period": ["current water period ending date", "water period ending date", "year ending",
               "calendar year", "data year", "reporting year", "annual reporting year"],
    "status": catalog.ROLES["status"] + ["annual benchmarking status"],
}
VOLUME = re.compile(r"(?:total indoor and outdoor water use|(?:annual |total )?water "
                    r"(?:use|consumption)(?: all water sources)?) "
                    r"(kgal|thousand gallons|million gallons|gallons|gal)(?: actual)?")
DAILY = {"average day withdrawal mgd", "average daily withdrawal mgd"}
NUMBER = re.compile(r"\d{1,13}(?:\.\d{1,12})?")
YEAR = re.compile(r"20\d\d")
END = re.compile(r"20\d\d-12-31(?:T00:00:00(?:\.000)?Z?)?")


class Reject(ValueError):
    """Metadata or observed records cannot support a tested adapter."""


def require(ok, why):
    if not ok:
        raise Reject(why)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def labels_for(columns):
    labels = {}
    for name, field in columns:
        label = catalog.normalized(name)
        require(label and isinstance(field, str) and 0 < len(field) <= 180, "Invalid column")
        if re.search(r"\b(?:quarter|quarterly|month|monthly|week|weekly|daily|billing period|reading date)\b", label):
            require(label in DAILY or label.startswith("alert ") or
                    label.endswith(("weekly operating hours", "weekly hours of access")),
                    "Subannual fields or billing periods")
        labels.setdefault(label, []).append(field)
    return labels


def identify(columns):
    """Resolve candidate fields from metadata alone before sampling."""
    labels = labels_for(columns)
    fields = {}
    for role, aliases in ROLES.items():
        options = aliases
        if role == "property":
            options = aliases + [s for s in labels if s.endswith(" building id")]
        for label in options:
            if label in labels:
                require(len(labels[label]) == 1, f"Ambiguous {role} column")
                fields[role] = labels[label][0]
                break
    amounts = [(field, "mgd" if label in DAILY else VOLUME.fullmatch(label)[1])
               for label, names in labels.items() if label in DAILY or VOLUME.fullmatch(label)
               for field in names]
    require(len(amounts) == 1, "Need one explicit water volume or average withdrawal with units")
    water, unit = amounts[0]
    daily = unit == "mgd"
    mandatory = {"property", "period", "name", "lat", "lon"} if daily else {"property", "period", "address", "use"}
    require(mandatory <= fields.keys(), "Missing " + ", ".join(sorted(mandatory - fields.keys())))
    fields["water"] = water
    require(len(set(fields.values())) == len(fields), "A field cannot represent multiple roles")
    return fields, unit, sorted(mandatory)


def compile_program(url, columns, title, sample):
    """Select an ordered extraction, period check and volume conversion."""
    fields, unit, mandatory = identify(columns)
    periods = [str(row.get(fields["period"], "")) for row in sample]
    calendar = re.findall(r"\bcalendar year (20\d\d)\b", title, re.I)
    require(len(calendar) <= 1, "Ambiguous calendar year")
    year = calendar[0] if calendar else ""
    if url.startswith(CKAN):
        require(year and catalog.normalized(fields["period"]) == "annual reporting year",
                "No separate calendar and filing years")
        encoding = "filing"
    elif any(END.fullmatch(p) for p in periods):
        encoding = "december"
    else:
        require(any(YEAR.fullmatch(p) for p in periods), "No recognizable reporting period")
        encoding = "year"
    steps = [["read", role, field] for role, field in sorted(fields.items())]
    steps += [["require", *mandatory], ["period", encoding, year],
              ["volume", unit, 1 if unit == "mgd" else catalog.FACTORS[unit]]]
    kind = "ckan" if url.startswith(CKAN) else "socrata"
    return dict(version=1, kind=kind, url=url, schema=digest([columns, title]), steps=steps)


def execute(program, row, released):
    """No expressions, imports, network, recursion or caller-supplied functions."""
    data = {}
    for op, *args in program["steps"]:
        if op == "read":
            value = row.get(args[1])
            data[args[0]] = "" if value is None else str(value).strip()
        elif op == "require":
            if not all(data[k] for k in args):
                return None
        elif op == "period":
            mode, expected = args
            raw = data["period"]
            if not (END if mode == "december" else YEAR).fullmatch(raw):
                return None
            year = str(int(raw[:4]) - (mode == "filing"))
            if (expected and year != expected) or year + "-12-31" > released:
                return None
            data["year"] = year
        elif op == "volume":
            unit, multiplier = args
            if not NUMBER.fullmatch(data["water"]) or Decimal(data["water"]) <= 0:
                return None
            data["quantity"] = Decimal(data["water"]) * multiplier
            data["unit"] = "MGD" if unit == "mgd" else "gallons"
        else:
            raise Reject("Unknown operation")
    return data


def mapping(program):
    fields = {s[1]: s[2] for s in program["steps"] if s[0] == "read"}
    return dict(fields, units=program["steps"][-1][1])


def test_program(program, columns, title, examples, held, released, mode):
    """Build executable examples with independent rational arithmetic and ISO dates."""
    m = mapping(program)
    label = catalog.normalized(dict((field, label) for label, field in columns)[m["water"]])
    daily = label in DAILY
    factor = 1000000 if "million gallons" in label else 1000 if "kgal" in label or "thousand" in label else 1
    seen, tests = set(), []
    report = dict(url=program["url"], mode=mode, examples=0, heldOut=0, negative=0,
                  passed=False, cases=tests, negativeCases=[])
    for group, sample in [("examples", examples), ("heldOut", held)]:
        for row in sample:
            result = execute(program, row, released)
            if not result or result["property"] in seen:
                continue
            token = str(row[m["period"]])
            if len(token) > 4:
                dt = datetime.fromisoformat(token)
                require((dt.month, dt.day) == (12, 31), "Not year end")
                year = dt.year
            else:
                year = int(token)
            if program["url"].startswith(CKAN):
                year -= 1
                require(f"calendar year {year}" in title.lower(), "Filing/calendar year disagreement")
            expected = Fraction(str(row[m["water"]])) * factor
            require(expected == result["quantity"] and str(year) == result["year"]
                    and result["unit"] == ("MGD" if daily else "gallons"), "Conversion or date mismatch")
            tests.append(dict(group=group, row=digest(row), expected=str(expected), unit=result["unit"], year=year))
            seen.add(result["property"])
            report[group] += 1
            if group == "examples" and report[group] == 1:
                for role, bad in [("water", None), ("water", "1/2"), ("water", "1e4"), ("water", -1),
                                  ("period", "2020-01-31"), ("period", "9999"), ("property", "")]:
                    require(execute(program, {**row, m[role]: bad}, released) is None, "Bad " + role + " accepted")
                    report["negativeCases"].append({"field": m[role], "value": bad})
                    report["negative"] += 1
            if report[group] == 3:
                break
        require(report[group] > 0, "No distinct accepted " + group + " rows")
    report["passed"] = True
    return report


def synthesize(url, columns, title, rows, released, prior=None):
    require(2 <= len(rows) <= MAX_SAMPLE, "Insufficient or oversized sample")
    # Partition before synthesis. The compiler never sees the other half.
    fields, _, _ = identify(columns)
    examples, held, split = [], [], {}
    for row in rows:
        property_id = str(row.get(fields["property"], "")).strip()
        partition = split.setdefault(property_id, len(split) % 2)
        (held if partition else examples).append(row)
    expected = compile_program(url, columns, title, examples)
    replay = prior is not None and prior.get("schema") == expected["schema"]
    if replay:
        require(digest(prior) == digest(expected), "Persisted instructions disagree with current publisher schema")
    program = prior if replay else expected
    tests = test_program(program, columns, title, examples, held, released, "replayed" if replay else "generated")
    return program, tests


def sample_socrata(key, today):
    host, code = key
    url = catalog.resource_url(host, code)
    meta = catalog.get(f"https://{host}/api/views/{code}")
    require(meta.get("provenance") == "official" and meta.get("id") == code and meta.get("viewType") == "tabular",
            "Not an official tabular release")
    cols = [(c["name"], c["fieldName"]) for c in meta["columns"]]
    if catalog.infer(cols):
        return None
    # Preserve the names of unsupported fields while screening for mixed periods.
    # Ignore only portal-generated computed geometry columns.
    cols = [(name, field) for name, field in cols if not field.startswith(":@computed_region")]
    require(all(catalog.FIELD.fullmatch(field) for _, field in cols), "Invalid query field name")
    released = datetime.fromtimestamp(meta["rowsUpdatedAt"], timezone.utc).date().isoformat()
    require(released <= today, "Future release")
    # Filter the sample for affirmative quantities, not for any one building type.
    fields, _, _ = identify(cols)
    field = fields["water"]
    kind = next(c.get("dataTypeName") for c in meta["columns"] if c["fieldName"] == field)
    where = field + (" > 0" if kind == "number" else " is not null")
    rows = catalog.get(url, **{"$where": where, "$limit": MAX_SAMPLE})
    return url, cols, meta["name"], rows, released


def ckan_candidates():
    # CKAN exposes a CSV's original, unmodified header names via DataStore.
    releases = {}
    packages = catalog.get(CKAN + "package_search", q="building performance ordinance", rows=10)["result"]["results"]
    for package in packages:
        for r in package["resources"]:
            title = r.get("name") or ""
            year = re.search(r"Calendar Year (20\d\d)\b", title, re.I)
            if year and r.get("datastore_active") and r.get("format", "").upper() == "CSV":
                url = CKAN + "datastore_search?resource_id=" + str(UUID(r["id"]))
                releases[url] = (year[1], title, (r.get("last_modified") or r["created"])[:10])
    return dict(sorted(releases.items(), key=lambda p: p[1][0], reverse=True)[:2])


def ckan_read(url, limit, **params):
    batch = catalog.get(url, limit=limit, **params)["result"]
    require(batch["resource_id"] == url.split("=")[1], "Wrong DataStore resource")
    return batch


def sample_ckan(url, release, today):
    year, title, released = release
    require(year + "-12-31" <= date.fromisoformat(released).isoformat() <= today, "Invalid CKAN release date")
    sample = ckan_read(url, MAX_SAMPLE)
    columns = [(f["id"], f["id"]) for f in sample["fields"]]
    return url, columns, title, sample["records"], released


def run(program, title, released, today):
    url, fields = program["url"], mapping(program)
    daily = fields["units"] == "mgd"
    if url.startswith(CKAN):
        batch = ckan_read(url, catalog.MAX_ROWS, filters=json.dumps({fields["use"]: "data center"}))
        rows = batch["records"]
        require(batch["total"] == len(rows), "Truncated DataStore result")
    else:
        if daily:
            year = min(int(today[:4]), int(released[:4])) - 1
            where = {fields["period"]: str(year)}
        else:
            where = {"$where": f"upper({fields['use']}) = 'DATA CENTER'"}
        rows = catalog.get(url, **where, **{"$limit": catalog.MAX_ROWS})
    require(isinstance(rows, list) and len(rows) < catalog.MAX_ROWS, "Truncated results")
    source = dict(url=url, title=title[:220], publisher=urlsplit(url).hostname,
                  date=released, rows=len(rows), mapping=fields)
    verified, leads = [], []
    for row in rows:
        data = execute(program, row, released)
        if not data:
            continue
        if daily or url.startswith(CKAN):
            leads.append(data)
            continue
        # The independent matcher uses its own parser and the untouched original
        # property-year row. Only the intersection of the two is publishable.
        parsed = catalog.prepare(row, source)
        if parsed:
            require(data["quantity"] == parsed["gallons"] and parsed["asOf"] == data["year"] + "-12-31",
                    "Catalog parser disagrees on the amount or year")
            verified.append(row)
    source["extracted"] = len(leads) + len(verified)
    return source, verified, leads


def discover(query):
    found, already = set(), set()
    batch = catalog.get(catalog.CATALOG, only="datasets", q=query, limit=200)
    for item in batch["results"]:
        resource, host = item["resource"], item["metadata"]["domain"]
        code = resource["id"]
        if not catalog.HOST.fullmatch(host) or not catalog.DATASET.fullmatch(code) or resource.get("provenance") != "official":
            continue
        cols = list(zip(resource["columns_name"], resource["columns_field_name"]))
        if catalog.infer(cols):
            already.add((host, code))
        elif any(catalog.normalized(name) in DAILY or VOLUME.fullmatch(catalog.normalized(name)) for name, _ in cols):
            found.add((host, code))
    return found, already


def worker(url, today, prior, csv):
    sample = (sample_ckan(url, csv[url], today) if url in csv
              else sample_socrata(catalog.locator(url), today))
    if not sample:
        return None
    _, columns, title, rows, released = sample
    program, report = synthesize(url, columns, title, rows, released, prior)
    source, eligible, leads = run(program, title, released, today)
    return program, report, source, eligible, leads


def collect(targets, links=(), previous=()):
    today = datetime.now(timezone.utc).date().isoformat()
    result = dict(sources=[], claims=[], review=[], failures=[], matches={}, programs=[], tests=[], rejected=[])
    prior = {p["url"]: p for p in previous if isinstance(p, dict)
             and p.get("kind") in ("socrata", "ckan") and isinstance(p.get("url"), str)}
    suggested = {key for url in links if isinstance(url, str) and (key := catalog.locator(url))}
    remembered = {key for url in prior if (key := catalog.locator(url))}
    found, already, csv, batches = set(), set(), {}, []
    streets = street_index(targets)
    state_targets = [s for s in targets if s.get("state") == "NY"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        ck = pool.submit(ckan_candidates)
        searches = {q: pool.submit(discover, q) for q in (
            "building energy water", "water benchmarking", "water withdrawals by facility")}
        for query, job in searches.items():
            try:
                new, covered = job.result()
                found.update(new)
                already.update(covered)
            except Exception as e:
                result["failures"].append(f"{query} — {str(e)[:160]}")
        try:
            csv = ck.result()
        except Exception as e:
            result["failures"].append(f"CKAN — {str(e)[:160]}")
        ranked = sorted((suggested | remembered | found) - already,
                        key=lambda k: (k not in remembered, k not in found, k))
        urls = list(csv) + [catalog.resource_url(*key) for key in ranked[:MAX_LEADS]]
        jobs = {url: pool.submit(worker, url, today, prior.get(url), csv) for url in urls}
        for url, job in jobs.items():
            try:
                out = job.result()
                if not out:
                    continue
                program, tests, source, eligible, leads = out
                result["programs"].append(program)
                result["tests"].append(tests)
                result["sources"].append(source)
                if eligible:
                    batches.append((source, eligible))
                for row in leads:
                    # Keep approximate withdrawals and exact-address CSV hits out
                    # of publication until an independent site match is available.
                    if row["unit"] == "MGD":
                        point = catalog.position(row)
                        if point:
                            for site in state_targets:
                                if catalog.meters(point, site["coordinates"]) < 100:
                                    result["matches"][site["id"]] = "A nearby withdrawal record is not a verified building match."
                    elif row["use"].lower() == "data center":
                        for key in streets.get(catalog.street(row["address"]), []):
                            result["matches"][key] = "CSV disclosure matches the street, but does not independently establish the building."
            except Reject as e:
                result["rejected"].append(dict(url=url, reason=str(e)[:160]))
            except Exception as e:
                result["failures"].append(f"{url} — {str(e)[:160]}")
    if batches:
        checked = catalog.match(targets, batches)
        for name in ("claims", "review", "failures"):
            result[name].extend(checked[name])
        result["matches"].update(checked["matches"])
    return result


def street_index(targets):
    registry = json.loads((catalog.DATA / "registry-details.json").read_text())
    index = {}
    for site in targets:
        if site.get("state") == "CA" and catalog.normalized(site.get("city", "")) == "san jose":
            address = registry.get(site["id"], {}).get("streetAddress")
            if address:
                index.setdefault(catalog.street(address), []).append(site["id"])
    return index
