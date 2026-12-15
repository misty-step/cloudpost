"""Index CC BY 4.0 research as attributed leads, never as measurements.
Only fixed CSV endpoints are requested. Source URLs are citation data.
"""
from collections import Counter
import csv
from datetime import date
from hashlib import sha256
import io
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import requests
from bs4 import BeautifulSoup
from local_events import STATES

BASE="https://datacenterfactcheck.org"
TABLES=("projects","tax_agreements","bills","dockets","events")
CODES={**STATES,"District of Columbia":"DC","United States":"US"}
CREDIT="Data Center Fact Check · Perspective Holdings, LLC · adapted under CC BY 4.0"
GROUPS=json.loads((Path(__file__).resolve().parents[1]/"src/shared/areas.json").read_bytes())["groups"]
COUNTIES={(r["state"],r["name"].casefold()):k for k,r in GROUPS.items() if len(r["fips"])==5}


def get(path):
    if path and path not in {"/"+key+".csv" for key in TABLES}:
        raise ValueError("Unknown research export")
    with requests.get(BASE+"/data"+path,stream=True,timeout=(7,25),allow_redirects=False) as response:
        if response.status_code!=200:
            raise ValueError("Missing data export")
        raw=bytearray()
        for block in response.iter_content(65536):
            raw.extend(block)
            if len(raw)>12_000_000:
                raise ValueError("Oversize data export")
        return raw.decode("utf-8-sig")


def public_link(url):
    try:
        u=urlsplit(url)
        return (url.startswith(("https://","http://")) and bool(u.hostname)
                and u.port is None and "@" not in u.netloc and "\\" not in url
                and not re.search(r"[\s\x00-\x1f\x7f-\x9f]",url) and len(url)<2400)
    except ValueError:
        return False


def value(v):
    if not v:
        return None
    if not re.fullmatch(r"\d{1,14}(\.\d{1,7})?",v):
        raise ValueError("Invalid amount")
    return float(v)


def lead(table,r,key,place,project,topic,stamp,title,detail,snapshot,n=None,unit=None):
    page=r["page_url"]
    if not (public_link(page) and page.startswith(BASE+"/") and place and project and title and key):
        raise ValueError("Missing lead attribution")
    refs=list(dict.fromkeys(u for u in r["source_urls"].split() if public_link(u)))
    if not refs or len(refs)>50:
        raise ValueError("Missing upstream citation")
    if stamp and (stamp>snapshot or not re.fullmatch(r"\d{4}(-\d{2}(-\d{2})?)?",stamp)):
        raise ValueError("Invalid date")
    if stamp:
        date.fromisoformat(stamp+{4:"-01-01",7:"-01",10:""}[len(stamp)])
    notice="Unverified research lead. Check the cited originals before relying on this account."
    if not stamp:
        notice+=" Date marks the published index update. The event date is unknown."
    return dict(id="dcfc-"+table+"-"+sha256(key.encode()).hexdigest()[:24],dataset=table,
                kind="lead",medium="research",place=place,project=project,topic=topic,
                source=CREDIT,url=page,references=refs,locator=f"{table}.csv · {key}",
                title=title,date=stamp or snapshot,text=detail,limit=notice,value=n,unit=unit if n is not None else None)


def parse(tables,snapshot):
    projects={}
    result={}
    skipped=Counter()
    for table in TABLES:
        for raw in tables[table]:
            try:
                r={k:" ".join(v.split()) for k,v in raw.items()}
                page=r["page_url"]
                if table=="projects":
                    state=CODES[r["state"]]
                    place=COUNTIES.get((state,r["county"].casefold()),state)
                    n=value(r["announced_mw"])
                    stage=r["stage"].replace("_"," ")
                    detail=f"The index lists this project as {stage} in {r['city'] or r['county'] or r['state']}."
                    if n is not None:
                        detail+=f" It lists {n:,g} MW announced. Operating capacity and electricity consumption are separate measures."
                    if r["first_public_date"]:
                        detail+=" Date marks the first public record, not the latest stage."
                    row=lead(table,r,r["slug"],place,r["name"],"buildings",r["first_public_date"],
                             r["name"]+" · "+stage,detail,snapshot,n,"MW announced")
                elif table=="tax_agreements":
                    if page in projects:
                        place,name=projects[page]
                    else:
                        state=re.fullmatch(re.escape(BASE)+r"/places/us-([a-z]{2})(?:-.*)?",page)
                        if not state or state[1].upper() not in CODES.values():
                            raise ValueError("Unmatched place")
                        place=COUNTIES.get((state[1].upper(),r["place"].casefold()),state[1].upper())
                        name=r["beneficiary"] or r["place"]
                    key=" · ".join(x for x in [page.split("/")[-1],r["type"],r["beneficiary"],r["approved_on"],r["term_years"]] if x)
                    detail=(r["schedule_summary"] or "Tax arrangement listed for "+r["place"]+".")
                    if r["term_years"]:
                        detail+=f" Listed term of {r['term_years']} years."
                    if r["estimated_value"]:
                        detail+=" The figure is an estimate. It cannot establish a payment."
                    row=lead(table,r,key,place,name,"tax",r["approved_on"],r["type"],detail,snapshot,
                             value(r["estimated_value"]),"USD estimated")
                elif table=="bills":
                    name=r["jurisdiction"]+" · "+r["number"]
                    row=lead(table,r,r["slug"],CODES[r["jurisdiction"]],name,"community",r["status_date"],
                             r["plain_title"] or r["title"][:180],name+" appears as "+r["stage"].replace("_"," ")+" in the policy index. Check the current text and legislative history.",snapshot)
                elif table=="dockets":
                    name=r["court_or_regulator"]
                    if not r["state"]:
                        # Do not assign an unknown state to the United States.
                        raise ValueError("Unplaced docket")
                    detail="The index lists this "+r["kind"]+" case as "+r["status"]+"."
                    if r["min_load_mw"]:
                        detail+=" A load threshold sets eligibility and does not measure the facility’s actual load."
                    row=lead(table,r,page.split("/")[-1],CODES[r["state"]],name,"electricity" if r["kind"]=="utility" else "community",
                             r["last_activity"] or r["status_date"] or r["filed_on"],r["title"],detail,snapshot,value(r["min_load_mw"]),"MW threshold")
                    if r["docket_number"]:
                        row["locator"]+=" · "+r["docket_number"]
                else:
                    # The projects, bills and tax tables already cover the matching opening rows.
                    if r["kind"] not in {"filing","decision","court_case","vote","project_stage"} or not r["project_slug"]:
                        continue
                    place,name=projects[BASE+"/projects/"+r["project_slug"]]
                    stamp=r["date"][:{"year":4,"month":7,"day":10}[r["precision"]]]
                    key=" · ".join([r["project_slug"],r["kind"],stamp,r["title"]])
                    row=lead(table,r,key,place,name,"buildings",stamp,r["title"],r["detail"] or "The publisher recorded a change to this project’s listing.",snapshot)
                if any(not v.strip() or len(v)>2400 or re.search(r"[\x00-\x1f\x7f-\x9f]",v)
                       for v in (row["project"],row["title"],row["text"],row["locator"])):
                    raise ValueError("Invalid lead text")
                if table=="projects":
                    # Assign downstream events only through a cited unambiguous project.
                    identity=(place,r["name"])
                    if page in projects and projects[page]!=identity:
                        projects[page]=None
                        raise ValueError("Ambiguous project")
                    projects[page]=identity
                if row["id"] in result:
                    if result[row["id"]]==row:
                        continue
                    # Distinguish same-day events and overlapping levies by attribution.
                    row["id"]+="-"+sha256(json.dumps([row["references"],row["text"]]).encode()).hexdigest()[:12]
                    if row["id"] in result:
                        raise ValueError("Ambiguous identity")
                result[row["id"]]=row
            except (KeyError,ValueError,TypeError,AttributeError):
                skipped[table]+=1
    if skipped:
        print("Unassigned or invalid research leads",dict(skipped))
    return list(result.values()),dict(skipped)


def collect():
    page=BeautifulSoup(get(""),"html.parser")
    if not page.find("a",href="https://creativecommons.org/licenses/by/4.0/"):
        raise ValueError("Review reuse terms")
    stamp=re.search(r"Data loaded (\d{4}-\d\d-\d\d)",page.get_text(" ",strip=True))
    if not stamp:
        raise ValueError("Missing index date")
    snapshot=date.fromisoformat(stamp[1])
    if snapshot>date.today():
        raise ValueError("Future index")
    tables={k:list(csv.DictReader(io.StringIO(get("/"+k+".csv")))) for k in TABLES}
    rows,skipped=parse(tables,snapshot.isoformat())
    if any(sum(r["dataset"]==t for r in rows)<25 for t in TABLES) or len(rows)<2000:
        raise ValueError("Incomplete research index")
    print("Attributed leads",len(rows),Counter(r["dataset"] for r in rows))
    return rows,skipped
