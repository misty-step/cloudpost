"""Find official web leads. Never use snippets as evidence or execute search results."""
import argparse
import concurrent.futures
import datetime as dt
import json
import re
import threading
from email.utils import parsedate_to_datetime
import time
from pathlib import Path
from local_official import directory, domain, search_civic

import requests

ROOT = Path(__file__).resolve().parents[1]
TOPICS = ["noise study ordinance decibels residents", "tax revenue property taxes fiscal year",
          "permanent jobs committed hired project operations employment", "permit approved construction opening",
          "residential water rates fee schedule 1000 gallons"]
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


def assignments(groups, day, full):
    core = [k for k, g in groups.items() if g["sites"]]
    rest = [k for k, g in groups.items() if not g["sites"]]
    def rotation(keys, count):
        start = day * count
        return [keys[x % len(keys)] for x in range(start, start + min(count, len(keys)))]
    # Run the direct civic pass everywhere. Rotate which places get first
    # use of the daily search quota and what evidence they look for.
    chosen = core if full else rotation(rest, 16)
    if not full and core:
        offset = day * 173 % len(core)
        chosen += core[offset:] + core[:offset]
    for key in chosen:
        g = groups[key]
        phrase = TOPICS[(day + sum(map(ord, key))) % len(TOPICS)]
        subject = '"data center" tax revenue jobs noise construction permit' if full else (
            phrase if phrase == TOPICS[-1] else "data center " + phrase)
        yield key, f'site:gov "{g["name"]}" {g["state"]} {subject}'


def outstanding(groups, coverage, day):
    due = sorted((row["search"].get("pendingSince", row["search"]["day"]), k) for k,row in coverage.items()
                 if k in groups and row.get("search") and
                 row["search"].get("web") in {"unavailable","limited","deferred"})
    for i, (_,key) in enumerate(due[:190]):
        area = groups[key]
        topic = TOPICS[(day+i)%len(TOPICS)]
        subject = topic if topic == TOPICS[-1] else '"data center" '+topic
        yield key, f'site:gov "{area["name"]}" {area["state"]} {subject}'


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
                 if r["status"] in {"found","no-match"}}
    def lookup(task):
        return known.get(task[0]) or search(task)
    # Each county gets an independent registry lookup even when web search is unavailable.
    targets = [(k, roots[k]) for k, _ in tasks]
    with concurrent.futures.ThreadPoolExecutor(max_workers=18) as civic, concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        direct = list(civic.submit(search_civic, target) for target in targets)
        results = []
        with open("leads.jsonl", "w") as f:
            for item, job in zip(pool.map(lookup, tasks), direct):
                item.update(job.result())
                results.append(item)
                print(json.dumps(item), file=f, flush=True)
                if len(results) % 50 == 0:
                    print(len(results), "assignments,", sum(len(i["urls"]) for i in results), "links", flush=True)
    print(sum(bool(i["read"]) for i in results), "sitemaps,", sum(len(i["civic"]) for i in results), "direct leads")
    print({s: sum(i["status"] == s for i in results) for s in set(i["status"] for i in results)})


if __name__ == "__main__":
    main()
