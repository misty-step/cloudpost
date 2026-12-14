"""Run every bulk adapter against the same immutable list of water gaps."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from importlib import import_module
from pathlib import Path

from bulk_catalog import collect as catalog


def run(plan):
    targets = plan["targets"] + plan.get("watched", [])
    keys = {site["id"] for site in targets}
    if len(keys) != len(targets) or any(r["annualWaterMgy"] is not None or r["peakOrAvgWaterMgd"] is not None for r in targets):
        raise ValueError("Expected distinct missing sites")
    combined = dict(claims=[], review=[], failures=[], sources=[], matches={}, checked={}, unsupported=[], scanned=0)
    combined.update(programs=[], tests=[], rejected=[])
    previous = plan.get("programs", [])
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs = {"catalog": pool.submit(catalog, targets, plan["links"])}
        for name in ("city", "utility", "operator"):
            jobs[name] = pool.submit(lambda n: import_module("bulk_" + n).collect(targets), name)
        for name in ("adapter", "meter"):
            jobs[name] = pool.submit(lambda n: import_module(n + "_writer").collect(
                targets, plan["links"], previous), name)
        for name, task in jobs.items():
            try:
                result = task.result()
                method = "bulk_" + name
                if name in ("adapter", "meter"):
                    validated = {t["url"] for t in result["tests"] if t["passed"] and
                                 min(t["examples"], t["heldOut"], t["negative"]) > 0}
                    if any(p["url"] not in validated for p in result["programs"]) or any(
                            claim["source"]["url"].split("?")[0] not in {url.split("?")[0] for url in validated}
                            for claim in result["claims"]):
                        raise ValueError("Untested generated adapter")
                    for field in ("programs", "tests", "rejected"):
                        combined[field].extend(result[field])
                if name == "catalog":
                    combined["checked"] = result["checked"]
                    combined["scanned"] = result["scanned"]
                    combined["unsupported"] = result["unsupported"]
                if any(c["id"] not in keys or c["metric"] not in ("annualWaterMgy", "peakOrAvgWaterMgd")
                       for c in result["claims"]):
                    raise ValueError("Claim outside the backfill")
                combined["sources"].extend(dict(item, method=method) for item in result["sources"])
                combined["claims"].extend(dict(item, method="bulk_catalog" if name=="adapter" else method) for item in result["claims"])
                combined["review"].extend(dict(item, metric="annualWaterMgy") for item in result["review"] if item["id"] in keys)
                combined["matches"].update(result.get("matches", {}))
                combined["failures"].extend(f"{name} — {reason}" for reason in result["failures"])
                print(name, len(result["sources"]), "sources,", len(result["claims"]), "new measurements,",
                      len(result["review"]), "ambiguous,", len(result["failures"]), "unavailable", flush=True)
            except Exception as exc:
                combined["failures"].append(f"{name} — {type(exc).__name__} {exc!s}"[:400])
    if not combined["sources"] or set(combined["checked"]) != keys:
        combined["failures"].append("Full catalog matching unavailable")
        combined["checked"] = {}
    combined["checked"] = {r["id"]: combined["checked"][r["id"]] for r in plan["targets"] if r["id"] in combined["checked"]}
    return combined


if __name__ == "__main__":
    workdir = Path(sys.argv[1])
    result = run(json.loads((workdir / "bulk-plan.json").read_text()))
    (workdir / "bulk-results.json").write_text(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
