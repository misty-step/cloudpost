"""New York agency payments, Nevada abatements and Virginia grant performance.

These state releases have very different evidentiary boundaries. A comparison
of contractual payments and amounts recorded by the collecting authority can
settle one fiscal year's dollar target. Nevada audit flags establish compliance
at particular checkpoints, without necessarily identifying site-level headcount.
Virginia identifies when its independent performance verification began.
"""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
import json
import re
from urllib.parse import urlencode

import pymupdf
import requests

NY = "https://data.ny.gov/resource/9rtk-3fkw.json"
NV = "https://www.leg.state.nv.us/Division/Research/Documents/RTTL_NRS231.0685_2025.pdf"
VA = "https://www.vedp.org/sites/default/files/"
# One completed checkpoint per COF grant. Earlier releases repeat projects
# still awaiting reports, sometimes with zeros in the percentage columns.
VA_REPORTS = {
    VA+"2019-09/COF_Post_Performance_Period_Report_6.30.19.pdf":
        ("June 30, 2019", 5, [
            (2, "2012-63098", "Capital One Data Center", "Chesterfield"),
            (4, "2012-60188", "Microsoft", "Mecklenburg"),
            (4, "2013-84486", "Microsoft", "Mecklenburg")]),
    VA+"incentives/2%20-%20COF%20Post%20Performance%20Period%20Report%2012-31-2021%20-%20for%20website.pdf":
        ("December 31, 2021", 3, [
            (2, "2015-123227", "Microsoft BN7", "Mecklenburg"),
            (2, "2015-126848", "Microsoft BN8", "Mecklenburg")]),
    VA+"2025-10/COF%20Post%20Performance%20Period%20Report%2006-30-25%20for%20Website.pdf":
        ("June 30, 2025", 2, [
            (1, "2018-140262", "Microsoft BN 9-13", "Mecklenburg")]),
}
NY_FILTER = ("lower(project_name) like '%data center%' OR lower(project_name) like '%yahoo%' "
             "OR lower(applicant_name) like '%yahoo%' OR lower(project_name) like '%oath holdings%'")
NY_LOCATIONS = {
    ("Rockland County Industrial Development Agency", "ORANGEBURG"): "36087",
    ("Town of Lockport Industrial Development Agency", "LOCKPORT"): "36063",
    ("Yates County Industrial Development Agency", "DRESDEN"): "36123",
}
# The Comptroller identifies the phases as one data center development.
# https://www.osc.ny.gov/files/local-government/publications/pdf/ida-performance-2021-annual-report.pdf#page=14
# Lockport employment can include a customer service center, too.
# https://regionalcouncils.ny.gov/sites/default/files/2018-04/wny-2014-PR.pdf#page=61
LOCKPORT = {"29010901": "Yahoo! Inc.", "29011401": "Yahoo! BF II",
            "29011401A": "Oath Holdings/Yahoo II.2"}
DUE = ("county_pilot_due", "local_pilot_due", "amt_pilot_school_due")
PAID = ("county_pilot_made", "local_pilot_made", "school_district_pilot_made")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def download(url):
    require(url in (NY, NV) or url in VA_REPORTS, "Unexpected publisher")
    params = {"$where": NY_FILTER, "$limit": 500} if url == NY else None
    with requests.get(url, params=params, allow_redirects=False, timeout=(6, 25), stream=True) as res:
        require(res.status_code == 200, "State release unavailable")
        raw = bytearray()
        for part in res.iter_content(32768):
            raw.extend(part)
            require(len(raw) <= 8000000, "Oversize state release")
    return bytes(raw)


def numeric(row, field, *, signed=False, money=True):
    v = row.get(field)
    if v is None:
        return None
    pattern = (r"-?" if signed else "") + r"[0-9]{1,14}" + (r"(?:\.[0-9]{1,2})?" if money else r"(?:\.[0-9]{1,5})?")
    require(isinstance(v, str) and re.fullmatch(pattern, v), "Invalid numeric column " + field)
    return Decimal(v)


def money(n):
    return f"${n:,.2f}"


def checked_total(row, field, parts):
    total = numeric(row, field)
    items = [numeric(row, part) for part in parts]
    # A blank component is different from a reported zero. Don't certify
    # either side of an obligation that doesn't reconcile to the penny.
    if total is None or None in items:
        return None
    require(sum(items) == total, "Inconsistent IDA payment components")
    return total


def ny_rows(data):
    require(isinstance(data, list) and 0 < len(data) < 500, "Incomplete IDA report")
    seen = set()
    rows = []
    today = datetime.now(timezone.utc).date()
    for r in data:
        agency, name = r["authority_name"], r["project_name"]
        code, city = r["project_code"], r["project_city"]
        place = NY_LOCATIONS.get((agency, city))
        if not place or r.get("project_state") != "NY":
            continue
        if place == "36063":
            if LOCKPORT.get(code) != name:
                continue
        elif not re.search(r"\bdata center\b", name, re.I):
            continue
        require(re.fullmatch(r"[A-Za-z0-9-]{4,40}", code), "Unexpected project code")
        require(1 <= len(name) <= 120 and not re.search(r"[<>\x00-\x1f]", name), "Bad project name")
        day = datetime.fromisoformat(r["fiscal_year_end_date"]).date()
        approved = datetime.fromisoformat(r["date_project_approved"]).date()
        require(approved <= day <= today and (day.month, day.day) == (12, 31), "Invalid IDA period")
        key = f"ny-ida-{code.lower()}-{day.year}"
        require(key not in seen, "Ambiguous project-year")
        seen.add(key)
        url = NY + "?" + urlencode({"project_code": code, "fiscal_year_end_date": r["fiscal_year_end_date"]})
        base = dict(project=f"{name} · {city.title()} · FY {day.year}", medium="government", source=agency,
                    url=url, place=place, date=day.isoformat())
        info = ["https://data.ny.gov/Transparency/Industrial-Development-Agencies-Project-Data/9rtk-3fkw/about_data"]
        if place == "36063":
            info += ["https://www.osc.ny.gov/files/local-government/publications/pdf/ida-performance-2021-annual-report.pdf#page=14",
                     "https://regionalcouncils.ny.gov/sites/default/files/2018-04/wny-2014-PR.pdf#page=61"]
        if place == "36123":
            info.append("https://dec.ny.gov/sites/default/files/2025-05/cryptocurrencygeis.pdf#page=13")
        base["references"] = info
        pinpoint = f"NY Authorities Budget Office · IDA {code} · {day.isoformat()}"
        due = checked_total(r, "total_pilot_payments_due", DUE)
        paid = checked_total(r, "total_pilot_made", PAID)
        exemption = numeric(r, "total_exemptions")
        net = numeric(r, "net_exemptions", signed=True)
        payment = numeric(r, "total_pilot_made")
        if None not in (exemption, net, payment):
            require(exemption - payment == net, "Inconsistent IDA net exemptions")
            rows.append(dict(base, id=key+"-net", topic="tax", kind="observed", value=float(net), unit="USD",
                locator=pinpoint+" · Net Exemptions", title=f"{money(net)} in net tax exemptions",
                text=f"The agency lists {money(exemption)} in exemptions less {money(payment)} in payments in lieu of taxes.",
                limit="Net assistance for this project and fiscal year only. Related phases can overlap."))
        if due is not None and due > 0:
            deal = key+"-payment"
            terms = dict(base, topic="tax", unit="USD", deal=deal, due=f"FY {day.year}",
                         limit="Only the total payment in lieu of taxes for this project-year. Timing, jobs and overall compliance are separate questions.")
            rows.append(dict(terms, id=deal+"-contract", stage="contracted", kind="contract", value=float(due),
                locator=pinpoint+" · Total PILOT Payments Due", title=f"{money(due)} due under the agreement",
                text=f"The agency records {money(due)} due for FY {day.year} under the agreement approved on {approved.isoformat()}. The date shown is the reporting cutoff."))
            if paid is not None:
                parts = [money(numeric(r, k)) for k in PAID]
                rows.append(dict(terms, id=deal+"-payment", stage="final", kind="observed", value=float(paid),
                    outcome="met" if paid >= due else "missed", locator=pinpoint+" · Total PILOT Made",
                    title=f"{money(paid)} paid for FY {day.year}",
                    text=f"The agency records {money(paid)} paid against {money(due)} due. It lists {parts[0]} for the county, {parts[1]} locally and {parts[2]} for the school district."))
        before, current = [numeric(r, k, money=False) for k in ("of_ftes_before_ida_status", "current_of_ftes")]
        change = numeric(r, "net_employment_change", signed=True, money=False)
        if None not in (before, current, change):
            require(current-before == change, "Inconsistent IDA job count")
            rows.append(dict(base, id=key+"-fte", topic="jobs", kind="reported", value=float(current),
                unit="FTEs", locator=pinpoint+" · Current FTEs / Net Employment Change",
                title=f"{current:,} full-time equivalents reported",
                text=f"The project reported {current:,} full-time equivalents for {day.year} against {before:,} before assistance, a net change of {change:+,}.",
                limit="The agency excludes construction. A project can include other operations. Shared roles and overlapping phases may be counted repeatedly."))
    for row in rows:
        if row["place"] == "36123":
            row["limit"] += " New York identifies the Dresden site as a cryptocurrency mining operation."
        elif row["place"] == "36063" and row["topic"] == "jobs":
            row["limit"] += " The complex includes customer service operations."
    return sorted(rows, key=lambda row: row["id"])


# GOED publishes page images rotated by 90 degrees. Only accept named entries
# at matched approval dates and counties. An audit flag belongs to its column,
# never to the first nonblank status that follows in flattened text.
NV_APPROVALS = {
    54: [("Jul-15", "Switch, LTD #2", "Storey"), ("Jul-15", "Switch, LTD #3", "Clark"),
         ("Sep-15", "Rackspace US Inc.", "Washoe"), ("May-16", "Via West", "Clark"),
         ("Mar-18", "MECP1 Reno 1, LLC", "Storey")],
    55: [("Nov-18", "Design, LLC", "Clark"), ("Sep-20", "Design, LLC", "Storey"),
         ("Jun-22", "Novva Holdings, LLC", "Clark")],
    56: [("Sep-23", "Novva Holdings, LLC", "Clark"), ("Mar-24", "Vantage Data Centers MN11, LLC", "Storey")],
}
NV_PLACES = {"Storey": "32029", "Clark": "32003", "Washoe": "32031"}


def column(words, y):
    hits = [w[4] for w in words if abs(w[1]-y) < 3]
    require(len(hits) <= 1, "Ambiguous audit field")
    return hits[0] if hits else None


def checks(doc):
    # Approval and audit identities are verified separately. The 2024
    # application and audit tables disagree on MN11/NV11 and capital values.
    audits = {}
    for page, serial, label, approval, flags in [
        (66, "16", "Switch, LTD - Storey Co", ("Jul-15", "Switch, LTD #2"), (445, 344)),
        (66, "17", "Switch, LTD - Clark Co", ("Jul-15", "Switch, LTD #3"), (445, 344)),
        (66, "19", "Rackspace", ("Sep-15", "Rackspace US Inc."), (522,)),
        (66, "46", "Flexential Corp formerly ViaWest", ("May-16", "Via West"), (445, 369)),
        (68, "26", "MECP1 Reno 1, LLC", ("Mar-18", "MECP1 Reno 1, LLC"), (522,)),
        (69, "14", "Design, LLC", ("Nov-18", "Design, LLC"), (470, 369)),
        (72, "34", "Novva Las Vegas Formerly Novva Holdings, LLC", ("Jun-22", "Novva Holdings, LLC"), (470,)),
    ]:
        p = doc[page-1]
        require(p.rotation == 90, "Changed audit orientation")
        words = p.get_text("words")
        head = [w for w in words if 92 < w[0] < 100]
        headings = {522:"Withdrew", 470:"Pending", 445:"Compliant", 420:"Non-Comp.",
                    369:"Pending", 344:"Compliant", 319:"Non-Comp."}
        require(all(column(head, y) == name for y, name in headings.items()), "Changed audit status columns")
        anchors = [w[0] for w in words if 754 < w[1] < 763 and w[4] == serial]
        require(len(anchors) == 1, "Ambiguous audit row")
        line = [w for w in words if abs(w[0]-anchors[0]) < 2]
        require(" ".join(w[4] for w in line if 610 < w[1] < 725) == label, "Changed audit identity")
        require(all(column(line, y) == ("1" if y in flags else None) for y in headings), "Changed audit flag")
        audits[approval] = (page, serial, label, flags, column(line, 293))
    return audits


def nv_rows(raw):
    require(raw.startswith(b"%PDF-"), "Expected a Nevada PDF")
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        require(len(doc)==74 and "January 15, 2025" in doc[0].get_text()
                and "NRS 231.0685" in doc[0].get_text() and "Abatement Audits" in doc[58].get_text(),
                "Unrecognized GOED release")
        audit = checks(doc)
        rows = []
        for page, expected in NV_APPROVALS.items():
            p = doc[page-1]
            flat = " ".join(p.get_text().split())
            require("Approved Data Center Tax Abatements" in flat and "Contract Jobs" in flat and
                    "Approved Partial Sales & Use Tax Abatement" in flat, "Changed abatement table")
            words = p.get_text("words")
            starts = [w[0] for w in words if re.fullmatch(r"[A-Z][a-z]{2}-\d\d", w[4])]
            require(len(starts) == len(expected), "Nevada award count changed")
            for x, identity in zip(starts, expected):
                line = [w for w in words if abs(w[0]-x)<2]
                month, name, county = identity
                require(" ".join(w[4] for w in line if 600 < w[1] < 730) == month+" "+name and
                        column(line, 508)==county and column(line, 586)=="IT", "Unexpected abatement identity")
                cells = [column(line,y) for y in (421,387,174,150,73)]
                require(all(val and re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3})*", val) for val in cells),
                        "Changed financial columns")
                capital, jobs, sales, years, personal = (int(v.replace(",", "")) for v in cells)
                require(years in (10,20) and jobs>=10, "Unexpected abatement terms")
                entry = audit.get((month,name))
                withdrawal = entry and entry[3]==(522,)
                approval = datetime.strptime(month,"%b-%y").strftime("%Y-%m")
                key = "nv-goed-"+approval+"-"+re.sub(r"[^a-z0-9]+","-",name.lower()).strip("-")
                # County in the FY2024 approval table conflicts with the
                # Reno reference in the audit table. Keep state geography.
                place = "NV" if page==56 and month=="Sep-23" else NV_PLACES[county]
                base = dict(project=f"{name} · {county} County · {approval}" if place!="NV" else f"{name} · Nevada · {approval}",
                            medium="government", source="Nevada Governor’s Office of Economic Development",
                            date=approval, place=place, url=NV+f"#page={page}",
                            locator=f"2025 biennial report · PDF p. {page} · {month} · {name} · {county} County")
                base["references"] = [NV+"#page=59"]
                if entry:
                    base["references"].append(NV+f"#page={entry[0]}")
                elif page==56:
                    base["references"].append(NV+"#page=74")
                caveat = "Approved terms alone cannot establish actual hiring, spending or tax savings."
                if withdrawal:
                    caveat = "The audit table records withdrawal after approval. Exclude these terms from active obligations."
                if page==56:
                    caveat = ("The approval and audit tables disagree on location or identity and investment figures. "
                              "These are approval terms only. The audit row was left unmatched.")
                job = dict(base, id=key+"-jobs", kind="context" if withdrawal else "contract",
                           topic="jobs", value=jobs, unit="jobs", title=f"{jobs} jobs in the approval table",
                           text=f"Nevada lists {jobs} contract jobs in the data center abatement approved in {approval}.", limit=caveat)
                if not withdrawal:
                    job.update(stage="contracted",deal=key+"-jobs")
                rows.append(job)
                rows.append(dict(base, id=key+"-capital", kind="context", topic="investment", value=capital, unit="USD",
                                 title=f"{money(capital)} capital investment listed",
                                 text="Nevada lists this capital investment in its data center approval table.", limit=caveat))
                rows.append(dict(base, id=key+"-sales", kind="context", topic="tax", value=sales, unit="USD",
                                 title=f"{money(sales)} in approved sales and use tax relief",
                                 text=f"The approval table lists a {years}-year partial sales and use tax abatement.", limit=caveat))
                rows.append(dict(base, id=key+"-property", kind="context", topic="tax", value=personal, unit="USD",
                                 title=f"{money(personal)} in approved personal property tax relief",
                                 text="The approval table lists this amount in the personal property tax column.", limit=caveat))
                if not entry:
                    continue
                audit_page, number, label, flags, job_target = entry
                finding = dict(base, id=key+"-audit", topic="jobs", value=None, unit=None,
                               locator=f"2025 biennial report · PDF p. {audit_page} · row {number} · {label}",
                               url=NV+f"#page={audit_page}", date="2025-01-15")
                finding["references"] = [NV+"#page=59", NV+f"#page={page}"]
                if withdrawal:
                    finding.update(kind="observed", title="Withdrawal after approval",
                                   text="Nevada marks this application as withdrawn in its audit table.",
                                   limit="A withdrawn tax application cannot establish whether the facility opened.")
                else:
                    require(job_target==str(jobs), "Conflicting Nevada employment targets")
                    if flags==(445,344):
                        summary="Nevada marked the two-year and five-year audits compliant."
                        limit="The audit table repeats 324 jobs across multiple Switch awards. A site-specific headcount remains uncertain."
                    elif flags==(445,369):
                        summary="Nevada marked the two-year audit compliant and the five-year audit pending."
                        limit="The job cell shows zero while the later audit is pending. The report cannot settle the employment outcome."
                    else:
                        summary="Nevada marked the two-year audit pending."
                        limit="A pending audit cannot establish whether the jobs target was met."
                    finding.update(kind="reported", stage="progress", deal=key+"-jobs", title=summary,
                                   text=f"{summary} The date shown is the publication date of the state report.", limit=limit)
                rows.append(finding)
    return rows


def va_date(text):
    fmt = "%m/%d/%y" if len(text.split("/")[-1]) == 2 else "%m/%d/%Y"
    return datetime.strptime(text, fmt).date().isoformat()


def va_project(text, url, page, code, name, county):
    asof, notes, projects = VA_REPORTS[url]
    require((page, code, name, county) in projects and text.count(code) == 1, "Ambiguous Virginia award")
    tail = text.partition(f"{code} {name} {county} ")[2]
    # Match a whole row, including the state determination and the release's
    # extension columns. Don't silently use an initial date after an extension.
    endings = {5: "None No extension N/A None See below4", 3: "N/A N/A None", 2: "None No extension None"}
    number = r"([1-9][0-9]{0,2}(?:,[0-9]{3}){0,4}) "
    match = re.match(number + (number * 2 + r"([0-9]+)% ") * 3 +
                     r"([0-9/]+) ([0-9/]+) " + endings[notes] + r" Metrics Achieved(?: |$)", tail)
    require(match, "Changed Virginia award or status")
    values = [int(s.replace(",", "")) for s in match.groups()[:10]]
    for i in (1, 4, 7):
        goal, result, pct = values[i:i+3]
        require(result >= goal and abs(result*100 - pct*goal)*2 <= goal, "Inconsistent Virginia percentages")
    grant, jobs, actual_jobs, _, capital, actual_capital, _, wage, actual_wage, _ = values
    signed, due = map(va_date, match.groups()[10:])
    require(signed < due <= datetime.strptime(asof, "%B %d, %Y").date().isoformat(), "Invalid COF period")
    verified = due >= "2017-04-01"
    key = "va-cof-" + code
    refs = [url + f"#page={notes}"]
    if county == "Mecklenburg":
        refs.append("https://jlarc.virginia.gov/pdfs/reports/Rpt588.pdf#page=72")
    base = dict(project=f"{name} · {county} County · {code}", medium="government",
                place={"Mecklenburg": "51117", "Chesterfield": "51041"}[county],
                source="Virginia Economic Development Partnership", references=refs,
                url=url+f"#page={page}", locator=f"COF · {asof} · PDF p. {page} · {code} · Metrics Achieved")
    caveat = ("Virginia checked performance against employment records and local revenue officials."
              if verified else "Virginia reports no formal verification procedures before April 2017.")
    caveat += " This is one award at its deadline. Phases can overlap."
    rows = []
    for topic, unit, goal, result in (("jobs", "jobs", jobs, actual_jobs),
                                     ("investment", "USD", capital, actual_capital)):
        deal = key+"-"+topic
        terms = dict(base, topic=topic, unit=unit, deal=deal, due=due, limit=caveat)
        target = f"{goal:,} jobs" if topic == "jobs" else money(goal)+" in capital investment"
        actual = f"{result:,} jobs" if topic == "jobs" else money(result)+" in capital investment"
        rows.append(dict(terms, id=deal+"-contract", date=signed, stage="contracted", kind="contract",
                         value=goal, title=f"{target} due by {due}",
                         text=f"Virginia records a target of {target} under the performance agreement signed on {signed}."))
        outcome = dict(kind="observed", stage="final", outcome="met") if verified else dict(kind="reported", stage="progress")
        rows.append(dict(terms, **outcome, id=deal+"-actual", date=due, value=result,
                         title=f"{actual} at the deadline",
                         text=f"Virginia lists {actual} against a target of {target} on {due}. The state marked the award “Metrics Achieved.”"))
    rows.append(dict(base, id=key+"-wage", date=due, kind="observed" if verified else "reported",
                     topic="jobs", unit="USD/year", value=actual_wage, title=f"{money(actual_wage)} average annual wage",
                     text=f"The state lists an average annual wage of {money(actual_wage)} against a target of {money(wage)}.",
                     limit=caveat))
    rows.append(dict(base, id=key+"-grant", date=signed, kind="context", topic="investment",
                     unit="USD", value=grant, title=f"{money(grant)} grant approved",
                     text="The Commonwealth’s Development Opportunity Fund lists the governor’s approved grant amount.",
                     limit="The date is the agreement date. Final disbursements may differ from approvals."))
    return rows


def va_rows(raw, url):
    require(raw.startswith(b"%PDF-") and url in VA_REPORTS, "Expected a Virginia PDF")
    asof, pages, projects = VA_REPORTS[url]
    rows = []
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        notes = " ".join(doc[-1].get_text().split())
        require(len(doc) == pages and "verified through VEC data and with local Commissioners of the Revenue" in notes,
                "Changed Virginia verification statement")
        if pages != 2:
            require(re.search(r"No formal verification procedures were in place prior to 0?4/0?1/17\.", notes),
                    "Changed Virginia verification period")
        for page, code, name, county in projects:
            flat = " ".join(doc[page-1].get_text().split())
            require(flat.startswith("Status report on Commonwealth's Development Opportunity Fund (COF)")
                    and "As of "+asof in flat and "actual capital investment" in flat.lower(),
                    "Changed Virginia performance table")
            rows.extend(va_project(flat, url, page, code, name, county))
    return rows


def collect(load=download):
    rows = []
    readers = [(NY, lambda data: ny_rows(json.loads(data))), (NV, nv_rows)]
    readers.extend((url, lambda raw, u=url: va_rows(raw, u)) for url in VA_REPORTS)
    for url, reader in readers:
        try:
            batch = reader(load(url))
            require(batch, "No matched state records")
            rows.extend(batch)
            print("Verified", len(batch), "records from", url)
        except (requests.RequestException, ValueError, TypeError, KeyError, RuntimeError, IndexError) as exc:
            print("Skipped state release", url, str(exc)[:140])
    return rows
