"""Dated operator and governor announcements. Recheck the original before publishing plans."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from typing import NamedTuple

from bs4 import BeautifulSoup
import pymupdf
import requests


class Release(NamedTuple):
    key: str
    place: str
    day: str
    stamp: str
    publisher: str
    project: str
    locator: str
    url: str
    digest: str
    paragraphs: list[str]
    pdf_page: int = 1
    date_page: int = 1


# The digest covers the headline and the complete matched paragraphs, or
# the full PDF. Never accept the same number in a different passage.
RELEASES = [
    Release("co-de3", "08031", "2025-10-06", "October 6, 2025",
            "CoreSite", "DE3 · Denver",
            "DE3 photo caption and GES neighborhood pledge",
            "https://www.coresite.com/news/coresite-achieves-key-construction-milestone-for-new-de3-data-center-in-denver",
            "2a9f85c065c3341f390c157e82b25934dcf82d8631b26bb48412fea26a4bb2ad",
            ["DENVER -","CoreSite's new DE3","Digital communities are"]),
    Release("ks-beale", "KS", "2026-04-28", "April 28, 2026",
            "Beale Infrastructure", "De Soto campus",
            "Opening paragraphs · Phase one and full buildout",
            "https://bealeinfra.com/beale-infrastructure-announces-hyperscale-kansas-data-center-campus-advancing-3-billion-infrastructure-investment/",
            "458870a0a1915154d6f454a706db24e09018773f339291c7b067c8f6102fc7de",
            ["SAN FRANCISCO","The first phase of the campus"]),
    Release("mt-polson", "30047", "2022-06-02", "June 02 2022",
            "Montana Governor’s Office", "Polson data center",
            "Opening paragraph and Kerr Dam plan",
            "https://news.mt.gov/Governors-Office/Gov_Gianforte_Celebrates_Announcement_of_New_Investment_in_Data_Center_Montana_Jobs",
            "c7243123654199f2fc7b9c479970acd113915d8faca35e4c887c75918c1506bf",
            ["BOZEMAN, Mont.","The investment will fund"]),
    Release("nd-ellendale", "38021", "2025-03-19", "March 19, 2025",
            "State of North Dakota", "Applied Digital · Ellendale",
            "Applied Digital expansion · Combined investment",
            "https://www.nd.gov/news/armstrong-inspects-applied-digital-expansion-housing-project-ellendale-signs-backup-power",
            "30e6ef2fa192b4a2d311d49f7d26347ca0e4f1d37efbfd94becf882b40d79de0",
            ["Gov. Kelly Armstrong today","Applied Digital continues"]),
    Release("nd-atlas", "ND", "2022-01-26", "January 26, 2022",
            "North Dakota Governor’s Office", "Atlas Power · Williston area",
            "Opening paragraphs · FX Solutions projections",
            "https://www.governor.nd.gov/news/burgum-one-worlds-largest-data-centers-locate-williston-area-industry-targets-growth-nd",
            "7a9420c04a97d17b860a7419be6b141a2c413b34cf7e1bd94b3371a94808dbe6",
            ["WILLISTON, N.D.","The Atlas Power Data Center"]),
    Release("hi-honolulu", "15003", "2022-10-18", "October 18, 2022",
            "DRFortress", "Honolulu expansion",
            "Subheading and opening paragraph · New cabinets",
            "https://www.drfortress.com/2022/10/18/drfortress-announces-major-data-center-expansion-to-meet-accelerated-demand-for-it-services/",
            "819b9ab74922c5d9901a6fb380a268dc422ccc3206e7264af4617c6fa6e8aaf8",
            ["The Honolulu-based facility","HONOLULU"]),
    Release("wa-quincy", "53025", "2023-06-15", "June 15, 2023",
            "Sabey Data Centers", "Quincy expansion",
            "Opening paragraph · New phase",
            "https://sabeydatacenters.com/news/sabey-data-centers-expands-its-quincy-campus",
            "27333f72cb591930c6b3a6a306683ae299416acc710068660a1794ab3ab93600",
            ["QUINCY, WASHINGTON"]),
    Release("sd-shlanta", "SD", "2022-06-28", "June 28, 2022",
            "SDN Communications", "Mark Shlanta Technology Park · Sioux Falls area",
            "Board decision and construction update",
            "https://sdncommunications.com/blog/sdn-names-expanding-data-center-site-mark-shlanta-technology-park",
            "68780e8e4c0feaa35e5b9fb139ab09a47b3796feff8f44fc265281295dba6819",
            ["In the case of SDN","In one of Shlanta","Construction on the project"]),
    Release("ak-duck", "02185", "2024-11", "Starting Date: November 2024",
            "TA Infrastructure Management", "Duck Island Unit · North Slope trial",
            "LAS 35307 · PDF pp. 2–3 · Proposed term and project description",
            "https://aws.state.ak.us/OnlinePublicNotices/Notices/Attachment.aspx?id=151373",
            "14fc0b350c930eeb07d68c677eec5a640adb2a44dcebba5e6aa539e92fb03267", [], 3, 2),
    Release("dc-octo", "DC", "2019", "RFS-OCTO-2019-7",
            "DC Department of General Services", "OCTO · District colocation request",
            "RFS-OCTO-2019-7 · PDF p. 1 · Location and space requirements",
            "https://dgs.dc.gov/sites/default/files/dc/sites/dgs/publication/attachments/RFS%20for%20OCTO%20DC%20Colocation%20Services%20%282019.07.29%29.pdf",
            "214b3198b5ff98a32f7b207effbd582c7244c77643b51c81526ac496aae48a1d", []),
    Release("wa-msft", "WA", "2026-10", "updated October 2026",
            "Microsoft", "Quincy and Wenatchee areas",
            "PDF p. 1 · Construction jobs and hours",
            "https://local.microsoft.com/wp-content/uploads/2025/10/Microsoft-datacenters-in-Washington.pdf",
            "140d9218e0597d4e61b2bb05bf2e6ff46ed92b63bc55c91c2f9f45574e8c4e68",
            []),
]


class Target(NamedTuple):
    topic: str
    value: float
    unit: str
    excerpt: str
    title: str
    limit: str
    due: str | None = None


TARGETS = {
    "co-de3": [
        Target("buildings", 180000, "sq ft", "180,000-square-foot facility", "180,000 square feet at DE3",
               "This footprint covers the building. The wider Denver campus has its own projection.", "2026"),
        Target("community", 25000, "USD", "pledged an additional $25,000", "An additional $25,000 for neighborhood groups",
               "The pledge combines CoreSite and its partners. The announcement does not document payments.")],
    "ks-beale": [
        Target("jobs", 50, "jobs", "50 operational roles", "50 operations jobs in the first phase",
               "Construction jobs and later phases are separate."),
        Target("investment", 3000000000, "USD", "estimated development value of $3 billion",
               "$3 billion in estimated development value", "This estimate covers full buildout. Actual expenditure is unknown."),
        Target("buildings", 1000000, "sq ft", "more than one million square feet", "Over a million square feet across four buildings",
               "The figure is a lower bound for the entire proposed campus.")],
    "mt-polson": [
        Target("electricity", 50, "MW", "50MW data center utilizing renewable hydropower", "50 MW planned in Polson",
               "This historical design figure cannot establish current project status, energy use or power sourcing.")],
    "nd-ellendale": [
        Target("investment", 5000000000, "USD", "combined investment of $5 billion", "$5 billion across the Ellendale buildout",
               "The announcement discusses multiple stages of high-performance computing construction.")],
    "nd-atlas": [
        Target("jobs", 30, "jobs", "more than 30 permanent jobs", "More than 30 permanent jobs",
               "The developer gave a lower bound. Temporary construction work is separate."),
        Target("investment", 1900000000, "USD", "$1.9 billion, multiyear project", "$1.9 billion project near Williston",
               "The development includes cryptocurrency mining and high-performance computing. Spending can span multiple phases.")],
    "hi-honolulu": [
        Target("buildings", 200, "cabinets", "add 200 cabinets", "200 additional cabinets in Honolulu",
               "The target counts new cabinets available to lease. It cannot establish occupancy or actual load.", "Q1 2023")],
    "wa-quincy": [
        Target("electricity", 85, "MW", "over 85 MW of critical power", "Over 85 MW of added critical power",
               "This is the announced lower bound for two additional buildings. Metered electricity use remains unknown.")],
    "sd-shlanta": [
        Target("buildings", 2, "× original size", "double the size of the existing data center", "Double the existing data center",
               "SDN described relative size. The original raised floor area alone cannot establish the completed footprint.")],
    "ak-duck": [
        Target("electricity", 1.4, "MW", "1.4 MW of bitcoin mining computers", "1.4 MW proposed for a mining trial",
               "The date is the requested start month for one container. The filing establishes neither operation nor measured demand.")],
    "dc-octo": [
        Target("buildings", 4000, "sq ft", "Approximately 4,000 SF secured data hall",
               "About 4,000 square feet sought for a secure data hall",
               "The District sought a lease within its boundaries. A request for space cannot establish an award or a new building."),
        Target("electricity", 700, "kW", "Critical Power Demand: 700 kW", "700 kW requested for colocation",
               "This is the District tenant’s requirement. Actual demand and the host facility’s capacity remain unknown.")],
    "wa-msft": [
        Target("jobs", 2470, "construction jobs", "approximately 2,470 construction jobs", "About 2,470 construction jobs",
               "Microsoft's estimate covers new facilities across both areas. It excludes permanent staffing.")],
}


def download(url):
    if not any(r.url == url for r in RELEASES):
        raise ValueError("Unknown release")
    with requests.get(url, timeout=(5, 12), stream=True, allow_redirects=False,
                      headers={"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io)"}) as res:
        if res.status_code != 200:
            raise ValueError("Unavailable release")
        data = bytearray()
        for part in res.iter_content(65536):
            data.extend(part)
            if len(data) > 13_000_000:
                raise ValueError("Oversize release")
    return bytes(data)


def extract(release, raw):
    pdf = not release.paragraphs
    if pdf:
        if sha256(raw).hexdigest() != release.digest:
            raise ValueError("Revised PDF")
        with pymupdf.open(stream=raw, filetype="pdf") as doc:
            context = " ".join(doc[release.pdf_page-1].get_text().split())
            body = " ".join(doc[release.date_page-1].get_text().split())
    else:
        doc = BeautifulSoup(raw.decode("utf-8"), "html.parser")
        body = " ".join(doc.get_text(" ").split())
        paragraphs = [" ".join(p.get_text(" ").split()) for p in doc.select("p")]
        if not doc.h1:
            raise ValueError("Missing headline")
        chunks = [" ".join(doc.h1.get_text(" ").split())]
        for prefix in release.paragraphs:
            match, = [p for p in paragraphs if p.startswith(prefix)]
            chunks.append(match)
        context = "\n".join(chunks)
        if sha256(context.encode()).hexdigest() != release.digest:
            raise ValueError("Changed announcement")
    if release.stamp not in body:
        raise ValueError("Missing announcement date")
    rows = []
    for t in TARGETS[release.key]:
        if t.excerpt not in context:
            raise ValueError("Missing passage")
        key = "west-" + release.key + "-" + t.topic
        row = dict(id=key+"-plan", deal=key, place=release.place, date=release.day,
                   source=release.publisher, project=release.project,
                   medium="government" if ".gov/" in release.url or release.key == "dc-octo" else "company",
                   kind="plan", stage="projected", value=t.value, unit=t.unit,
                   url=release.url+(f"#page={release.pdf_page}" if pdf else ""), locator=release.locator,
                   topic=t.topic, title=t.title, text=f'{release.publisher} described the plan as “{t.excerpt}”.',
                   limit=t.limit)
        if t.due:
            row["due"] = t.due
        rows.append(row)
    return rows


def collect(load=download):
    def read(release):
        try:
            return extract(release, load(release.url))
        except (requests.RequestException, ValueError, RuntimeError, IndexError) as error:
            print("Release unavailable or changed", release.key, type(error).__name__, flush=True)
            return []
    with ThreadPoolExecutor(max_workers=4) as pool:
        return [row for rows in pool.map(read, RELEASES) for row in rows]
