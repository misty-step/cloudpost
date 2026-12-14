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
