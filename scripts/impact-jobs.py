"""Collect public, unsuppressed NAICS 518210 private payrolls. No facility inference."""
import argparse
import csv
import json
from datetime import date
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
PATH = ROOT / "src/shared/employment.json"


def collect(year, areas, cache):
    local = cache / f"bls{year}.csv" if cache else None
    if local and local.exists():
        raw = local.read_text()
    else:
        url = f"https://data.bls.gov/cew/data/api/{year}/a/industry/518210.csv"
        with urlopen(url, timeout=45) as stream:
            raw = stream.read().decode("utf-8-sig")
    result = {}
    for row in csv.DictReader(raw.splitlines()):
        fips = row["area_fips"]
        if row["own_code"] != "5" or fips not in areas or row["disclosure_code"].strip():
            continue
        if (row["industry_code"], row["qtr"], row["year"], row["size_code"]) != ("518210", "A", str(year), "0"):
            raise ValueError("Unexpected industry, period or establishment size")
        value = int(row["annual_avg_emplvl"])
        if value < 0 or value > 5_000_000 or fips in result:
            raise ValueError("Invalid observation")
        result[fips] = value
    if len(result) < 100 or result.get("US000", 0) < 100000:
        raise ValueError("Incomplete federal release")
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--output", type=Path, default=PATH)
    args = parser.parse_args()
    data = json.loads((ROOT / "src/shared/areas.json").read_text())
    areas = {a["fips"] for a in data["groups"].values() if len(a["fips"]) == 5}
    areas.update(data["states"].values())
    areas.add("US000")
    years = {}
    if args.previous:
        years = json.loads(PATH.read_text())
        if args.previous.exists():
            previous = json.loads(args.previous.read_text())
            for year, published in previous.items():
                if year in years and not published.items() <= years[year].items():
                    raise ValueError("Checked history disagrees with the publication")
                years.setdefault(year, published)
    # The QCEW annual files are released after Q4. Recheck the last published year.
    end = date.today().year - (1 if date.today().month >= 7 else 2)
    for year in range(max(map(int, years), default=2015), end + 1):
        latest = collect(year, areas, args.cache)
        if str(year) in years and latest != years[str(year)]:
            raise ValueError("Revised QCEW history needs review")
        years[str(year)] = latest
    args.output.write_text(json.dumps(years, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
