"""Match a Utah public-records investigation to the complete eBay site."""

import csv
import html
import io
import json
import re
from datetime import UTC, datetime
from decimal import Decimal

if __package__:
    from . import discover_reports as r
else:
    import discover_reports as r

SITE = "im3-ut-ebay"
NEWS = "https://greatsaltlakenews.org/latest-news/salt-lake-tribune/can-utah-become-a-data-center-hub-without-draining-its-water-supply"
CHART = "https://datawrapper.dwcdn.net/9UHqM/2/"
CITY = "https://www.utah.gov/pmn/files/1414237.pdf"
PERMIT = "https://daqpermitting.utah.gov/DocViewer?IntDocID=121129&contentType=application%2Fpdf"


def gallons(chart, article, minutes):
    reader = csv.reader(io.StringIO(chart))
    r.require(next(reader, None) == ["Location", "Gallons"], "Chart unit changed")
    entries = [v for name, v in reader if name == "eBay"]
    r.require(
        len(entries) == 1 and re.fullmatch(r"[1-9]\d{0,2}(?:,\d{3})+", entries[0]),
        "Ambiguous eBay chart value",
    )
    volume = int(entries[0].replace(",", ""))
    reported = r.one(
        r"between October 2024 and September 2025\..{0,400}over the same period, and the eBay data center in South Jordan used "
        + r.DECIMAL
        + r" million gallons\.",
        article,
    )
    city = r.one(
        r"eBay data center in South Jordan that uses approximately "
        + r.DECIMAL
        + r" million gallons of water between October 2024 and September 2025",
        minutes,
    )
    r.require(
        Decimal(reported) == Decimal(city) == round(Decimal(volume) / 1000000, 1),
        "Reporting periods or water totals disagree",
    )
    return volume


def verify(site):
    r.require(
        site["name"] == "eBay"
        and site["state"] == "UT"
        and site["county"] == "Salt Lake County"
        and site["mappedPolygonCount"] == 2,
        "Changed eBay site",
    )
    (permit,) = r.pdf_pages(PERMIT, 4)
    r.require(
        "eBay Inc. - SLC Data Center" in permit
        and "6614 West Crimson View Drive" in permit
        and "South Jordan, UT" in permit
        and "Datum NAD83 UTM Zone 12" in permit,
        "Utah permit does not identify the eBay site",
    )
    x = r.one(r"([0-9,]+) m Easting", permit).replace(",", "")
    y = r.one(r"([0-9,]+) m Northing", permit).replace(",", "")
    r.require(x.isdigit() and y.isdigit(), "Expected numeric UTM coordinates")
    url = f"https://utility.arcgisonline.com/ArcGIS/rest/services/Geometry/GeometryServer/project?f=json&inSR=26912&outSR=4326&geometries={x},{y}"
    (point,) = json.loads(r.fetch(url))["geometries"]
    lon, lat = site["coordinates"]
    r.require(
        abs(lon - point["x"]) < 0.0002 and abs(lat - point["y"]) < 0.0002,
        "Permit and catalog coordinates differ",
    )


def collect():
    result = {"claims": [], "failures": [], "review": []}
    try:
        (site,) = [s for s in json.loads((r.DATA / "us-census-index.json").read_text()) if s["id"] == SITE]
        verify(site)
        raw = r.fetch(NEWS).decode()
        r.require(raw.count('src="' + CHART + '"') == 1, "Chart has changed")
        article = " ".join(html.unescape(re.sub("<[^>]+>", " ", raw)).split())
        day = datetime.strptime(
            r.one(r"Category: Salt Lake Tribune ([A-Z][a-z]+ \d+, \d{4})", article), "%B %d, %Y"
        ).date()
        today = datetime.now(UTC).date()
        r.require("2025-09-30" < day.isoformat() <= today.isoformat(), "Unexpected report date")
        (minutes,) = r.pdf_pages(CITY, 14)
        amount = gallons(r.fetch(CHART + "dataset.csv").decode("utf-8-sig"), article, minutes)
        result["claims"].append(
            {
                "id": SITE,
                "metric": "annualWaterMgy",
                "value": amount / 1000000,
                "reviewed": today.isoformat(),
                "asOf": "2025-09-30",
                "epistemic": "reported",
                "corroboration": CITY + "#page=14",
                "basis": f"The Salt Lake Tribune reported {amount:,} gallons of water use for eBay in South Jordan from October 2024 through September 2025. The figure covers the site as a whole. Data table {CHART}dataset.csv",
                "identity": f"The South Jordan council packet repeats the rounded total. Utah’s permit places eBay at 6614 West Crimson View Drive at the catalog coordinates. {PERMIT}#page=4",
                "source": {
                    "title": "Water use over 12 months at Utah data centers",
                    "publisher": "The Salt Lake Tribune via Great Salt Lake Collaborative",
                    "date": day.isoformat(),
                    "kind": "public_reporting",
                    "url": NEWS,
                },
            }
        )
    except r.ReviewNeeded as error:
        result["review"].append({"id": SITE, "reason": str(error), "url": NEWS})
    except (OSError, ValueError, RuntimeError, KeyError, IndexError, TypeError, csv.Error) as error:
        result["failures"].append(f"{SITE}: {error!s}"[:200])
    return result
