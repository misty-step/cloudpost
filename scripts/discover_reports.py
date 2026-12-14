"""Read project-specific water forecasts from original public filings.

Requires requests==2.34.2 and PyMuPDF==2.2. Project identifiers select
records, never quantities. A changed identity, unit or scope needs review.
"""

import html
import json
import math
import re
import time
from datetime import date, datetime, timezone
from pathlib import Path

import pymupdf
import requests

DATA = Path(__file__).resolve().parents[1] / "src/data"
EL_PASO = "https://www.elpasotexas.gov/data-centers"
META = "https://datacenters.atmeta.com/wp-content/uploads/2026/09/Meta_s-El-Paso-Data-Center.pdf"
CORESITE = "https://www.coresite.com/data-centers/locations"
SV9 = "https://ceqanet.lci.ca.gov/2020070532/2"
LAURELWOOD = "https://efiling.energy.ca.gov/GetDocument.aspx?DocumentContentId=63556&tn=231721"
WATER = "annualWaterMgy"
DAILY = "peakOrAvgWaterMgd"
DECIMAL = r"([0-9]+(?:\.[0-9]+)?)"


class Unavailable(ValueError):
    """Retry missing or unreadable records without involving an editor."""


class ReviewNeeded(ValueError):
    """The source was available but the evidence no longer matches."""


def require(condition, reason):
    if not condition:
        raise ReviewNeeded(reason)


def one(pattern, text):
    hits = re.findall(pattern, text)
    if not hits:
        raise Unavailable("No complete statement of the project, quantity, date or units")
    require(len(hits) == 1, "Multiple matching statements in the same document")
    return hits[0]


def fetch(url, retry=True):
    # No arbitrary links from filings or HTTP redirects. Even the CEQA
    # attachment destination is checked against its state filing ID below.
    with requests.get(url, headers={"User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)"},
                      timeout=(8, 35), stream=True, allow_redirects=False) as response:
        if response.status_code == 429 and retry:
            wait = response.headers.get("Retry-After", "60")
            if wait.isdecimal() and 0 < int(wait) <= 90:
                response.close()
                time.sleep(int(wait))
                return fetch(url, retry=False)
        if response.status_code != 200:
            raise OSError(f"HTTP {response.status_code} from {url}")
        body = bytearray()
        for chunk in response.iter_content(65536):
            body.extend(chunk)
            if len(body) > 32 * 1024 * 1024:
                raise OSError("Report exceeds 32 MiB")
        return bytes(body)


def pdf_pages(url, *numbers):
    raw = fetch(url)
    if not raw.startswith(b"%PDF-"):
        raise Unavailable("Missing PDF document")
    with pymupdf.open(stream=raw, filetype="pdf") as doc:
        if doc.needs_pass or len(doc) < max(numbers):
            raise Unavailable("Unreadable or changed PDF")
        return [" ".join(doc[n - 1].get_text().split()) for n in numbers]


def peering(row, code, number, name, address):
    require(row.get("peeringDbFacId") == number, "Changed PeeringDB facility link")
    records = json.loads(fetch(f"https://www.peeringdb.com/api/fac/{number}"))["data"]
    if not records:
        raise Unavailable("Missing PeeringDB record")
    require(len(records) == 1, "Ambiguous PeeringDB record")
    p = records[0]
    require((p["id"], p["name"], p["address1"], p["city"], p["state"], p["status"])
            == (number, name, address, "Santa Clara", "CA", "ok"), "PeeringDB identity changed")
    require(row["name"] == code and row["state"] == "CA" and row["county"] == "Santa Clara County",
            "Catalog no longer matches Santa Clara project")
    return f"PeeringDB #{number} identifies {name} at {address}, Santa Clara."


def claim(value, metric, basis, identity, title, publisher, url, day, kind, epistemic="filed"):
    require(math.isfinite(value) and value > 0, "Missing or invalid water quantity")
    return dict(metric=metric, value=value, projection=True, basis=basis, identity=identity,
                asOf=day, epistemic=epistemic,
                source=dict(title=title, publisher=publisher, url=url, date=day, kind=kind))


def el_paso_values(text):
    cap, avg = one(r"The total maximum allocation for Tier III is " + DECIMAL
                   + r" million GPD, with an average GPD of " + DECIMAL + r" million\.", text)
    full = one(r"The maximum permitted use at full build out \(" + DECIMAL
               + r" million gallons per day\)", text)
    require(float(cap) == float(full) and 0 < float(avg) <= float(cap),
            "Tier III and full-build values disagree")
    return float(cap), float(avg)


def el_paso(row):
    require((row["name"], row["state"], row["county"], row["operator"]) ==
            ("Meta El Paso Data Center", "TX", "El Paso County", "META"), "Changed Meta site")
    cover, = pdf_pages(META, 1)
    require("Meta El Paso Data Center" in cover and "El Paso Data Center" in cover
            and "Texas" in cover, "Meta no longer confirms El Paso")
    sitemap = fetch("https://www.elpasotexas.gov/sitemap.xml").decode()
    day = one(r"<loc>" + re.escape(EL_PASO) + r"</loc>\s*<lastmod>(\d{4}-\d\d-\d\d)</lastmod>", sitemap)
    page = fetch(EL_PASO).decode()
    require("<h2>Northeast El Paso META Data Center" in page, "Different city project")
    section = one(r"<h2>FAQs For META Data Center</h2>([\s\S]*?)(?=<h2|</main>|</body>)", page)
    text = " ".join(html.unescape(re.sub("<[^>]+>", " ", section)).split())
    cap, avg = el_paso_values(text)
    return claim(cap, DAILY,
                 f"The city gives Meta a maximum allocation of {cap:g} million gallons per day "
                 f"at full build-out and an expected average of {avg:g} million. "
                 "The date is the city's last update to its project page.",
                 f"Meta's Texas fact sheet confirms the named El Paso site in the city agreement. {META}",
                 "Northeast El Paso Meta data center, water allocation by phase",
                 "City of El Paso", EL_PASO + "#e2151", day, "municipal_or_court_record", "permitted")


def coresite(row):
    require((row["name"], row["state"], row["county"], row["operator"], row["peeringDbFacId"])
            == ("CoreSite SV9", "CA", "Santa Clara County", "CORESITE", 15079),
            "Changed CoreSite facility link")
    directory = " ".join(html.unescape(re.sub("<[^>]+>", " ", fetch(CORESITE).decode())).split())
    require(directory.count("CoreSite SV9 - Silicon Valley 2915 Stender Way, Santa Clara, CA 95054") == 1,
            "The operator no longer lists a unique SV9 on Stender Way")
    filing = fetch(SV9).decode()
    require("2905 Stender Way, CoreSite SV9 Data Center" in filing, "Different CEQA project")
    day = one(r'itemprop="datePublished" content="(\d{4}-\d\d-\d\d)"', filing)
    token = one(r'href="/2020070532/2/Attachment/([A-Za-z0-9_-]+)">\s*CoreSite SV9 Data Center_IS-MND\s*(?:&nbsp;)?\s*<', filing)
    with requests.get(SV9 + "/Attachment/" + token, timeout=(8, 15), allow_redirects=False,
                      stream=True, headers={"User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)"}) as r:
        if r.status_code >= 400:
            raise Unavailable(f"HTTP {r.status_code} while opening the CEQA filing")
        url = r.headers.get("Location", "")
        require(r.status_code in (301, 302) and re.fullmatch(
            r"https://files\.ceqanet\.lci\.ca\.gov/263590-2/attachment/" + token + r"[A-Za-z0-9_-]+", url),
            "CEQA attachment changed")
    cover, cooling, page = pdf_pages(url, 1, 20, 54)
    require("2905 Stender Way CoreSite SV9 Data Center" in cover and "City of Santa Clara" in cover,
            "Attachment no longer identifies CoreSite SV9")
    demand = one(r"the project would require approximately " + DECIMAL
                 + r" million gallons of water per year\.", page)
    # The equipment figure is a component, never the project total. If the
    # rounded total is smaller than cooling alone, require a manual check.
    gallons = one(r"adiabatic fluid coolers require minimal make-up water and would collectively use "
                  r"approximately [0-9.]+ acre-feet annually, or ([0-9]{1,3}(?:,[0-9]{3})+) gallons\.", cooling)
    require(0 < int(gallons.replace(",", "")) <= (float(demand) + 0.05) * 1_000_000,
            "SV9 project projection is lower than cooling alone")
    return claim(float(demand), WATER,
                 f"The city's environmental study forecasts about {demand} million gallons per year "
                 "for CoreSite SV9. This is the project total, including cooling.",
                 "CoreSite lists SV9 at 2915 Stender Way. The Santa Clara filing names the same SV9 site "
                 f"at its planning address, 2905 Stender Way. {CORESITE}",
                 "CoreSite SV9 initial study, environmental checklist, page 54",
                 "City of Santa Clara", url + "#page=54", day, "municipal_or_court_record")


def laurelwood(row):
    identity = peering(row, "EdgeCore Silicon Valley", 13478, "EdgeCore Silicon Valley", "2201 Laurelwood Rd")
    cover, location, page = pdf_pages(LAURELWOOD, 1, 6, 75)
    require("Docket Number: 19-SPPE-01 Project Title: Laurelwood Data Center" in cover
            and "TN #: 231721" in cover and "2201 Laurelwood Road in the City of Santa Clara" in location,
            "Laurelwood docket or address mismatch")
    day = datetime.strptime(one(r"Docketed Date: (\d{1,2}/\d{1,2}/\d{4})", cover), "%m/%d/%Y").date().isoformat()
    demand, acre_feet = one(r"The expected total project water demand would be approximately "
                            + DECIMAL + r" million gallons per year \(equivalent to approximately "
                            + r"([0-9]+) acre-feet/year \(AFY\)\), excluding negligible landscaping "
                            + r"and other maintenance uses\.", page)
    # The committee also expresses the same quantity in whole acre-feet.
    require(abs(float(demand) / 0.325851429 - int(acre_feet)) <= 0.5,
            "Annual water demand disagrees with the second unit")
    return claim(float(demand), WATER,
                 f"The California Energy Commission committee projected about {demand} million gallons "
                 "annually for the Laurelwood project, excluding minor landscaping and maintenance uses.",
                 identity + " The commission identifies the same address in docket 19-SPPE-01.",
                 "Laurelwood Data Center committee proposed decision, page 75",
                 "California Energy Commission", LAURELWOOD + "#page=75", day, "regulatory_filing")


PROJECTS = {
    "im3-tx-meta-el-paso-data-center": (EL_PASO, el_paso),
    "im3-ca-coresite-sv9": (SV9, coresite),
    "im3-ca-edgecore-silicon-valley": (LAURELWOOD, laurelwood),
}


def collect():
    sites = {s["id"]: s for s in json.loads((DATA / "us-census-index.json").read_text())}
    details = json.loads((DATA / "registry-details.json").read_text())
    result = {"claims": [], "review": [], "failures": []}
    today = datetime.now(timezone.utc).date()
    for site_id, (url, parser) in PROJECTS.items():
        try:
            site = sites.get(site_id)
            require(site and site["catalogTier"] == "registry", "Missing registry site")
            metadata = details.get(site_id, {}).get("registryMetadata", {})
            item = parser({**site, "peeringDbFacId": metadata.get("peeringDbFacId")})
            require(date.fromisoformat(item["asOf"]) <= today, "Future report date")
            result["claims"].append(dict(id=site_id, reviewed=today.isoformat(), **item))
        except ReviewNeeded as exc:
            result["review"].append({"id": site_id, "reason": str(exc), "url": url})
        except Exception as exc:
            result["failures"].append(f"{site_id}: {type(exc).__name__} {str(exc)[:180]}")
    return result
