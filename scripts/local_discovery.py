"""Find official web leads. Never use snippets as evidence or execute search results."""
import argparse
import concurrent.futures
import datetime as dt
import json
import re
import threading
from email.utils import parsedate_to_datetime
from itertools import repeat
import time
from pathlib import Path
from local_official import directory, domain, search_civic

import requests

ROOT = Path(__file__).resolve().parents[1]
# Search the record that could resolve a question. The independent publisher
# still has to retrieve and verify the document on that jurisdiction's domain.
TOPICS = [
    '"data center" development agreement permanent jobs committed',
    '"data center" annual compliance report permanent jobs created',
    '"data center" property tax revenue generated fiscal year budget',
    '"data center" residents noise mitigation public hearing minutes',
    '"data center" incentive agreement performance audit employment',
    '"data center" community benefits agreement water testimony',
    '"data center" permit approved construction opening',
    '"data center" permanent jobs reported hired operations employment',
    'residential water rates fee schedule 1000 gallons',
]
LISTED_SEARCHES, OTHER_SEARCHES, RETRIES = 32, 8, 100
ENDPOINT = "https://mcp.exa.ai/mcp"
pause = threading.Event()
guard = threading.Lock()
next_search = 0.


def schedule(wait=0):
    global next_search
    with guard:
        if wait:
            next_search = max(next_search, time.monotonic()+wait)
        else:
            time.sleep(max(0, next_search-time.monotonic()))
            next_search = time.monotonic()+1.1


def delay(header):
    try:
        return max(65, int(header))
    except ValueError:
        return max(65, int(parsedate_to_datetime(header).timestamp()-time.time()))


def links(body):
    urls = []
    for line in body.splitlines():
        if not line.startswith(("data:", "{")):
            continue
        payload = json.loads(line.removeprefix("data:"))
        result = payload["result"]
        if result.get("isError"):
            raise ValueError("Search unavailable")
        for block in result["content"]:
            for url in re.findall(r"^URL: (\S+)", block.get("text", ""), re.M):
                if domain(url) and url not in urls:
                    urls.append(url)
    return urls[:6]


def search(task, attempt=0):
    place, query = task
    outcome = {"place": place, "query": query, "urls": [], "status": "unavailable"}
    if pause.is_set():
        return dict(outcome, status="deferred")
    try:
        request = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "web_search_exa", "arguments": {"query": query, "numResults": 6}}}
        schedule()
        res = requests.post(ENDPOINT, headers={"Accept": "application/json, text/event-stream"},
                            json=request, timeout=(5, 22), allow_redirects=False)
        if res.status_code == 429:
            wait = delay(res.headers.get("Retry-After", "65"))
            print("Search service requested backoff", wait, flush=True)
            if not attempt and wait <= 150:
                schedule(wait)
                return search(task, attempt+1)
            pause.set()
            return dict(outcome, status="limited")
        res.raise_for_status()
        if res.status_code == 200 and '"result"' in res.text:
            urls = links(res.text)
            return dict(outcome, urls=urls, status="found" if urls else "no-match")
    except (requests.RequestException, KeyError, ValueError, TypeError):
        pass
    finally:
        time.sleep(.45)
    return outcome


def query(area, topic):
    return f'site:gov "{area["name"]}" {area["state"]} {topic}'


def assignments(groups, day, full):
    """Every returned place gets a civic check. Only nonempty queries use Exa."""
    core = [k for k, g in groups.items() if g["sites"]]
    rest = [k for k, g in groups.items() if not g["sites"]]
    if full:
        for key in core:
            yield key, query(groups[key], '"data center" agreement permanent jobs tax revenue noise permit')
        return
    for keys, budget in ((core, LISTED_SEARCHES), (rest, OTHER_SEARCHES)):
        if not keys:
            continue
        start = day * budget
        # A second window halfway around the unlisted places doubles sitemap
        # coverage without charging another web query. Deduplicate small sets.
        indices = range(len(keys)) if keys is core else (
            offset+i for offset in (0, (len(keys)+1)//2) for i in range(budget))
        seen = set()
        for i in indices:
            lap, index = divmod(start+i, len(keys))
            key = keys[index]
            if key in seen:
                continue
            seen.add(key)
            topic = TOPICS[(lap + sum(map(ord, key))) % len(TOPICS)]
            yield key, query(groups[key], topic) if i < budget else None


def outstanding(groups, coverage, day):
    # Avoid spending every retry on the same failing places. Direct-only
    # checks leave both the last web attempt and its original queue date intact.
    due = sorted((row["search"]["day"], row["search"].get("pendingSince", row["search"]["day"]), k)
                 for k,row in coverage.items()
                 if k in groups and row.get("search") and
                 row["search"].get("web") in {"unavailable","limited","deferred"})
    for i, (_,_,key) in enumerate(due[:RETRIES]):
        yield key, query(groups[key], TOPICS[(day+i)%len(TOPICS)])


def lookup(task, roots, known):
    if not task[1]:
        return {"place": task[0], "urls": []}
    key, terms = task
    # Only a jurisdiction's own domain is eligible for local publication.
    # When the registry identifies one, point the search there directly.
    domains = roots.get(key, [])
    if domains:
        scope = " OR ".join("site:"+host for host in domains)
        terms = terms.replace("site:gov", scope if len(domains)==1 else "("+scope+")", 1)
    return known.get(key) or search((key, terms))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--retry", type=Path)
    args = parser.parse_args()
    groups = json.loads((ROOT / "src/shared/areas.json").read_text())["groups"]
    today = dt.date.today().toordinal()
    tasks = list(outstanding(groups, json.loads(args.retry.read_text())["coverage"], today)
                 if args.retry else assignments(groups, today, args.full))
    if not tasks:
        print("No pending web searches")
        Path("leads.jsonl").write_text("")
        return
    try:
        roots = directory(groups)
    except (requests.RequestException, KeyError, ValueError):
        roots = {k:[] for k in groups}
    known = {}
    if args.full and Path("prior/leads.jsonl").exists():
        known = {r["place"]:r for r in map(json.loads, Path("prior/leads.jsonl").read_text().splitlines())
                 if r.get("status") in {"found","no-match"}}
    # Each county gets an independent registry lookup even when web search is unavailable.
    targets = [(k, roots[k]) for k, _ in tasks]
    with concurrent.futures.ThreadPoolExecutor(max_workers=18) as civic, concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        direct = list(civic.submit(search_civic, target) for target in targets)
        results = []
        with open("leads.jsonl", "w") as f:
            for item, job in zip(pool.map(lookup, tasks, repeat(roots), repeat(known)), direct):
                item.update(job.result())
                results.append(item)
                print(json.dumps(item), file=f, flush=True)
                if len(results) % 50 == 0:
                    print(len(results), "assignments,", sum(len(i["urls"]) for i in results), "links", flush=True)
    print(sum(bool(i["read"]) for i in results), "sitemaps,", sum(len(i["civic"]) for i in results), "direct leads")
    statuses = [i["status"] for i in results if "status" in i]
    print(len(results)-len(statuses), "direct only", {s: statuses.count(s) for s in set(statuses)})


if __name__ == "__main__":
    main()
