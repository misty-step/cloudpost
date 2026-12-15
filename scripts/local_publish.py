"""Compare all geographies to verified source rows, publishing data only."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
import math
from pathlib import Path
from urllib.parse import urlsplit

from local_official import directory, domain, verify_pages

ROOT = Path(__file__).resolve().parents[1]
TOPICS = {"jobs", "tax", "buildings", "water-price", "noise"}
KINDS = {"registry", "reported", "tariff", "projection", "plan", "estimate", "observed", "reference"}
SOURCES = {"www.mwraadvisoryboard.com", "dam.assets.ohio.gov", "assets.comptroller.texas.gov", "comptroller.texas.gov", "www.tml.org", "www.waterboards.ca.gov", "datacenters.atmeta.com", "datacenters.google",
           "www.peeringdb.com", "github.com", "apps.dca.ga.gov"}


def valid(row, groups, roots, day):
    try:
        k = row["place"]
        url = row["url"]
        p = urlsplit(url)
        if (k not in groups or row["topic"] not in TOPICS or row["kind"] not in KINDS or
                not all(isinstance(row[key], str) and 0 < len(row[key].strip()) <= size and row[key].isprintable()
                        for key,size in [("title",100),("text",450),("source",140),("url",1200)]) or
                p.scheme != "https" or (p.netloc not in SOURCES and domain(url) not in roots.get(k,[]))):
            return False
        stamp = row["date"]
        if len(stamp) not in (4,7,10) or not "1990" <= stamp <= day:
            return False
        date.fromisoformat(stamp + {4:"-01-01",7:"-01",10:""}[len(stamp)])
        if "value" in row or "unit" in row:
            if (type(row["value"]) not in (int,float) or not math.isfinite(row["value"]) or
                    not 0 < row["value"] <= 1e11 or not 0 < len(row["unit"]) <= 45):
                return False
        if row.get("site") and row["site"] not in groups[k]["sites"]:
            return False
        return not (row.keys() - {"place","date","topic","title","text","source","url","value","unit","kind","site","checked"})
    except (ValueError,KeyError,TypeError):
        return False


def identity(r):
    # Multiple editions may legitimately disagree. Keep distinct editions.
    return (r["place"],r["topic"],r["title"],r["source"],r.get("unit"),r.get("site"),
            r["date"] if r["kind"]!="reference" else r["url"])


def merge(previous, incoming, day):
    known = {identity(r):r for r in previous}
    candidates = defaultdict(list)
    conflicts = []
    for row in incoming:
        candidates[identity(row)].append(row)
    for key, rows in candidates.items():
        rows = sorted(rows, key=lambda r:r["url"])
        old = known.get(key)
        if len({(r.get("value"), r["text"], r["kind"]) for r in rows+([old] if old else [])}) != 1:
            conflicts.append({"place":key[0],"title":key[2],"urls":[r["url"] for r in rows]})
            continue
        known[key] = dict(rows[0], checked=day)
    return sorted(known.values(),key=lambda r:(r["date"],r["title"],r["place"]),reverse=True),conflicts


def search_update(previous, lead, pages, day):
    if not lead.get("status"):
        return previous
    current = {"web":lead["status"], "sitemaps":lead.get("read", 0), "pages":pages, "day":day}
    # A fresh sitemap visit must not reset a deferred search to the back
    # of the queue, even when the full nightly pass touches every place.
    pending = {"unavailable", "limited", "deferred"}
    if current["web"] in pending:
        current["pendingSince"] = (previous.get("pendingSince", previous["day"])
                                   if previous and previous["web"] in pending else day)
    return current


def run(folder, previous, search):
    groups = json.loads((ROOT/"src/shared/areas.json").read_text())["groups"]
    day = date.today().isoformat()
    payroll = json.loads((ROOT/"src/shared/employment.json").read_text())
    old = json.loads(previous.read_text()) if previous.exists() else {}
    leads = {r["place"]:r for r in map(json.loads,search.read_text().splitlines())} if search.exists() else {}
    try:
        roots = directory(groups)
    except Exception as error:
        print("Government directory unavailable", type(error).__name__)
        roots = {}
    # Revisit all previously matched primary web pages, even on a rotation night.
    for r in old.get("records", []):
        if r["source"].endswith(" · Local government"):
            leads.setdefault(r["place"],{}).setdefault("civic",[]).append(r["url"])
    jobs = [(k,roots.get(k,[]),lead) for k,lead in leads.items() if k in groups]
    pages, incoming, rejects = {}, [], []
    with ThreadPoolExecutor(max_workers=10) as pool:
        for k, rows, n in pool.map(verify_pages, jobs):
            pages[k] = n
            incoming.extend(rows)
    sources = {}
    for key in ["rates","events","history","texas","ohio","cities"]:
        path = folder/(key+".json")
        rows = json.loads(path.read_text()) if path.exists() else []
        sources[key] = len(rows)
        incoming.extend(rows)
    if not any(sources.values()):
        raise ValueError("No successful source releases")
    accepted = []
    for r in incoming:
        if valid(r,groups,roots,day):
            accepted.append(r)
        else:
            rejects.append([r.get("place"),r.get("source"),r.get("title")])
    records,conflicts = merge(old.get("records",[]),accepted,day)
    if not accepted or len(rejects) > max(10, len(incoming)//10):
        raise ValueError(f"Unexpected rejection count {len(rejects)} of {len(incoming)}: {rejects[:2]}")
    by_place = defaultdict(Counter)
    for row in records:
        by_place[row["place"]][row["topic"]] += 1
    coverage = {}
    for k,g in groups.items():
        lead = leads.get(k,{})
        previous_place = old.get("coverage",{}).get(k,{})
        coverage[k] = {"counts":dict(by_place[k]), "payrollYears":sum(g["fips"] in year for year in payroll.values()),
                       "search":search_update(previous_place.get("search"), lead, pages.get(k,0), day),
                       "civic":({"day":day, "domains":len(lead["roots"]), "sitemaps":lead["read"],
                                 "pages":pages.get(k,0)} if "read" in lead else previous_place.get("civic"))}
    totals = Counter(r["topic"] for r in records)
    core = [k for k,g in groups.items() if g["sites"]]
    substantive = {r["place"] for r in records if not (r["kind"]=="registry" and r["topic"]=="buildings")}
    backlog = sum((row["search"] or {}).get("web") in {"unavailable","limited","deferred"} for row in coverage.values())
    summary = dict(beyondDirectory=len(substantive), originalBeyondDirectory=len(substantive.intersection(core)),
                   outstandingSearches=backlog, areas=len(groups), original=len(core), matched=len({r["place"] for r in records}),
                   originalMatched=sum(bool(by_place[k]) for k in core), topics=dict(totals), sources=sources,
                   civicAssignments=sum("read" in l for l in leads.values()),
                   civicWithDomains=sum(bool(l.get("roots")) for l in leads.values()),
                   sitemapsRead=sum(l.get("read",0) for l in leads.values()),
                   checkedPages=sum(pages.values()), held=len(conflicts), skipped=len(rejects),
                   web=dict(Counter(l["status"] for l in leads.values() if "status" in l)))
    print(json.dumps(summary,indent=2))
    folder.mkdir(exist_ok=True)
    (folder/"held.json").write_text(json.dumps({"collisions":conflicts,"rejected":rejects}))
    (folder/"latest.json").write_text(json.dumps(dict(day=day, summary=summary, records=records, coverage=coverage),
                                                ensure_ascii=False, allow_nan=False, separators=(",",":"))+"\n")


if __name__=="__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--folder", type=Path, required=True)
    p.add_argument("--previous", type=Path, required=True)
    p.add_argument("--leads", type=Path, required=True)
    args = p.parse_args()
    run(args.folder,args.previous,args.leads)
