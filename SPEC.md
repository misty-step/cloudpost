# Cloudpost

I want to see what’s actually getting built, where, and what it takes to run it.
Let me go from the whole US to one parcel, see who says what about power and water,
and check the source myself. Make it equally useful to someone arguing for a
project and someone arguing against it. Make it obvious what changed and what
we still don’t know.

## The atlas

- One map and one searchable index. Show the distribution of sites first.
  The list, totals and downloads describe the same search across all 50 states
  and DC, independent of screen width. A record is a known site, not a claim
  that we found every data center or deduplicated every building.
- Pan from geographic groups to individual sites and actual traced outlines
  where available. Keep imagery, water, grid and recent changes within reach.
  Search, filters, comparison and links must also work without navigating a map.
- Selecting a site replaces the index with a readable record. Start with
  location, stage, power and water. Then let readers inspect cooling, operators
  and tenants, permits, opposing claims, dated sources and nearby observations.
  A regional grid reading or river gauge cannot measure a site's consumption.
- Preserve shareable views, up to three sites side by side, API, CSV, GeoJSON
  and CLI access. Use the same evidence rules everywhere.

## What counts

A listing alone leaves operating status and grid connection unknown. A generator
can supply several sites. Count only load attributed to a data center.
Keep operating, full build-out and reported or proposed power separate.
Build-out can include operating capacity. Never add the three. Label estimates,
permits, filings and press reports for what they are. Unknown quantities stay
null. No invented shapes, readings, quotes or missing-data estimates.

The catalog snapshot, last review of a claim and time of an observation are
three different dates. Keep the hourly grid, weather, river and filing refresh.
Show stale or unavailable observations honestly. Each night research recent
developments and revisit older records across the whole catalog. Search results
are leads. Inspect the underlying source and match the specific site before
publishing a fact. Preserve uncertainty and cite competing evidence. No mass
date bumps. No silent replacement of an existing record after a failed fetch.

Visual direction lives in [DESIGN.md](DESIGN.md).

## Coverage and nightly review

Show how many sites have a number for electricity, for water and for both.
Identify the quantity before displaying the number. An operator's utility
capacity, IT rating or facility rating is different from measured demand.
Keep annual electricity and water use tied to the reporting period and the
building or campus the source describes. Do not assign a shared campus total
to each building or infer water use from capacity or cooling equipment.

Run the research in the cloud every night with no personal computer or login
session required. Check operator inventories and public benchmarks at scale,
then look for gaps in filings and original documents via Exa. Keep a dated
receipt of new coverage, citations, failures and unresolved cases. Prioritize
sites without water figures, including those missing both quantities.
Discover new matches outside the set of already published claims. Independently
verify the original evidence, location, reporting period, quantity, units and
scope before publishing a new finding or newer observation automatically.
Repeated visits to one page do not establish the identity of a site. Keep
billed supply, withdrawals, consumption and projected or permitted values
distinct. Only flag genuine conflicts or uncertain attribution for review.
Missing evidence stays in the search rotation and failed requests can retry.
Show newly covered sites and their citations in the live atlas.

## Bulk water discovery

Search public data catalogs and original publisher pages for new bulk sources
nightly. Infer supported schemas from publisher metadata, check units and
reporting periods, and remember working sources for later runs. New datasets
must be usable without a code change when their structure and evidence are
unambiguous. Treat downloaded data as untrusted input. Never run code from it.

Backfill every site currently missing water against the available bulk records.
Account for each site once, including those with insufficient location data.
Record which sources were discovered, used or unavailable, the mapping and
row counts, and why a site still has no attributable water quantity. Keep the
same verification, citation and conflict rules as individual research.

## Site research and new source formats

Give every site without water evidence its own investigation on demand. Start
from the published inventory. Search by its best known name, address and local
identifiers, read underlying documents and check attribution and scope. Where
the registry omits a street, use an unambiguous municipal address inside a
traced building to improve searches. An address hint cannot establish a water
quantity or identify the customer on its own. Record
each site's searches, documents, results and failed attempts separately.
Empty or unavailable sources cannot count as verified evidence. Make failures
resumable without redoing successful work.

Have the cloud researcher write source-specific adapters for unfamiliar formats,
generate tests against observed examples and negative cases, and reuse only
adapters that pass. Keep generated instructions constrained to data extraction.
Require independent verification before automatic publication and keep citations.
Measure progress against 50 percent coverage without weakening the standard
of evidence or counting a site more than once.
