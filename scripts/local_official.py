"""Resolve a place against the .gov registry, then discover new public documents."""
import csv
import io
import ipaddress
import re
import socket
import unicodedata
from urllib.parse import unquote, urljoin, urlsplit
import requests

DIRECTORY = "https://raw.githubusercontent.com/cisagov/dotgov-data/main/current-full.csv"
PATH = re.compile(r"data[\W_]*cent(?:er|re)|water.{0,20}(?:rate|tariff|fee|pric)|(?:rate|pric).{0,14}water|noise.{0,20}ordinance", re.I)
HEADERS = {"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io/)"}


def domain(url):
    try:
        p = urlsplit(url)
        if (p.scheme != "https" or not re.fullmatch(r"[A-Za-z0-9.-]+\.gov", p.netloc)
                or len(url) > 1200 or re.search(r"[\\\s]", url)):
            return None
        return ".".join(p.hostname.split(".")[-2:])
    except ValueError:
        return None


def download(url, roots, limit=3500000):
    for _ in range(4):
        if domain(url) not in roots:
            break
        host = urlsplit(url).hostname
        if any(not ipaddress.ip_address(x[4][0]).is_global for x in socket.getaddrinfo(host, 443)):
            break
        with requests.get(url, timeout=(3, 7), headers=HEADERS, stream=True, allow_redirects=False) as r:
            if r.is_redirect:
                url = urljoin(url, r.headers["Location"])
                continue
            if r.status_code != 200:
                break
            data = bytearray()
            for part in r.iter_content(65536):
                data.extend(part)
                if len(data) > limit:
                    raise ValueError("Oversized civic page")
            return url, bytes(data)
    raise ValueError("Official document unavailable")


def norm(value):
    plain = unicodedata.normalize("NFKD", value.lower()).encode("ascii", "ignore").decode()
    return re.sub("[^a-z0-9]", "", plain.replace("saint", "st"))


def directory(groups):
    res = requests.get(DIRECTORY, timeout=25, allow_redirects=False)
    res.raise_for_status()
    rows = {}
    for r in csv.DictReader(io.StringIO(res.content.decode("utf-8-sig"))):
        if r["Domain type"] in {"County", "City", "State"} or r["Domain name"] == "dc.gov":
            rows.setdefault(r["State"], []).append(r)
    if len(rows) < 51:
        raise ValueError("Incomplete .gov directory")
    result = {}
    for k, g in groups.items():
        county = norm(g["name"])
        stem = re.sub("county$|city$|parish$|borough$|municipality$", "", county)
        candidates = set()
        for row in rows.get(g["state"], []):
            org = norm(row["Organization name"])
            name = row["Domain name"].lower()
            if (org in {county, "countyof"+stem, "cityandcountyof"+stem, "cityof"+stem, "parishof"+stem,
                         "districtofcolumbia" if g["state"] == "DC" else "!", county+"government", "the"+county,
                         county+"boardofcommissioners", "boardof"+county+"commissioners"}
                    and (row["Domain type"] != "City" or county.endswith("city") or len(g["fips"]) != 5 or
                         org == "cityandcountyof"+stem or g["state"] == "DC")
                    and domain("https://"+name) == name):
                candidates.add(name)
        result[k] = sorted(candidates, key=lambda x:(len(x), x))[:3]
    return result


def search_civic(assignment):
    key, roots = assignment
    links, read = [], 0
    for root in roots:
        for prefix in ("www.", ""):
            try:
                url, data = download(f"https://{prefix}{root}/sitemap.xml", roots)
                text = data.decode("utf-8", errors="replace")
                urls = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", text, re.I)
                if not urls:
                    continue
                read += 1
                for link in urls:
                    if domain(link) in roots and PATH.search(unquote(urlsplit(link).path)) and link not in links:
                        links.append(link)
                break
            except (ValueError, requests.RequestException, OSError):
                continue
        if links:
            break
    return {"place":key, "roots":roots, "read":read, "civic":links[:30]}


def operating_jobs(place, url, body):
    """Require subject, project, date, action and operating scope together.

    This deliberately rejects loose figures like 'supports 200 jobs', job-years,
    conditional offers, negative statements, indirect jobs and construction.
    """
    from datetime import date
    if len(body) > 620:
        return []
    pattern = (
        r"(?:In (?P<year>20\d\d), |On (?P<day>20\d\d-\d\d-\d\d), )"
        r"(?P<actor>[A-Z][A-Za-z0-9&.'-]*(?: [A-Z][A-Za-z0-9&.'-]*){0,4}) "
        r"(?P<action>committed to creating|pledged to create|plans to create|will create|"
        r"reported creating|reported having created|reported employing) "
        r"(?P<n>[1-9]\d{0,2}(?:,\d{3})?|[1-9]\d{3,4}) "
        r"(?:new )?permanent (?:full-time )?(?:jobs|positions|employees) "
        r"at (?:its |the )?(?P<project>[A-Z][A-Za-z0-9'-]*(?: [A-Z][A-Za-z0-9'-]*){0,5}) "
        r"(?:data center|Data Center)(?: campus)?\.?"
    )
    match = re.fullmatch(pattern, body)
    if not match:
        return []
    when = match["day"] or match["year"]
    try:
        stamp = date.fromisoformat(when if match["day"] else when+"-01-01")
    except ValueError:
        return []
    n = int(match["n"].replace(",", ""))
    project, actor = match["project"], match["actor"]
    if (stamp > date.today() or n > 50_000 or len(project)+len(actor) > 74 or
            re.search(r"\b(?:No|Not|If|Some|County|It|The|This|Staff|City|State|Officials)\b", actor)):
        return []
    kind = "reported" if match["action"].startswith("reported") else "projection"
    return [dict(place=place, url=url, source=domain(url)+" · Local government", date=when,
                 title=actor+" · "+project+" · permanent jobs", topic="jobs", kind=kind,
                 unit="permanent jobs", value=n, text=body)]


def parse_page(place, url, document):
    """Only match statements with explicit tense, units and periods. Never infer a vote or a reading."""
    from bs4 import BeautifulSoup
    from datetime import date
    soup = BeautifulSoup(document, "html.parser")
    for tag in soup.select("script,style,nav,footer,header,form input,aside"):
        tag.decompose()
    title = " ".join(t.get_text(" ", strip=True) for t in soup.select("title,h1"))
    if not re.search(r"\bdata[ -]?centers?\b", title, re.I):
        return []
    paragraphs = [" ".join(t.get_text(" ", strip=True).split()) for t in soup.select("p,li,td")]
    label = domain(url)
    common = dict(place=place, url=url, source=label+" · Local government")
    rows = []
    for body in paragraphs:
        rows.extend(operating_jobs(place, url, body))
        for hit in re.finditer(r"In fiscal year (20\d\d), data centers generated \$([\d,.]+) (million|billion) in "
                               r"(real and personal property|property) tax revenue, representing (\d{1,2})% "
                               r"of the county['’]s (?:overall |total )?budget", body, re.I):
            year, amount, scale, tax, share = hit.groups()
            if not re.fullmatch(r"[1-9]\d{0,3}(?:\.\d{1,3})?", amount) or int(year) > date.today().year:
                continue
            n = float(amount) * (1000 if scale.lower() == "billion" else 1)
            if not 1 <= n <= 10000 or not 0 < int(share) < 100:
                continue
            rows.append(dict(common, date=year, title="Data center property taxes · FY "+year, topic="tax",
                             kind="observed", value=n, unit="million USD",
                             text=f"The county puts {tax.lower()} taxes from data centers at {share}% of its budget. This gross figure includes equipment taxes where applicable."))
        # Index only the subject of official guidance, never a measurement or an event date.
        if len(body) <= 2000 and re.search(r"\bdata[ -]?centers?\b",body,re.I) and re.search(
                r"\b(?:noise|sound levels?|decibels?|sound mitigation)\b",body,re.I):
            rows.append(dict(common, date=date.today().isoformat(), topic="noise", kind="reference",
                             title="Noise in local guidance",
                             text="This government page discusses sound in connection with data centers. It does not establish exposure at a particular home."))
    return list({(r["title"],r["date"],r.get("value")):r for r in rows}.values())


def verify_pages(job):
    k, roots, leads = job
    urls = set(leads.get("urls", []) + leads.get("civic", []))
    # Search uploads and meeting minutes can have opaque paths. Only the
    # matching official host and the actual page can establish a claim.
    urls = sorted((url for url in urls if domain(url) in roots),
                  key=lambda u:(not bool(PATH.search(unquote(urlsplit(u).path))),u))
    records = []
    checked = 0
    for u in urls[:9]:
        try:
            url, page = download(u, roots)
            if not page.lstrip().startswith(b"<"):
                continue
            checked += 1
            records.extend(parse_page(k, url, page))
        except (ValueError, OSError, requests.RequestException):
            continue
    return k, records, checked
