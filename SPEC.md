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
