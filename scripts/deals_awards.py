"""Verify state incentive tables and emit Cloudpost evidence. No transaction is a campus total."""
from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
import re
import sys

import pymupdf
import requests

ROOT = Path(__file__).resolve().parents[1]
PILOT = json.loads((ROOT / "docs/pilot.json").read_text())["projects"]
DCEO = "https://dceo.illinois.gov/content/dam/soi/en/web/dceo/aboutdceo/reportsrequiredbystatute/"
URLS = {
    "ia25": "https://opportunityiowa.gov/media/7827/download?inline=",
    "ia14": "https://www.legis.iowa.gov/docs/publications/SD/435115.pdf",
    "il25": DCEO + "2025-data-centers-annual-report.pdf",
    "il24": DCEO + "2024-data-centers-annual-report-submission.pdf",
}
# Match an actual award, legal entity and municipality. Sector cannot be inferred
# from a company name across all the state's incentive programs.
IOWA = {
    "13-HQJTC-046": ("Microsoft Corporation", "West Des Moines", "Dallas", "19049"),
    "14-HQJTC-028": ("Microsoft Corporation", "West Des Moines", "Dallas", "19049"),
    "17-HQJTC-006": ("Microsoft Corporation", "West Des Moines", "Warren", "19181"),
    "19-HQJPTC-025": ("Siculus, Inc.", "Altoona", "Polk", "19153"),
    "13-HQJTC-040": ("Siculus, Inc.", "Altoona", "Polk", "19153"),
    "18-HQJTC-008": ("Apple Inc.", "Waukee", "Dallas", "19049"),
    "23-HQJPTC-005": ("Google, LLC", "Council Bluffs", "Pottawattamie", "19155"),
    "24-HQJPTC-012": ("Google, LLC", "Cedar Rapids", "Linn", "19113"),
}
# Multi-county municipalities (including Elk Grove Village, Aurora and
# Hoffman Estates) remain at state scope until a parcel match is available.
IL_PLACE = {
    "Franklin Park":"17031", "Northlake":"17031", "Des Plaines":"17031",
    "Itasca":"17043", "Lisle":"17043", "Wood Dale":"17043",
    "Volo":"17097", "Grayslake":"17097", "Yorkville":"17093", "DeKalb":"17037",
}
IL_ALIAS = {
    "Metro Edge": "MEDP Mission Critical Facility, LLC dba Metro Edge",
    "Elk Grove Village Property LLC": "Elk Grove Village Property LLC (Phase 1)",
    "Serverfarm LLC": "Serverfarm LLC dba SF CH1, LLC",
    "EdgeConneX": "EdgeConneX, Inc.",
    "Aligned Data Centers": "Aligned Data Centers (EGV) PropCo, LLC",
}


def check(condition, detail):
    if not condition:
        raise ValueError(detail)


def fetch(source):
    # Fixed, direct HTTPS downloads only. A failed or changed schema cannot
    # silently replace any previous edition or supply a zero.
    with requests.get(URLS[source], stream=True, allow_redirects=False, timeout=(8,40)) as r:
        check(r.status_code == 200, f"{source} HTTP {r.status_code}")
        data = bytearray()
        for chunk in r.iter_content(65536):
            data.extend(chunk)
            check(len(data) <= 8_000_000, "Report too large")
    check(data.startswith(b"%PDF-"), "Expected PDF")
    return bytes(data)


def clean(s):
    return " ".join(s.split())


def iso(s):
    return datetime.strptime(s,"%m/%d/%Y").date().isoformat()


def usd(s):
    check(re.fullmatch(r"\$(?:0|[1-9]\d{0,2}(?:,\d{3})*)",s), "Invalid dollar amount")
    return int(s[1:].replace(",",""))


def slug(s):
    return re.sub("[^a-z0-9]+","-",s.lower()).strip("-")


def label(entry, state, ref, company):
    for i,(st,key,entity) in enumerate(PILOT,1):
        if (st,key)==(state,ref) and company.startswith(entity):
            entry["pilot"] = i


def job_counts(values):
    check(len(values)==4 and all(s.isdigit() for s in values),"Unexpected job columns")
    created, retained, other, total = map(int,values)
    check(created+retained+other==total,"Jobs do not reconcile")
    return total, f"{created} credited as created, {retained} retained and {other} in the other category"


def ia_rows(ref, date, page, status, cells):
    company, city, county, place = IOWA[ref]
    brand = company.split()[0].strip(",")
    key = "ia-" + ref.lower()
    project = f"{brand} · {city} · {ref}"
    base = dict(place=place, project=project, source="Iowa Economic Development Authority",
                medium="government", url=URLS["ia25"]+f"#page={page}",
                locator=f"FY 2025 · PDF p. {page} · {ref} · {status} · status definitions pp. 6–7")
    if city=="West Des Moines":
        base["places"]=["west-des-moines"]
    label(base,"IA",ref,company)
    check(len(cells)=={"successful":20,"maintenance":24,"performance":15}[status],
          f"Unexpected {ref} layout ({len(cells)} columns)")
    cost, capital, funding, ceiling = map(usd,cells[:4])
    check(capital<=cost and funding==0 and ceiling<=capital,"Unexpected incentive columns")
    check(re.fullmatch(r"\d+(?:\.\d+)?",cells[12]),"Expected wage")
    completion,maintenance=iso(cells[13] if status=="performance" else cells[17]),iso(cells[-1])
    check(date<=completion<=maintenance,"Invalid award chronology")
    limit="Award totals can include other roles. They cannot establish current payroll or how many hires live locally."
    jobs=dict(base,topic="jobs",deal=key+"-jobs",unit="jobs",limit=limit,due=completion)
    stages=[("projected","plan",date,4,"The initial projection"),
            ("contracted","contract","2025-06-30",8,"The contract")]
    if status=="successful":
        stages.append(("final","observed","2025-06-30",13,"The final state count"))
    elif status=="maintenance":
        stages.append(("progress","reported","2025-06-30",13,"The reported count"))
        job_counts(cells[19:23])
    for stage,kind,period,start,description in stages:
        n,components=job_counts(cells[start:start+4])
        item=dict(jobs,id=f"{key}-jobs-{stage}",kind=kind,stage=stage,date=period,
                  title=f"{n} jobs · {description.lower().removeprefix('the ')}",
                  value=n,text=f"{description} for {city}, {county} County, includes {components}.")
        if stage=="contracted":
            heading="June 2024" if status=="successful" else "June 2023"
            item["limit"]=f"June 2025 is the report cutoff. The contracted jobs column says {heading}. The contract signing date is uncertain."
            item["text"]+=f" The table lists completion on {completion} and maintenance through {maintenance}."
        if stage=="final":
            check(n>=job_counts(cells[8:12])[0],"Closed project total conflicts with contract")
            item["limit"]="June 2025 is the report cutoff. "+limit
            item["outcome"]="met"
            item["text"]+=" Iowa closed this award as successful after checking its terms."
        if stage=="progress":
            item["limit"]="The state lists this award in maintenance. The reported count is provisional."
        yield item
    yield dict(base, id=key+"-capital", kind="plan", topic="investment", date="2025-06-30",
               title=f"${capital:,} in planned capital investment · FY 2025", value=capital, unit="USD",
               text=f"The FY 2025 report lists this investment for {city}, {county} County, on the award dated {date}.",
               limit="The 2025 figure may revise earlier terms. Do not add them. Total costs can include other expenses.")
    yield dict(base,id=key+"-tax",kind="context",topic="tax",date="2025-06-30",
               title=f"${ceiling:,} maximum tax benefit · FY 2025", value=ceiling,unit="USD",
               text=f"Iowa lists this ceiling for the {city} award dated {date} in its FY 2025 report. Earlier figures may differ.",
               limit="This is the maximum under this award. Actual benefits claimed and other incentives are separate.")
    if status!="performance":
        spent=usd(cells[18])
        yield dict(base,id=key+"-cost",kind="reported",topic="investment",date=completion,
                   title=f"${spent:,} total project cost",value=spent,unit="USD",
                   text=f"Iowa lists the total project cost at completion in {city}. The initial project budget was ${cost:,}.",
                   limit="Total cost includes more than the capital investment category. This figure covers one award.")


def iowa(pdf):
    with pymupdf.open(stream=pdf,filetype="pdf") as doc:
        check(len(doc)==43 and "FY2025 ANNUAL REPORT" in doc[6].get_text()
              and "Closed Projects - Successful" in doc[6].get_text(),"Wrong Iowa report")
        found=set()
        for page in doc:
            raw=page.get_text()
            if not any(ref in raw for ref in IOWA):
                continue
            head=clean(raw.split("AWARD")[0])
            if head.startswith("Closed Projects - Successful"):
                status="successful"
                check("FINAL JOBS" in raw,"Missing final jobs heading")
            elif head.startswith("Projects Under Contract - Maintenance Period"):
                status="maintenance"
                check("REPORTED JOBS" in raw,"Missing reported jobs heading")
            elif head.startswith("Projects Under Contract - Performance Period"):
                status="performance"
            else:
                raise ValueError("New Iowa status. Check the contract before classifying delivery.")
            check("CONTRACTED JOBS" in raw and "PROJECTED JOBS" in raw,"Missing jobs headings")
            words=page.get_text("words")
            # PDF reading order differs from column order. Anchor on the
            # agreement number, then read each line by x coordinate.
            for _,y,_,_,word,*_ in words:
                ref=word.strip("()")
                if ref not in IOWA:
                    continue
                check(ref not in found,"Ambiguous Iowa award")
                found.add(ref)
                def line(low,high):
                    return [w[4] for w in sorted(words) if low < w[1]-y < high]
                company,city,county,_=IOWA[ref]
                name,award=" ".join(line(-3,5)).rsplit(" - ",1)
                check(name==f"{company} ({ref})" and " ".join(line(6,17))==f"{city} ({county} County)",
                      "Iowa company or place changed")
                yield from ia_rows(ref,iso(award),page.number+1,status,line(17,32))
        check(found==set(IOWA),"Missing Iowa awards")


def portfolio(pdf, current):
    # This earlier, sector-specific table explicitly identifies the projects
    # as data centers. Historical terms may differ from later amendments.
    places = {"Cedar Rapids": "19113", "Council Bluffs": "19155", "Urbandale": "IA",
              "West Des Moines": "west-des-moines", "Altoona": "19153", "Waukee": "19049"}
    with pymupdf.open(stream=pdf, filetype="pdf") as doc:
        check(len(doc) == 2 and "Tax Incentives for Data Center Businesses" in clean(doc[0].get_text()),
              "Wrong IEDA portfolio")
        table = clean(doc[1].get_text())
    header, body = table.split("Maintenance Date ", 1)
    check("Capital Investment Loans Tax Benefits Awarded" in header, "Changed portfolio header")
    body, totals = body.split(" $3,306,374,835 ", 1)
    check(totals.startswith("$3,305,019,689 $240,000 $77,767,322 $24.07 332 DECEMBER 2014"),
          "Changed portfolio totals")
    pattern = re.compile(r"(.{1,36}?) (" + "|".join(places) + r") ([0-9/]+) "
                         r"((?:\$[0-9,]+ ){3,4})(?:\$[0-9.]+|N/A) (\d+|N/A) "
                         r"([0-9/]+) ([0-9/]+|N/A)(?: |$)")
    count = cost = capital = tax = jobs = overlaps = loans_total = 0
    while body:
        match = pattern.match(body)
        check(match, "Unknown project in IEDA portfolio")
        company, city, date, amounts, total, completion, maintenance = match.groups()
        body = body[match.end():]
        date = iso(date)
        budget, investment, *loans, benefits = map(usd, amounts.split())
        n = None if total == "N/A" else int(total)
        count += 1
        # Printed cost, capital and loan totals omit the first (Inteconnect)
        # row. Keep it identifiable, and reconcile the other nine separately.
        if company == "Inteconnect Inc.":
            check((budget, investment, loans, benefits, n) == (150000, 140000, [100000], 0, None),
                  "Changed first row in 2014 portfolio")
        else:
            cost += budget
            capital += investment
            loans_total += sum(loans)
        tax += benefits
        if n is not None:
            jobs += n
        prefix = f"{company.split()[0].strip(',')} · {city} · "
        identity = [r for r in current if r.get("stage") == "projected" and
                    r["project"].startswith(prefix) and r["date"] == date]
        check(len(identity) <= 1, "Ambiguous historical agreement")
        base = dict(place=places[city], project=prefix+date, source="Iowa Economic Development Authority",
                    medium="government", url=URLS["ia14"]+"#page=2", kind="context", date="2014-12",
                    locator=f"December 2014 · Project Data Summary · PDF p. 2 · {company} · {city} · {date}",
                    limit="The 2014 portfolio lists award terms. They can change and cannot establish delivery.")
        if identity:
            old = identity[0]
            check(old["value"] == n, "Historical job projection changed")
            base.update({k: old[k] for k in ("place","places","project","pilot") if k in old})
            overlaps += 1
        key = "ia-portfolio-" + slug(prefix+date)
        description = f"Iowa identifies {company} in {city} as a data center project awarded on {date}."
        if company == "Inteconnect Inc.":
            base["limit"] = "The printed totals exclude this row’s costs, investment and loan. The row shows award terms only."
        yield dict(base, id=key+"-jobs", topic="jobs", value=n, unit="jobs" if n is not None else None,
                   title=f"{n} jobs in the 2014 portfolio" if n is not None else "Data center award with no job figure",
                   text=description+" The table gives "+(f"{n} total jobs." if n is not None else "no job count."))
        yield dict(base, id=key+"-capital", topic="investment", value=investment, unit="USD",
                   title=f"${investment:,} in capital investment listed in 2014",
                   text=description+f" The award lists ${budget:,} in total project costs.")
        yield dict(base, id=key+"-tax", topic="tax", value=benefits, unit="USD",
                   title=f"${benefits:,} in tax benefits listed in 2014",
                   text=description+" Awarded benefits can differ from tax credits actually claimed.")
    check((count, cost, capital, loans_total, tax, jobs, overlaps) == (10, 3306374835, 3305019689, 240000, 77767322, 332, 3),
          "Historical portfolio does not reconcile")


def illinois(pdf, year):
    current=year==2025
    first=8 if current else 16
    with pymupdf.open(stream=pdf,filetype="pdf") as doc:
        check(len(doc)==(10 if current else 19) and f"December 31, {year}" in clean(doc[2].get_text())
              and "Data Center Investment Program" in clean(doc[2].get_text()),"Wrong DCEO report")
        rows=[]
        for page in [first,first+1]:
            body=clean(doc[page-1].get_text()).removeprefix(str(page)+" ")
            if page==first:
                header,body=body.split("Underserved ",1)
                check("Investment Commitment" in header and "New Jobs" in header and
                      (("Reported Investment as of 5/31/2025" in header) != current),"Changed Illinois columns")
            else:
                body,foot=body.split("1The Capital Investment",1)
                check("60-month" in foot,"Changed Illinois term")
                body=body.split(" 34 $" if current else " Totals ",1)[0]
            while body:
                r=re.match(r"(.{2,88}?) (202[0-5]) ([A-Za-z ]+) (\$[\d,]+) (\$[\d,]+) "
                           r"(?:(\$[\d,]+) )?(\d+) ([YN])(?: |$)",body)
                check(r, f"Invalid agreement layout on p. {page}")
                name,when,city,cost,second,third,jobs,designation=r.groups()
                check((third is None)==current and int(when)<=year,"Unexpected dollar column")
                pledged=usd(cost)
                estimate=usd(third or second)
                basis=pledged if current else usd(second)
                check(abs(basis/16-estimate)<=0.5,"Tax estimate differs from its stated basis")
                rows.append(dict(name=name,year=when,city=city,pledged=pledged,estimate=estimate,
                                 spent=None if current else basis,jobs=int(jobs),page=page,designated=designation=="Y"))
                body=body[r.end():].strip()
        totals=(len(rows),sum(x["pledged"] for x in rows),sum(x["jobs"] for x in rows),
                sum(x["designated"] for x in rows))
        check(totals==((34,10665815092,731,16) if current else (27,8106549576,591,11)),
              "Illinois program totals changed")
        if not current:
            check(sum(x["spent"] for x in rows)==15731146724,"Reported investments do not reconcile")
        return rows


def il_rows(agreements, previous):
    # No ID appears in the table. Never join on just year or just city.
    matched=set()
    for row in agreements:
        name, when, city = row["name"], row["year"], row["city"]
        project=f"{name} · {city} · {when}"
        key="il-"+slug(project)
        page=row["page"]
        location=IL_PLACE.get(city,"IL")
        base=dict(place=location, project=project, source="Illinois DCEO", medium="government",
                  url=URLS["il25"]+f"#page={page}",locator=f"2025 MOU table · PDF p. {page} · {name} · {city} · {when}")
        label(base,"IL",f"{when} {city}",name)
        deal=key+"-investment"
        yield dict(base,id=deal+"-contracted",kind="contract",topic="investment",deal=deal,
                   date=when,stage="contracted",value=row["pledged"],unit="USD",
                   title=f"${row['pledged']:,} investment commitment",
                   text=f"The {when} agreement lists this capital commitment in {city}, Illinois.",
                   limit="The agreement sets its own 60-month investment window. The public table gives no exact deadline.")
        yield dict(base,id=key+"-jobs",kind="context",topic="jobs",date="2025-12-31",
                   value=row["jobs"],unit="jobs",title=f"{row['jobs']} new jobs listed",
                   text=f"The Illinois agreement table lists this count for {city} in the new jobs column.",
                   limit="The table alone cannot establish the number of people hired or retained.")
        yield dict(base,id=key+"-tax",kind="context",topic="tax",date="2025-12-31",
                   value=row["estimate"],unit="USD",title=f"${row['estimate']:,} in estimated tax benefits",
                   text="The 2025 report estimates the benefit at 6.25% of the capital commitment.",
                   limit="This is an estimate. The company’s actual exemptions and local tax receipts remain separate questions.")
        if when=="2025":
            continue
        exact=[i for i,item in enumerate(previous) if item["year"]==when and item["city"]==city
               and name in {item["name"],IL_ALIAS.get(item["name"])}]
        check(len(exact)==1 and exact[0] not in matched,"Cannot identify a unique prior agreement")
        matched.add(exact[0])
        old=previous[exact[0]]
        old_page=old["page"]
        progress=dict(base,id=deal+"-reported",kind="reported",topic="investment",date="2025-05-31",
                      value=old["spent"],unit="USD",title=f"${old['spent']:,} reported invested",
                      text=f"The 2024 report lists investment as of May 31, 2025 for {old['name']} in {city}.",
                      limit="An interim amount cannot establish compliance. Zero here means the table lists zero.",
                      url=URLS["il24"]+f"#page={old_page}",
                      locator=f"2024 MOU table · PDF p. {old_page} · {old['name']} · {city} · {when}")
        if old["pledged"]==row["pledged"]:
            progress.update(deal=deal,stage="progress")
            if old["spent"]:
                progress["limit"]="Reported progress alone cannot establish compliance. Check the agreed period and independent findings."
        else:
            # Northlake's figure changed across editions. Preserve the earlier
            # amount with its basis instead of using the later target.
            progress["limit"]=f"The earlier report lists a ${old['pledged']:,} commitment. The newer amount differs, so the two figures remain unpaired."
        yield progress
    check(len(matched)==len(previous),"Unresolved previous agreements")


def collect(load=fetch):
    rows=list(iowa(load("ia25")))
    rows.extend(portfolio(load("ia14"),rows))
    rows.extend(il_rows(illinois(load("il25"),2025),illinois(load("il24"),2024)))
    check(len({r["id"] for r in rows})==len(rows),"Duplicate evidence identity")
    pilots=[r["pilot"] for r in rows if r.get("pilot") and r.get("stage")=="contracted"]
    check(sorted(pilots)==list(range(1,len(PILOT)+1)),"Pilot membership changed")
    return rows


if __name__=="__main__":
    records=collect()
    Path(sys.argv[1]).write_text(json.dumps(records,ensure_ascii=False,allow_nan=False)+"\n")
    print(f"Checked {len(IOWA)} Iowa awards and 34 Illinois agreements. Published {len(records)} records.")
