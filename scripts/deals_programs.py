"""Program measures. Never attribute a collective outcome to one project."""
from bs4 import BeautifulSoup
import pymupdf
import requests

MI="https://www.michiganbusiness.org/globalassets/documents/reports/legislative-reports/qualified-data-centers-jobs-creation-report-12-12-25.pdf"
WA="https://leg.wa.gov/jlarc/taxReports/2026/data/c/report.html"


def get(url):
    if url not in (MI,WA):
        raise ValueError("Unknown program")
    with requests.get(url,timeout=(6,18),allow_redirects=False,stream=True) as res:
        if res.status_code!=200:
            raise ValueError("Unavailable program")
        buffer=bytearray()
        for part in res.iter_content(65536):
            buffer.extend(part)
            if len(buffer)>5_000_000:
                raise ValueError("Oversize program")
        return bytes(buffer)


def michigan(text):
    text=" ".join(text.split())
    if not all(t in text for t in (
        "December 12, 2025","Qualified Data Centers Jobs Creation Report",
        "the co-located businesses, and the contractors", "collectively",
        "at least 1,000 data center industry jobs", "reported and verified that as of December 1, 2025, a total of 2,972",
        "have been created since January 1, 2016", "Treasury has confirmed", "extended through December 31, 2050"
    )):
        raise ValueError("Unexpected qualification memorandum")
    deal="mi-qdc-employment-2025"
    base=dict(place="MI",project="Michigan · Qualified data center exemption",medium="government",scope="program",
              topic="jobs",source="Michigan Strategic Fund",url=MI+"#page=1",unit="jobs",deal=deal,
              due="2026-01-01",limit="This statewide test includes related industry jobs, colocated businesses and contractors. Individual sites cannot claim the total.")
    return [
        dict(base,id=deal+"-threshold",kind="contract",stage="contracted",date="2024",value=1000,
             title="1,000 jobs to extend the exemption",locator="December 2025 memorandum · p. 1 · statutory test",
             text="Michigan required at least 1,000 new jobs statewide since January 2016 to keep the exemption after January 1, 2026."),
        dict(base,id=deal+"-verified",kind="observed",stage="final",date="2025-12-01",value=2972,outcome="met",
             title="Michigan reached its statewide jobs threshold",locator="December 2025 memorandum · p. 1 · verified count and Treasury confirmation",
             text="Local development agencies verified 2,972 jobs by December 1, 2025. Treasury confirmed the exemption would continue through 2050.")
    ]


def michigan_report():
    with pymupdf.open(stream=get(MI),filetype="pdf") as pdf:
        return michigan(pdf[0].get_text())


def washington(raw):
    text=" ".join(BeautifulSoup(raw,"html.parser").get_text(" ",strip=True).split())
    if not all(s in text for s in ("Data Centers in Urban Counties","Six beneficiaries reported a total of 13 jobs in 2023",
            "Eight beneficiaries reported 40 jobs in 2024","cumulative total is 53 new jobs",
            "Department of Revenue has not verified job numbers",
            "estimated $4.1 million in fiscal year 2023", "$10.3 and $13.4 million in fiscal years 2024 and 2025",
            "In 2026, estimated savings are expected to be about $14.6 million")):
        raise ValueError("Review Washington tax report")
    base=dict(place="WA",scope="program",medium="government",source="Washington Legislature · JLARC",
              url=WA,project="Washington · Urban county data center exemption")
    rows=[]
    for year,count in [(2023,13),(2024,40)]:
        rows.append(dict(base,id=f"wa-urban-jobs-{year}",topic="jobs",date=str(year),value=count,unit="jobs",kind="reported",
                         title=f"{count} family-wage jobs reported in {year}",locator=f"2026 review · Beneficiaries report adding family-wage jobs · {year}",
                         text=f"Participating companies reported {count} new family-wage jobs during {year}. The two reporting years cover distinct additions.",
                         limit="The Department of Revenue had not verified these numbers. They cover only participating urban data centers."))
    for year,amount in [(2023,4.1),(2024,10.3),(2025,13.4),(2026,14.6)]:
        rows.append(dict(base,id=f"wa-urban-exemption-{year}",topic="tax",date=str(year),value=amount,unit="million USD",kind="reported",
                         title=f"FY {year} · ${amount} million in estimated sales tax savings",
                         locator=f"2026 tax preference review · Estimated beneficiary savings · FY {year}",
                         text="JLARC estimates the sales and use tax saved by participating data center owners and tenants."+
                              (" The 2026 amount was a forecast." if year==2026 else ""),
                         limit="This is a program estimate. It cannot establish the net impact on local tax revenue."))
    return rows


def washington_report():
    return washington(get(WA))
