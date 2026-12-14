"""Cross-check Texas Chapter 312 agreements and state program registrations.

The Comptroller's project register omits county. Reconcile a registry record to
one TexasDataCenter.org site, then check the site's county against Census shapes.
No secondary terms, project narratives or votes are published.
"""
import argparse
import csv
from collections import Counter, defaultdict
from datetime import date, datetime
import io
import json
from pathlib import Path
import re

from bs4 import BeautifulSoup

BASE = "https://assets.comptroller.texas.gov/open-data-files/ch312-abatement"
DETAIL = BASE + "-detail.csv"
REGISTER = "https://comptroller.texas.gov/taxes/data-centers/data-center-lists.php"
SITES = "https://texasdatacenter.org/data/facilities.json"
OWNER = "Property Owner Name"
CAD = "CAD Name (Reporting Entity)"
UNIT = "Lead Taxing Unit Name"
ZONE = "Reinvestment Zone Name"
SIGNED = "Executed/Signed Date of Agreement"
START = "Effective Date of Agreement"
END = "Expiration Date of Agreement"


def stamp(raw):
    try:
        return datetime.strptime(raw.strip(), "%m/%d/%Y").date().isoformat()
    except (ValueError, AttributeError):
        return ""


def rows(raw):
    return csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))


def agreements(summary, detail, groups):
    by_id = defaultdict(list)
    for row in detail:
        by_id[row["Record ID"]].append(row)
    counties = {g["name"].removesuffix(" County") + " CAD": k
                for k, g in groups.items() if g["state"] == "TX"}
    index = list(summary)
    counts = Counter(r["Record ID"] for r in index)
    for r in index:
        ident, key = r["Record ID"], counties.get(r[CAD])
        if not key or not re.fullmatch(r"\d{9}", ident) or counts[ident] != 1:
            continue
        if r["Abatement Status"] not in {"Active", "Expired"}:
            continue
        owner = r["Property Owner(s) Name"]
        if not re.fullmatch(r"[\w .,&'()/-]{3,65}", owner):
            continue
        parts = by_id[ident]
        if not parts or any(p[OWNER] != owner or any(p[k] != r[k] for k in
                (CAD, UNIT, ZONE, "Abatement Status")) for p in parts):
            continue
        center = re.search(r"\bdata[ -]?centers?\b", r[ZONE] + " " + owner, re.I)
        if not center and {p["NAICS Code"].strip() for p in parts if p["NAICS Code"].strip()} != {"518210"}:
            continue
        dates = {(stamp(p[SIGNED]), stamp(p[START]), stamp(p[END])) for p in parts}
        if len(dates) != 1:
            continue
        signed, start, end = dates.pop()
        if not ("1990" <= signed <= date.today().isoformat() and "1990" <= start <= end and signed <= end):
            continue
        rates = {p["Year 1 Abatement"] for p in parts
                 if p["Taxing Unit Name"] == r[UNIT] and p["Taxing Unit Type"] == "Lead Taxing unit"}
        if not rates or not all(re.fullmatch(r"(?:100|[0-9]{1,2})%", v) for v in rates):
            continue
        # One property can have separate schedules. Do not average or add them.
        first = ("The first-year abatement is listed at " + next(iter(rates)) + "."
                 if len(rates) == 1 else "First-year abatement rates vary by property schedule.")
        scope = ("The record names a data center." if center else
                 "Industry code 518210 includes hosting and data processing. The filing alone cannot establish a data center.")
        sector = "Data center" if center else "Hosting industry"
        yield dict(place=key, topic="tax", kind="registry", date=signed,
                   title=f"{sector} property tax abatement · {r[UNIT]}",
                   text=f"{owner} · Chapter 312 agreement signed. Listed term {start} to {end}. "
                        f"{first} {scope} Actual savings are unknown.",
                   source=f"Texas Comptroller · Agreement {ident}", url=DETAIL)


def normalize(value):
    return " ".join(re.findall(r"[a-z0-9]+", value.lower()))


def registered(raw):
    doc = BeautifulSoup(raw, "html.parser")
    found = defaultdict(list)
    for table in doc.find_all("table"):
        if [" ".join(n.stripped_strings) for n in table.select("thead th")] != [
            "Data Center", "Effective Date", "Owner Name", "Owner Registration Number",
            "Occupant Name", "Occupant Registration Number", "Operator Name",
            "Operator Registration Number", "Exemption End Date"
        ]:
            continue
        for tr in table.select("tbody tr"):
            cells = [" ".join(n.stripped_strings) for n in tr.find_all(["td", "th"], recursive=False)]
            if len(cells) != 9:
                continue
            title, effective = cells[0], stamp(cells[1])
            if not (1 <= len(title) <= 100 and "2013" <= effective <= date.today().isoformat()):
                continue
            ids = set()
            for i, role in [(3, "OW"), (5, "OC"), (7, "OP")]:
                refs = cells[i].split()
                if not refs or not all(re.fullmatch(rf"(?:DC|LD)\d{{6}}-{role}\d+", v) for v in refs):
                    break
                ids.update(v.split("-")[0] for v in refs)
            else:
                if len(ids) == 1:
                    found[ids.pop()].append((title, effective, {normalize(cells[k]) for k in (2, 4, 6)}))
    return {k: rec[0] for k, rec in found.items() if len(rec) == 1}


def registrations(index, sites, lookup):
    candidates = defaultdict(set)
    for site in sites:
        if site.get("coords_precision") not in {"address", "site", "record"}:
            continue
        if not any(d.get("url") == REGISTER for d in site.get("documents") or []):
            continue
        if not all(isinstance(site.get(k), (int, float)) for k in ("lat", "lon")):
            continue
        key = lookup(dict(longitude=site["lon"], latitude=site["lat"], state_abbrev="TX",
                          jurisdiction_type="County", jurisdiction=site["county"] + " County"))
        if not key:
            continue
        aliases = {normalize(x) for x in [site["name"], *(site.get("aka") or [])]}
        entities = {normalize(x) for x in site.get("entities") or [] if len(normalize(x)) > 5}
        for incentive in site.get("incentives") or []:
            if incentive.get("body") != "Texas Comptroller":
                continue
            # No fuzzy company matching or geography derived from a company name.
            terms = incentive.get("terms", "")
            if re.search(r"\b(?:uncertain|tentative|unconfirmed|unverified|speculative|ambiguous|possible match|not confirmed)\b", terms, re.I):
                continue
            ids = set(re.findall(r"\b(?:DC|LD)\d{6}\b", terms))
            for reg, (title, effective, parties) in index.items():
                if effective != incentive.get("date") or (ids and reg not in ids):
                    continue
                if sum((reg in ids, normalize(title) in aliases, bool(entities & parties))) >= 2:
                    candidates[reg].add((key, site["id"]))
    for reg, matches in candidates.items():
        if len(matches) != 1:
            continue
        key, _ = matches.pop()
        title, effective, _ = index[reg]
        yield dict(place=key, topic="tax", kind="registry", date=effective, title=title,
                   text="Texas sales tax exemption registration took effect. "
                        "The register does not show the amount saved or establish a local abatement. "
                        "The state omits addresses. County matched through TexasDataCenter.org and Census boundaries.",
                   source=f"Texas Comptroller · Registration {reg}", url=REGISTER)


def main(output):
    from local_history import CENSUS, county_lookup, get
    groups = json.loads((Path(__file__).resolve().parents[1] / "src/shared/areas.json").read_text())["groups"]
    records = []
    try:
        local = list(agreements(rows(get(BASE + ".csv")), rows(get(DETAIL)), groups))
        print("Texas local agreements", len(local))
        records.extend(local)
    except Exception as exc:
        print("Texas abatement tables unavailable", type(exc).__name__)
    try:
        lookup = county_lookup(groups, get(CENSUS, 16_000_000))
        state = list(registrations(registered(get(REGISTER)), json.loads(get(SITES))["records"], lookup))
        print("Texas state registrations", len(state))
        records.extend(state)
    except Exception as exc:
        print("Texas registration cross-check unavailable", type(exc).__name__)
    if not records:
        raise SystemExit("No Texas tax records verified")
    output.write_text(json.dumps(records, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    main(parser.parse_args().output)
