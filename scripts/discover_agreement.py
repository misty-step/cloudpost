"""Pine Island's forecast covers all Project Skyway phases together."""

import html
import json
import re
from datetime import UTC, datetime

if __package__:
    from . import discover_reports as r
else:
    import discover_reports as r

SITE = "im3-mn-project-skyway"
CITY = "https://pineislandmn.gov/skyway"
PROJECT = "https://pineislandskyway.com/frequently-asked-questions/"
VOLUME = r"([1-9]\d{0,2}(?:,\d{3})+)"


def read(url):
    raw = r.fetch(url).decode("utf-8", errors="replace")
    raw = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", raw)
    return " ".join(html.unescape(re.sub("<[^>]+>", " ", raw)).split())


def forecast(city, project):
    r.require(
        "Project Skyway refers to an area encompassing approximately 482 acres" in city
        and "City of Pine Island and Pine Island Township" in city
        and "Ryan Companies" in city
        and "Google" in city,
        "Changed city project identity",
    )
    r.require(
        "FAQs - Project Skyway" in project
        and "Pine Island" in project
        and "Ryan Companies" in project
        and "Google has been announced as the tenant for the first data center" in project,
        "Developer no longer identifies the same project",
    )
    updated, peak = r.one(
        r"Water Usage Last updated (\d+/\d+/\d{4}) .{0,900}?It is estimated that the campus would use a maximum of "
        + VOLUME
        + r" gallons per day or less once the entire project area is built out\.",
        city,
    )
    other = r.one(
        r"initial phase is anticipated to be less than 15% of the total "
        + VOLUME
        + r" gallons per day for the overall development \(according to the adopted AUAR\)",
        project,
    )
    r.require(peak == other, "Full development water estimates disagree")
    return int(peak.replace(",", "")), datetime.strptime(updated, "%m/%d/%Y").date()


def verify():
    rows = json.loads((r.DATA / "us-census-index.json").read_text())
    sites = [s for s in rows if s["state"] == "MN" and "skyway" in s["name"].lower()]
    r.require(
        len(sites) == 1
        and sites[0]["id"] == SITE
        and sites[0]["name"] == "Project Skyway"
        and sites[0]["county"] == "Goodhue County"
        and sites[0]["operator"] == "GOOGLE",
        "Missing or ambiguous Skyway project",
    )
    shapes = json.loads((r.DATA / "footprints-us.json").read_text())["features"]
    zones = [f["properties"]["zoneKind"] for f in shapes if f["properties"]["facilityId"] == SITE]
    r.require(zones == ["campus"], "Water projection only applies to the full campus")


def collect():
    result = {"claims": [], "review": [], "failures": []}
    try:
        verify()
        amount, day = forecast(read(CITY), read(PROJECT))
        today = datetime.now(UTC).date()
        r.require(day <= today, "Future water section update")
        claim = r.claim(
            amount / 1000000,
            r.DAILY,
            f"Pine Island estimates up to {amount:,} gallons per day across the entire 482-acre Project Skyway plan at full build-out. The mapped outline covers only part of the plan. The developer expects the first phase to use less than 15% of that figure. The date marks the city’s water section update.",
            "The city and Ryan Companies identify Project Skyway in Pine Island and agree on the full development forecast. Google is the announced first tenant.",
            "Project Skyway water usage at full build-out",
            "City of Pine Island",
            CITY,
            day.isoformat(),
            "municipal_or_court_record",
        )
        result["claims"].append(dict(claim, id=SITE, reviewed=today.isoformat(), corroboration=PROJECT))
    except r.ReviewNeeded as error:
        result["review"].append({"id": SITE, "reason": str(error), "url": CITY, "metric": r.DAILY})
    except (OSError, ValueError, KeyError, TypeError) as error:
        result["failures"].append(f"{SITE}: {error!s}"[:200])
    return result
