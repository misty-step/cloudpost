"""Collect independent state and operator feeds. Keep draft evidence isolated."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import csv
import json
import requests

import deals_compliance
import deals_texas
import deals_northeast
import deals_east
import deals_west
import deals_portfolio
import deals_programs
import deals_leads

READERS={
    "payments-and-audits":deals_compliance.collect,
    "texas":deals_texas.collect,
    "michigan":deals_programs.michigan_report,
    "washington":deals_programs.washington_report,
    "operators":deals_portfolio.collect,
    "east":deals_east.collect,
    "northeast":deals_northeast.collect,
    "west":deals_west.collect,
}
SOURCE_ERRORS=(ValueError, RuntimeError, AttributeError, IndexError, KeyError, TypeError,
               csv.Error, requests.RequestException)


def read(key):
    try:
        batch=list(READERS[key]())
    except SOURCE_ERRORS as e:
        print("National reader unavailable",key,type(e).__name__)
        return []
    return [dict(r,dataset=key) for r in batch]


def collect():
    with ThreadPoolExecutor(max_workers=4) as pool:
        batches=list(pool.map(read,READERS))
    rows=[r for batch in batches for r in batch]
    if not rows:
        raise ValueError("National readers unavailable")
    stats={k:len(b) for k,b in zip(READERS,batches)}
    try:
        leads,skipped=deals_leads.collect()
    except SOURCE_ERRORS as e:
        print("Index unavailable",type(e).__name__)
        leads,skipped=[],{}
    print("National sources",stats,"indexed leads",len(leads),flush=True)
    return dict(rows=rows,feeds=stats,leads=leads,skipped=skipped)


if __name__=="__main__":
    Path("national.json").write_text(json.dumps(collect(),allow_nan=False,ensure_ascii=False)+"\n")
