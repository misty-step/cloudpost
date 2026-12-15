"""Applications and historical decisions with document-level checks."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256

from bs4 import BeautifulSoup
import requests

NH = "https://www.nhpr.org/nh-news/2026-10-20/ai-micro-data-center-proposal-concord-newhampshire"
ME = "https://www.lewistonmaine.gov/Archive/ViewFile/Item/6659"
VOTE = "https://www.mainepublic.org/business-and-economy/2025-12-17/lewiston-city-council-shoots-down-data-center-proposal"
RI = "https://ripuc.ri.gov/sites/g/files/xkgbur841/files/2026-11/RI%20Energy%2025-45-GE%20Ord25873%20Final%2011-20-26%20v2%20w-seal.pdf"
DIGESTS = {ME:"daf85987153c0fccf9dbb672f94b8d4950195b25182b4c1b40771dc0b1daeb97",
           RI:"192f8554d529091d599d7c1cdbc6d93fa99c7dd964e5a9f831f2bea04a296f0f"}
ARTICLES = {
    NH: ("October 20, 2026", "52 Locke Road", "Concord Planning Board",
         "Levitate classifies these as “micro” data centers based on their energy consumption: 15 megawatts."),
    VOTE: ("December 17, 2025", "Lewiston city councilors unanimously rejected",
           "Bates Mill No. 3", "MillCompute LLC", "20-year tax increment finance"),
}


def check(url, raw):
    if url in DIGESTS:
        return sha256(raw).hexdigest()==DIGESTS[url]
    if url not in ARTICLES:
        return False
    text=" ".join(BeautifulSoup(raw.decode("utf-8"),"html.parser").get_text(" ",strip=True).split())
    return all(term in text for term in ARTICLES[url])


def load(url):
    if url not in DIGESTS and url not in ARTICLES:
        raise ValueError("Unknown source")
    with requests.get(url, timeout=(5,15), allow_redirects=False, stream=True) as res:
        if res.status_code!=200:
            raise ValueError("Source unavailable")
        buf=bytearray()
        for part in res.iter_content(65536):
            buf.extend(part)
            if len(buf)>(24_000_000 if url==ME else 3_000_000):
                raise ValueError("Source above size limit")
        return bytes(buf)


def collect(fetch=load):
    def verified(url):
        try:
            return url if check(url,fetch(url)) else None
        except (ValueError,requests.RequestException):
            return None
    with ThreadPoolExecutor(max_workers=4) as pool:
        sources=set(pool.map(verified, [ME,VOTE,NH,RI]))
    if RI in sources:
        yield dict(id="ri-puc-25873-request",place="RI",project="Rhode Island Energy · Interconnection request",
                   deal="ri-puc-25873",date="2026-11",medium="government",source="Rhode Island Public Utilities Commission",
                   url=RI+"#page=139",references=[RI+"#page=138"],locator="Order 25873 · pp. 138–139 · footnote 359",
                   kind="plan",stage="projected",topic="electricity",value=300,unit="MW",
                   title="A request for 300 MW of electric service",
                   text="The commission recorded one data center application under study. The customer anticipated 300 MW of demand.",
                   limit="The customer and town are unnamed. The application cannot establish actual use, approval or construction.")
    if NH in sources:
        yield dict(id="nh-levitate-request",place="33013",project="Levitate · Concord",deal="nh-levitate",
                   date="2026-10-20",medium="news",source="Concord Monitor via New Hampshire Public Radio",
                   url=NH,locator="Rebeca Pereira · 52 Locke Road · description of power and cooling",
                   kind="plan",stage="projected",topic="electricity",value=15,unit="MW",
                   title="A 15 MW proposal in Concord",
                   text="Levitate described a 15 MW design for a data center at 52 Locke Road. The planning board was considering the project.",
                   limit="This is a design figure reported in October. Operating demand and current permitting status are unknown.")
    if VOTE in sources:
        common=dict(place="23001",project="MillCompute · Bates Mill No. 3")
        yield dict(common,id="me-lewiston-hearing",date="2025-12-17",medium="news",source="Maine Public",
                   url=VOTE,locator="Council vote · public comment on the incentive request",kind="account",
                   topic="tax",value=None,unit=None,title="Residents contested a proposed tax agreement",
                   text="Maine Public reported objections to a 20-year tax financing arrangement at the hearing. City councilors rejected the proposal unanimously.",
                   limit="Meeting testimony describes the speakers’ views. It cannot establish the citywide balance of opinion or a tax loss.")
        if ME in sources:
            yield dict(common,id="me-lewiston-proposal",date="2025-12-16",medium="government",source="City of Lewiston",
                       url=ME+"#page=153",references=[VOTE],locator="December council packet · PDF p. 153 · development terms",
                       kind="plan",stage="historical",topic="electricity",value=24,unit="MW",deal="me-lewiston",
                       title="A 24 MW first phase the council rejected",
                       text="The draft agreement called for a 24 MW first phase at Bates Mill. The city council rejected that version in December 2025.",
                       limit="This historical figure describes the proposed first phase only. The vote is covered in the related reporting.")
