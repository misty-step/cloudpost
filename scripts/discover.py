"""Read public sources in parallel. Each adapter checks the physical
identity separately from retrieving and validating the reported quantity."""
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from importlib import import_module
from pathlib import Path

import benchmarks
import search_addresses

OUTPUT = Path("out/research")


def write(name, result):
    (OUTPUT / f"{name}.json").write_text(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n")


def annual():
    first = benchmarks.collect().finish()
    write("benchmarks", first)
    result = {"claims": [], "review": [], "failures": []}
    if not first["candidates"]:
        return result
    # Obtain a fresh copy and check the new period against the independently
    # curated site identifiers, meter filters and civic address checks.
    again = benchmarks.collect().finish()["candidates"]
    today = datetime.now(timezone.utc).date().isoformat()
    for row in first["candidates"]:
        if again.count(row) != 1:
            result["failures"].append(f"Unstable annual record for {row['id']} on {row['asOf']}")
            continue
        url = row["url"]
        bill = url == benchmarks.BILLS
        publisher = next(name for prefix, name in [
            (benchmarks.BILLS, "Data Center Water Leaks"), (benchmarks.CHI, "City of Chicago"),
            (benchmarks.LA, "City of Los Angeles"), (benchmarks.CEC, "California Energy Commission")
        ] if url.startswith(prefix))
        year = row["asOf"][:4]
        result["claims"].append({
            **{k: row[k] for k in ("id", "metric", "value", "asOf")},
            "reviewed": today, "epistemic": "reported" if bill else "filed",
            "identity": "Matched the county premise and service address." if bill else
                        "Matched the property identifier and street address for one building.",
            "basis": f"{year} {'billed supply' if bill else 'building disclosure'}. {row['basis']}.",
            "source": {"url": url, "publisher": publisher, "date": today,
                       "title": f"{publisher}, {year} annual report, retrieved {today}",
                       "kind": "public_reporting" if bill else "regulatory_filing"},
        })
    return result


def collect():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    result = {"claims": [], "review": [], "failures": []}
    with ThreadPoolExecutor(max_workers=4) as pool:
        hints = pool.submit(search_addresses.collect)
        jobs = {"benchmarks": pool.submit(annual)}
        for name in ("bills", "cities", "reports", "georgia", "supplement", "planning", "utility", "agreement"):
            jobs[name] = pool.submit(lambda module: import_module(module).collect(), "discover_" + name)
        for name, job in jobs.items():
            try:
                batch = job.result()
                result["claims"].extend(dict(item, method=name) for item in batch["claims"])
                result["review"].extend(batch["review"])
                result["failures"].extend(f"{name} — {error}" for error in batch["failures"])
                print(name, len(batch["claims"]), "verified,", len(batch["review"]), "ambiguous,", len(batch["failures"]), "failed")
            except Exception as exc:
                result["failures"].append(f"{name} — {exc!s}"[:400])
        try:
            write("search-addresses", {"source": search_addresses.URL, "streets": hints.result()})
        except Exception as exc:
            result["failures"].append(f"Address search — {exc!s}"[:400])
            write("search-addresses", {"source": search_addresses.URL, "streets": {}})
    write("discovery", result)


if __name__ == "__main__":
    collect()
