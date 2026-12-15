"""Dated proposals from state filings and operators. No delivery inferences."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256

from bs4 import BeautifulSoup
import pymupdf
import requests


# Match the normalized paragraphs that establish the date, location and terms.
# This avoids depending on menu order or guessing what a revised number means.
# PDF fingerprints cover the entire cited page and any decision page.
SOURCES = {
    "ct": ("https://www.ctpublic.org/news/2026-12-04/data-center-moratorium-cromwell-ct",
           "Connecticut Public", "2026-12-04", "December 4, 2026", (
               "070420d32161e6513c95e0a22c32eb923b6c1d1eb28a481db04909590680eecc",
               "ece563f977691edf5b3e49bd2bd458ff822922d28c6a405cc31b14d9e347cba1",
               "f805922ef758c3cba3380f5544579e25faac5e637580e041f9f8995dcb9dd3b3",
               "998696458dfb781d03d5679ac673b28e7eab98f3610ce9f3d37ca055b78ef57b")),
    "cromwell": ("https://globalcommon.com/wp-content/uploads/2026/11/Overview-Cromwell-Data-Center.pdf",
                 "Global Common", "2026-11-03", "November 3, 2026", (
                     "0284d3a532a9b9b4bffc8bb08d3775756fa91155ab5244150cc8e7873ce86f42",)),
    "nh": ("https://www.nhpr.org/nh-news/2026-12-02/as-bow-considers-data-center-moratorium-what-we-know-and-dont-about-the-project-that-prompted-it",
           "New Hampshire Public Radio", "2026-12-02", "December 2, 2026", (
               "1022246e271dcc3639ae699b268649ffcfebd0dc46ec344e25bc55471fd381b9",
               "4b3b193cacf01c03f0ec24cc8a5ec0fa4c9fbc3c62246ae891481d032220a9da",
               "0226657564bff355dc6e0768b96cddda89550842f4a8c008040c4dc254099923")),
    "vt": ("https://vtdigger.org/2026/02/24/vermont-plugs-into-the-data-center-conversation/",
           "VTDigger", "2026-02-24", "February 24, 2026", (
               "1edd3e84e199065e6b621c57c89ebf83e290ca1feb38a9a957a04b65c61d59b9",)),
    "ky": ("https://investors.terawulf.com/news-events/press-releases/detail/145/kentucky-psc-approves-482-mw-power-agreement-for-terawulfs-justified-data-campus",
           "TeraWulf", "2026-08-24", "Aug. 24, 2026", (
               "54cbedd58c81fb6efb9231451ea6a8b3ff5d9cc29033dabdbfc98d648231ba3d",)),
    "fl": ("https://www.coreweave.com/news/coreweave-joins-fontainebleau-digital-and-warfield-18-on-planned-development-in-indiantown-florida",
           "CoreWeave", "2026-12-10", "Dec. 10, 2026", (
               "c3d6a7fd0cd76042986b792f6f19b4f5a6ed2f704de5d342b58b7d210fc3b9e4",
               "bbac1d18be34500d33b44d11e6493be9ae43918abdbab4cff40f0fdab4f10501")),
    "wv": ("https://governor.wv.gov/article/governor-morrisey-announces-more-81-billion-new-investment-west-virginia-business-summit",
           "Office of the Governor of West Virginia", "2026-09-03", "September 3, 2026", (
               "96ebda9de5edab2991abc08e44ddefb788c7b39c67bf6fdb1f6cd7c6bb53d5db",
               "b0c3318c5d5c8795c5916a7c8d5f809e03172874b27abfb6ab6a9a05fb928e16")),
    "monarch": ("https://www.nscale.com/press-releases/nscale-acquires-american-intelligence-power-corporation",
                "Nscale", "2026-03-16", "March 16, 2026", (
                    "e701c45db9eb9caf27ec17a19f33be89fb6a1880301f672d4d8f16bd8f380991",
                    "d6b1813bc663588924fc6506f561d27cc403cb70a32ca5cdd8a03e44797a1754")),
    "md": ("https://quantumloophole.com/2022/11/29/quantum-loophole-closes-maryland-land-sale-with-aligned-data-centers/",
           "Quantum Loophole", "2022-11-29", "November, 29, 2022", (
               "a1146442b301fc8559b72541cc6e5dca42745d9fbebd5d4620f020860fb8b8a0",
               "1c134294b8f703a8a2b2b4ef33d8a654e99da23e5bd85dfcad0604de8995899f")),
    "morgantown": ("https://investors.terawulf.com/news-events/press-releases/detail/129/terawulf-expands-digital-and-power-infrastructure-portfolio-with-strategic-acquisitions-in-kentucky-and-maryland",
                   "TeraWulf", "2026-02-02", "Feb. 02, 2026", (
                       "363523d23710b3685d66d7321598766739d2cb7ca05542059620be02eda5c3d7",
                       "f1cab4a45b8cc2d8c578733bd44b179a9550976785bf03cb0ec777ebe744cfd2")),
    "nj": ("https://www.calibrantenergy.com/resources/calibrant-energy-brings-grid-scale-flexibility-to-new-jersey-data-center-with-battery-storage-project",
           "Calibrant Energy", "2026-02-19", "Feb 19, 2026", (
               "e76be154cffa7e4931e3db896566eacf67f4f6ee5548592ddd645d4b45ed6e8f",)),
    "de": ("https://documents.dnrec.delaware.gov/Admin/Public-Notices/CCE20260043/Status-Decision.pdf",
           "Delaware Department of Natural Resources and Environmental Control", "2026-02-03", "February 3, 2026", (
               "66432e4afdc9bd5988841b8ee1e4d0b76ef0c835329691048f2aca695ec73ae2",
               "7fa60e608bc666df2876d5ddb604ba544c3cd210bce5e732fdcd6e99b898cc21")),
}


def download(url):
    if url not in {item[0] for item in SOURCES.values()}:
        raise ValueError("Unexpected announcement")
    with requests.get(url, timeout=(5, 12), stream=True, allow_redirects=False,
                      headers={"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io)"}) as response:
        if response.status_code != 200:
            raise ValueError("Announcement unavailable")
        raw = bytearray()
        for chunk in response.iter_content(65536):
            raw.extend(chunk)
            if len(raw) > (10_000_000 if url == SOURCES["cromwell"][0] else 4_000_000):
                raise ValueError("Oversize announcement")
    return bytes(raw)


def verify(key, raw):
    _, _, _, date_label, fingerprints = SOURCES[key]
    if key in ("de", "cromwell"):
        if not raw.startswith(b"%PDF-"):
            raise ValueError("Expected a status decision")
        with pymupdf.open(stream=raw, filetype="pdf") as doc:
            blocks = [doc[i].get_text() for i in ((0, 2) if key == "de" else (1,))]
            text = blocks[0]
    else:
        doc = BeautifulSoup(raw.decode("utf-8"), "html.parser")
        blocks = [p.get_text(" ", strip=True) for p in doc.select("p")]
        text = doc.get_text(" ", strip=True)
    hashes = [sha256(" ".join(b.split()).encode()).hexdigest() for b in blocks]
    if date_label not in " ".join(text.split()) or any(hashes.count(h) != 1 for h in fingerprints):
        raise ValueError("Missing or revised announcement")
    return key


def proposals(confirmed):
    rows = []

    def add(key, slug, place, project, locator, topic, value, unit, title, text, limit, **more):
        if key not in confirmed:
            return
        url, source, date, _, _ = SOURCES[key]
        deal = "east-"+slug
        medium = "government" if key in ("de", "wv") else "company"
        if key in ("ct", "nh", "vt"):
            medium = "news"
        status = dict(kind="plan", deal=deal, stage="historical" if key in ("de", "vt") else "projected")
        if key == "nh":
            status = dict(kind="context")
        fragment = {"de": "#page=1", "cromwell": "#page=2"}.get(key, "")
        rows.append(dict(id=deal+"-"+date, project=project, place=place, date=date,
                         medium=medium, source=source, url=url+fragment, locator=locator,
                         **status, topic=topic, value=value, unit=unit,
                         title=title, text=text, limit=limit, **more))

    add("nh", "nh-bow-study", "33013", "Granite Shore Power · Bow",
        "Bow hearing coverage · FERC filings and owner response", "electricity", 350, "MW",
        "350 MW studied at the former coal plant",
        "NHPR reported that Eversource agreed to study a 350 MW project at the Bow site.",
        "The owner said it had no firm plan. The study does not establish a data center or its electricity use.")
    add("ct", "ct-cromwell-power", "09130", "Global Common · Cromwell",
        "Cromwell moratorium · Geer Street proposal", "electricity", 40, "MW",
        "About 40 MW of computing power initially",
        "Connecticut Public reported the first phase estimate as Cromwell passed a six-month moratorium.",
        "The developer gave conflicting figures for the final capacity. This estimate covers computing equipment only.")
    if "ct" in confirmed:
        add("cromwell", "ct-cromwell-revenue", "09130", "Global Common · Cromwell",
            "Cromwell overview · PDF p. 2 · municipal revenue", "tax", 10_000_000, "USD/year",
            "More than $10 million a year proposed for Cromwell",
            "Global Common estimated this annual municipal payment at full development under a proposed host agreement.",
            "Payment terms remained open to negotiation. Cromwell subsequently passed a six-month moratorium.",
            references=[SOURCES["ct"][0]])
    for metric, topic, value, unit, title in (
            ("power", "electricity", 50, "MW", "A 50 MW option that fell through"),
            ("jobs", "jobs", 20, "permanent jobs", "20 permanent jobs once projected"),
            ("trades", "jobs", 1000, "construction jobs", "About 1,000 temporary jobs once projected")):
        add("vt", "vt-st-albans-"+metric, "50011", "St. Albans · withdrawn 50 MW option",
            "VTDigger · former town manager Sean Adkins", topic, value, unit, title,
            "VTDigger reported two alternatives in St. Albans. The larger option fell through over grid connection costs.",
            "Historical estimate for the larger option only. The developer withdrew before construction.",
            references=["https://www.vermontpublic.org/local-news/2026-02-26/concern-over-big-data-centers-is-growing-is-vermont-likely-to-get-one"])
    add("ky", "ky-justified-service", "21091", "TeraWulf · Justified Data Campus",
        "Electric service agreement · opening paragraph", "electricity", 482, "MW",
        "Up to 482 MW of electric service",
        "TeraWulf announced state approval for electric service at its Hancock County campus.",
        "The service limit does not measure consumption or the power available to servers.")
    campus = "CoreWeave · Indiantown"
    add("fl", "fl-indiantown-compute", "12085", campus, "Indiantown announcement · opening paragraph",
        "electricity", 192.5, "MW", "192.5 MW of proposed computing capacity",
        "CoreWeave proposed an AI campus at the former Florida Steel mill.",
        "This is a design figure. Total grid demand and the opening date remain unknown.")
    add("fl", "fl-indiantown-trades", "12085", campus, "Indiantown announcement · building trades",
        "jobs", 1200, "peak construction workers", "About 1,200 workers at peak construction",
        "CoreWeave expects most building trades workers to come from Florida.",
        "This forecast covers temporary construction work. It excludes long-term staffing.")
    add("md", "md-aligned-buildings", "24021", "Aligned · Quantum Maryland",
        "Frederick County land sale · second paragraph", "buildings", 4, "buildings",
        "Four multistory data centers in the 2022 plan",
        "Quantum Loophole described Aligned’s proposed development after closing the land sale.",
        "The 2022 plan covers Aligned’s parcel only. Current construction status is unknown.")
    add("morgantown", "md-morgantown-load", "24017", "TeraWulf · Morgantown Generating Station",
        "Maryland · Morgantown power generation", "electricity", 1000, "MW",
        "Potential for 1 GW of load",
        "TeraWulf outlined a path to support 1 GW of load by adding generation at the Charles County site.",
        "This long-term scenario depends on expansion. It cannot establish operating load or grid imports.")
    add("nj", "nj-iron-mountain-storage", "NJ", "Iron Mountain · New Jersey",
        "Battery storage announcement · opening paragraph", "electricity", 23, "MWh of storage",
        "23 MWh of planned battery storage",
        "Calibrant Energy announced plans to build and operate a battery system at Iron Mountain’s data center.",
        "Storage capacity cannot establish energy consumption or savings. The announcement covers one site.")
    add("de", "de-washington-buildings", "10003", "Starwood · Project Washington",
        "Coastal Zone status decision · PDF pp. 1 and 3", "buildings", 11, "buildings",
        "Delaware rejected an 11-building proposal in February",
        "Starwood proposed 11 two-story data centers. Delaware found the proposed use prohibited in the Coastal Zone.",
        "Historical proposal only. The February 2026 decision does not resolve subsequent appeals or redesigns.",
        references=[SOURCES["de"][0]+"#page=3",
                    "https://documents.dnrec.delaware.gov/Admin/CZICB/Appeals/CZ-2026-01/Statement-of-Appeal.pdf#page=2"])
    place = "54053"
    project = "Nscale · Monarch Compute Campus"
    add("monarch", "wv-monarch-grid", place, project, "Monarch Compute Campus · initial power capacity",
        "electricity", 2000, "MW", "2 GW of initial power capacity",
        "Nscale expects initial power capacity by the first half of 2028.",
        "This is a microgrid capacity forecast. Actual generation and demand remain unknown.", due="H1 2028")
    if "monarch" in confirmed:
        # The operator independently identifies the county, omitted from the governor's release.
        for metric, topic, value, unit, title in (
                ("investment", "investment", 69_200_000_000, "USD", "$69.2 billion in planned investment"),
                ("trades", "jobs", 4375, "construction jobs", "About 4,375 construction jobs"),
                ("jobs", "jobs", 645, "permanent jobs", "About 645 permanent jobs")):
            add("wv", "wv-monarch-"+metric, place, project, "Business Summit · Nscale Phase One",
                topic, value, unit, title, "West Virginia projected "+title.replace("About", "about")+" for Nscale’s first phase.",
                "The state announced a forecast. Construction and permanent jobs cover different periods.",
                references=[SOURCES["monarch"][0]])
    for metric, topic, value, unit, title in (
            ("investment", "investment", 12_000_000_000, "USD", "$12 billion in planned investment"),
            ("power", "electricity", 2160, "MW", "About 2.16 GW of anticipated power demand"),
            ("jobs", "jobs", 1500, "jobs", "About 1,500 jobs supported")):
        add("wv", "wv-starwood-"+metric, place, "Starwood · Mason County",
            "Business Summit · Starwood Digital Ventures", topic, value, unit, title,
            "West Virginia announced a forecast of "+title.replace("About", "about")+" for the Mason County project.",
            "The state gives no split between temporary and permanent roles." if topic == "jobs"
            else "The state announced this estimate at certification. Delivery remains unverified.")
    return rows


def collect(load=download):
    def check(key):
        try:
            return verify(key, load(SOURCES[key][0]))
        except (requests.RequestException, ValueError, RuntimeError, IndexError, TypeError) as exc:
            print("Skipped eastern announcement", key, type(exc).__name__)
            return None
    with ThreadPoolExecutor(max_workers=4) as pool:
        return proposals(set(pool.map(check, SOURCES)))
