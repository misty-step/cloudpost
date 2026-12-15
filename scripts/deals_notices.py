"""Index Federal Register publications with a data center infrastructure title.

Search can match incidental mentions deep in unrelated documents. Confirm each
candidate against the Register's document endpoint and keep national scope.
"""
from datetime import date, timedelta
import json
import re

import requests

API = "https://www.federalregister.gov/api/v1/documents"
FIELDS = ("title", "document_number", "publication_date", "html_url", "type")
KINDS = {"Notice", "Rule", "Proposed Rule", "Presidential Document"}
MAX_DETAILS = 12
WINDOW = timedelta(days=730)
MAX_BYTES = 1_500_000


def fetch(number=None, *, params=None):
    if number is not None and not re.fullmatch(r"[0-9]{4}-[0-9]{5}", number):
        raise ValueError("Invalid Register document number")
    endpoint = API + ("/" + number if number else "") + ".json"
    with requests.get(endpoint, params=params, timeout=(4, 10), allow_redirects=False,
                      stream=True, headers={"User-Agent": "Cloudpost/1.0 (+https://cloudpost.mistystep.io/)"}) as res:
        if res.status_code != 200:
            raise ValueError("Federal Register unavailable")
        raw = bytearray()
        for block in res.iter_content(32768):
            if len(raw) + len(block) > MAX_BYTES:
                raise ValueError("Federal Register response too large")
            raw.extend(block)
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise ValueError("Invalid Federal Register response")
    return payload


def candidate(row, today):
    if not isinstance(row, dict) or any(not isinstance(row.get(key), str) for key in FIELDS):
        return False
    title = row["title"]
    if not re.search(r"\bdata[ -]?centers?\b", title, re.I):
        return False
    if not re.search(r"\b(infrastructure|construction|development|expansion|growth|permitting|power|"
                     r"energy|grid|water|cooling|electricity|siting|campus|buildout|hyperscale)\b", title, re.I):
        return False
    if len(title) > 220 or re.search(r"[<>\x00-\x1f\x7f-\x9f]", title) or row["type"] not in KINDS:
        return False
    number = row["document_number"]
    day = row["publication_date"]
    try:
        published = date.fromisoformat(day)
    except ValueError:
        return False
    if day != published.isoformat() or not today - WINDOW <= published <= today:
        return False
    if not re.fullmatch(r"[0-9]{4}-[0-9]{5}", number):
        return False
    prefix = f"https://www.federalregister.gov/documents/{published:%Y/%m/%d}/{number}/"
    return bool(re.fullmatch(re.escape(prefix) + r"[a-z0-9-]+", row["html_url"]))


def record(row, detail):
    if not isinstance(detail, dict) or any(detail.get(key) != row[key] for key in FIELDS):
        return None
    citation = detail.get("citation")
    if not isinstance(citation, str) or not re.fullmatch(r"[0-9]{1,3} FR [0-9]{1,6}", citation):
        return None
    number = row["document_number"]
    title = row["title"]
    subject = "community"
    if re.search(r"\b(power|energy|grid|electricity)\b", title, re.I):
        subject = "electricity"
    elif re.search(r"\bwater\b", title, re.I):
        subject = "water"
    elif re.search(r"\b(permitting|siting|construction)\b", title, re.I):
        subject = "buildings"
    kind = row["type"]
    return dict(
        id="federal-register-" + number, place="US", project="Federal data center policy",
        topic=subject, medium="government", date=row["publication_date"],
        kind="context" if kind == "Notice" else "policy",
        source="Federal Register", url=row["html_url"], locator=f"{citation} · Document {number}",
        title=title, value=None, unit=None,
        text=f"The Federal Register published this document under “{kind}”. The date marks publication.",
        limit="Check the original for scope, deadlines and later revisions. Publication alone cannot establish local approval or delivery.",
    )


def collect(today=None):
    today = today or date.today()
    candidates = {}
    for term in ('"data center"', '"data centers"'):
        try:
            results = fetch(params={
                "conditions[term]": term, "order": "newest", "per_page": 1000,
                "conditions[publication_date][gte]": (today - WINDOW).isoformat(),
                "fields[]": FIELDS,
            }).get("results")
        except (requests.RequestException, ValueError):
            continue
        if isinstance(results, list):
            for item in results[:1000]:
                if candidate(item, today):
                    candidates[item["document_number"]] = item

    newest = sorted(candidates.values(), key=lambda item: item["publication_date"], reverse=True)
    records = []
    for item in newest[:MAX_DETAILS]:
        try:
            confirmed = record(item, fetch(item["document_number"]))
        except (requests.RequestException, ValueError):
            continue
        if confirmed:
            records.append(confirmed)
    print(len(records), "rechecked Federal Register publications", flush=True)
    return records
