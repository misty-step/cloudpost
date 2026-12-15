"""Discover publishers' original Bluesky posts with first-party story cards."""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import re
from urllib.parse import urlsplit

import requests

# Organizational domain handles pinned to repository identities. Never accept a
# handle alone, a reshared story, a reply or an arbitrary URL supplied by a post.
PUBLISHERS = {
    "iowacapitaldispatch.com": ("did:plc:6mu2m7poryyvepixjxhq7ngt", "Iowa Capital Dispatch"),
    "virginiamercury.com": ("did:plc:htbseopuihjycilu5xgf5tyj", "Virginia Mercury"),
    "michiganadvance.com": ("did:plc:guijuukzq2zgrsqdoat3ftcv", "Michigan Advance"),
    "insideclimatenews.org": ("did:plc:zme3usssbyhtqtg2rsilkeh4", "Inside Climate News"),
    "mississippifreepress.org": ("did:plc:wb4judvgfjbiqu646hkggjxc", "Mississippi Free Press"),
}
STATES = {"Iowa": "IA", "Illinois": "IL", "Michigan": "MI", "Virginia": "VA", "Mississippi": "MS",
          "Pennsylvania": "PA", "Alabama": "AL", "Maryland": "MD", "New York": "NY"}
SUBJECT = re.compile(r"\bdata[ -]?centers?\b", re.I)
API = "https://public.api.bsky.app/xrpc/app.bsky.feed."


def fetch(method, **params):
    if method not in {"getAuthorFeed", "getPosts"}:
        raise ValueError("Unexpected endpoint")
    with requests.get(API + method, params=params, timeout=(4, 10), stream=True, allow_redirects=False) as res:
        if res.status_code != 200:
            return {}
        raw = bytearray()
        for chunk in res.iter_content(32768):
            if len(raw) + len(chunk) > 3_000_000:
                return {}
            raw.extend(chunk)
    data = json.loads(raw)
    return data if isinstance(data, dict) else {}


def candidate(post, account, now):
    try:
        did, publisher = PUBLISHERS[account]
        if post["author"]["did"] != did or post["author"]["handle"] != account:
            return None
        path = re.fullmatch("at://" + re.escape(did) + r"/app\.bsky\.feed\.post/([a-z2-7]{13})", post["uri"])
        record = post["record"]
        if not path or record["$type"] != "app.bsky.feed.post" or "reply" in record or post.get("labels"):
            return None
        created = datetime.fromisoformat(record["createdAt"])
        indexed = datetime.fromisoformat(post["indexedAt"])
        if not (now - timedelta(days=90) <= created <= now and abs(created-indexed) < timedelta(hours=1)):
            return None
        card = record["embed"]["external"]
        link = urlsplit(card["uri"])
        if link.scheme != "https" or link.netloc not in {account, "www." + account}:
            return None
        text = record["text"]
        title = card["title"].removesuffix(" • " + publisher).removesuffix(" - " + publisher).strip()
        if not SUBJECT.search(text) or not SUBJECT.search(title):
            return None
        if len(title) > 160 or len(title.split()) > 20 or re.search(r"[<>\x00-\x1f\x7f-\x9f]", title):
            return None
        scope = (title + " " + text).replace("West Virginia", "")
        places = [code for name, code in STATES.items() if re.search(r"\b" + name + r"\b", scope)]
        if len(places) != 1:
            return None
        topic = next((key for key, expr in [
            ("tax", "tax|taxes"), ("water", "water"), ("jobs", "jobs|employment"),
            ("electricity", "power|energy|electricity|grid"), ("noise", "noise"),
        ] if re.search(r"\b(" + expr + r")\b", title, re.I)), "community")
        key = path.group(1)
        digest = sha256(text.encode()).hexdigest()
        return dict(
            id="bluesky-" + sha256(post["uri"].encode()).hexdigest()[:24],
            project="State coverage", place=places[0], medium="social", kind="account", topic=topic,
            source=publisher + " via Bluesky", title=title, value=None, unit=None,
            date=created.astimezone(timezone.utc).date().isoformat(),
            url=f"https://bsky.app/profile/{account}/post/{key}",
            locator=f"Post {key} · Linked headline · Text SHA-256 {digest}",
            text=f"{publisher} shared this headline in a post about data centers.",
            limit="The state is mentioned in the coverage. The headline alone cannot establish a local impact or policy outcome.",
        )
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return None


def collect():
    now = datetime.now(timezone.utc)
    pending = {}
    for account in PUBLISHERS:
        try:
            feed = fetch("getAuthorFeed", actor=account, limit=100, filter="posts_with_replies").get("feed")
        except (requests.RequestException, ValueError):
            continue
        if not isinstance(feed, list):
            continue
        for item in feed[:100]:
            if not isinstance(item, dict) or "reason" in item:
                continue
            post = item.get("post")
            row = candidate(post, account, now)
            if row and isinstance(post.get("cid"), str):
                pending[post["uri"]] = (account, post["cid"], row)
    if not pending:
        return []
    uris = list(pending)[:25]
    try:
        posts = fetch("getPosts", uris=uris).get("posts")
    except (requests.RequestException, ValueError):
        return []
    accepted = []
    if isinstance(posts, list):
        for post in posts[:25]:
            if not isinstance(post, dict) or post.get("uri") not in uris:
                continue
            account, cid, row = pending.pop(post["uri"])
            uris.remove(post["uri"])
            if post.get("cid") == cid and candidate(post, account, now) == row:
                accepted.append(row)
    print(len(accepted), "verified organizational social posts", flush=True)
    return accepted
