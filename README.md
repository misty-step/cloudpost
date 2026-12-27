# Cloudpost

[Community impact](https://cloudpost.mistystep.io) · [National map](https://cloudpost.mistystep.io/?map=1) · [Explore Richland Parish](https://cloudpost.mistystep.io/?facility=meta-richland-parish-hyperion) · [Download the index](https://cloudpost.mistystep.io/api/facilities?format=csv)

**What is the data center boom doing to my community, and how do we know?**

Use [What’s changing here?](https://cloudpost.mistystep.io/?impact=west-des-moines&view=change)
to compare a utility with its previous years and state average. Follow
[What did they promise?](https://cloudpost.mistystep.io/?impact=US&view=promises&deal=ia-13-hqjtc-040-jobs)
from the original proposal to the contract. In
[Did they deliver?](https://cloudpost.mistystep.io/?impact=US&view=delivery)
select a state, see which targets have independent findings and check the source. [Source records](https://cloudpost.mistystep.io/?impact=US&view=records)
lets you search the evidence directly, filter by topic, publication medium
or evidence type and export matching rows. [Download the SQLite database](https://cloudpost.mistystep.io/api/records.sqlite)
to work with the complete published history series.

Start with the United States. Select a state on the overview map or move
between states with the arrow keys and press Enter. Dots locate listed sites
and can overlap. The national graphic uses Census boundaries with Alaska
and Hawaii in separate insets. Use `uv run scripts/impact-states.py` to
regenerate those outlines. Site locations come from the current index.

[Loudoun County](https://cloudpost.mistystep.io/?impact=loudoun) shows
what one tax contributed to the county budget. Compare the billed water
sample in [Prince William](https://cloudpost.mistystep.io/?impact=prince-william)
and the two hiring plans in [Richland Parish](https://cloudpost.mistystep.io/?impact=richland).
Open the source beside each chart to check its basis. The front page rotates
three previews. [Browse the collection](https://cloudpost.mistystep.io/?impact=US&library=local)
by place or topic and switch to **Wider trends** for industry jobs and utility
prices. **Did they deliver?** tracks named plans against later reports and
revisions. Expand a question to see the original sources and what remains open.

**Find your county or state** searches 3,144 counties and county equivalents across the
50 states and DC, plus West Des Moines, by name or Census code. You can also
choose a state or the country. Places with no listings still have a page.
When a local result is available, check the date, scope and source beside it.
The eight topic links open the detailed atlas. Return to a place in the same
browser to see which topics have changed. Cloudpost compares short fingerprints
of the records in local storage. It skips routine date checks and keeps the
last comparison if a local release is unavailable.
Choose a topic and select a bar to inspect a period, or open the table.
Try [two electricity providers in Virginia](https://cloudpost.mistystep.io/?impact=loudoun&topic=electricity-price&since=2023&period=2024),
[Prince William’s summer water bills](https://cloudpost.mistystep.io/?impact=prince-william&topic=water&period=2025-06)
and [a changing jobs forecast in Louisiana](https://cloudpost.mistystep.io/?impact=richland&topic=jobs).
The project list has its own stage and date filters. A building completion and
an opening are separate events. Read the [evidence methods](docs/research.md).

On the site map, find a site, check the evidence behind its power and water
figures and see nearby grid, weather and river readings. Map counts refer to listings.
Select a group to zoom in, or search a city, state or operator. Use the plus
beside two or three names to compare them. The address bar preserves the view.

## Reading the numbers

This is a public inventory with gaps. Some listings describe individual
buildings on a larger campus. A registry entry alone cannot establish
commissioning, power use or a permit. A site's full build-out can include
operating capacity. The electricity filter also finds operator ratings and
annual building electricity in MWh. Neither contributes to the operating or
planned MW totals. Water figures can be consumption, withdrawals, municipal
bills or projections. Check the reporting period and scope before comparing
two sites. Proposals and press figures stay separate. Blank export
cells mean unknown. Open a figure for its definition, date and source.

The national inventory combines [IM3](https://github.com/IMMM-SFA/datacenter-atlas),
[PeeringDB](https://www.peeringdb.com/) and [EPA ECHO](https://echo.epa.gov/)
with project records. The map uses Census boundaries, Natural Earth locations
and detailed maps from USGS and Esri. Check the source and its terms before
reusing data.

## Updating the atlas

- [Public records](https://github.com/misty-step/cloudpost/actions/workflows/records.yml)
  reads original state compliance reports, notices, local reporting and community
  accounts at 11:41 UTC. Review the [national register](https://cloudpost.mistystep.io/api/coverage),
  [research leads](https://cloudpost.mistystep.io/?impact=US&view=records&kind=lead)
  and [collection method](docs/research.md#public-records).
- [Community evidence](https://github.com/misty-step/cloudpost/actions/workflows/community.yml)
  checks annual electricity prices and industry payroll employment nightly.
- [Stories and commitments](https://github.com/misty-step/cloudpost/actions/workflows/stories.yml)
  checks every community with listings after local publication. Inspect the
  [edition](https://cloudpost.mistystep.io/api/stories) and its
  [coverage](https://github.com/misty-step/cloudpost/blob/codex/field-notes/coverage.json).
- [Local research](https://github.com/misty-step/cloudpost/actions/workflows/local-discovery.yml)
  searches the web and government directories. [Publication](https://github.com/misty-step/cloudpost/actions/workflows/local.yml)
  checks the full set of local areas against supported sources, publishes cited
  records and keeps prior observations when a source fails. Inspect the
  [current evidence and coverage](https://cloudpost.mistystep.io/api/local-evidence)
  or read the [source checks](docs/research.md#automatic-local-publication).
- A [nightly evidence review](docs/research.md) searches for projects and
  checks existing sites against original documents on [GitHub Actions](https://github.com/misty-step/cloudpost/actions/workflows/research.yml).
  Each night it searches for new public water datasets and compares every site
  missing a water figure with the available bulk records. It writes and
  tests extraction instructions for unfamiliar tables and meter spreadsheets.
  [Individual water research](https://github.com/misty-step/cloudpost/actions/workflows/site-sweep.yml)
  starts a separate search for every gap on demand.
  It publishes new figures and citations after verifying site identity, units,
  scope and reporting period. The [latest receipt](https://cloudpost.mistystep.io/api/research)
  lists findings, coverage changes and ambiguous cases. Use `bun run cli summary --published`
  to check production totals from the command line.
- The Cloudflare Worker refreshes regional grid data, filings and priority
  weather and river stations hourly. Opening a site checks its own stations.
  Times on readings come from the source. A late or failed feed stays visible.
- Use `bun run ingest` only for a reviewed national rebuild in a clean checkout.
  Compare identities, removals and anchor changes before publishing.

## Development

Use Bun 1.4 or newer. Run `bun install --frozen-lockfile`, then
`bun run dev:worker` and `bun run dev` in separate terminals. For a single
production-style server, run `bun run build` before `bun run dev:worker`.
Apply local schema changes with
`bunx wrangler d1 migrations apply cloudpost-observatory --local`.

| Command | Purpose |
| --- | --- |
| `./scripts/check doctor` | Check tools and design tokens |
| `./scripts/check fast` | Check types, tests, catalog and production build |
| `./scripts/check verify` | Also check upstream availability, CLI and local HTTP responses |
| `bun scripts/check-loading.ts` | Check first paint with delayed APIs, on-demand dossiers and map continuity at 1440px and 390px against the built Worker on port 8788 |
| `bun run capture --size 390x844 --theme dark` | Exercise the running Worker on port 8788 in headless Chromium |
| `bun run research` | Print the scheduled sites, missing figures and discovery states |
| `bun run backfill` | Compare all water gaps without publishing using the [research dependencies](docs/research.md) |
| `bun run nightly` | Check operators, filings and web evidence without publishing |
| `uv run scripts/benchmarks.py` | Check annual electricity and water records |
| `bun run cli --help` | Query the catalog, sites and observations without a browser |
| `bun run deploy` | Build and publish to Cloudflare using the existing account |

Run `bun scripts/verify-data.ts --network` to check the sources alone. The
verifier retries transport errors and missing pages in Chrome when available
(`CHROME_PATH`, `google-chrome` or `chromium`). It disables page scripts and
accepts only a direct 2xx response on retry. Both missing pages and unavailable
publishers fail the check. A successful response establishes reachability only.

## Reader feedback

Cloudpost emails each submission to the owner. Use Reply to reach the
reader when they left an address. Readers supply their own addresses, so
check the recipient before sharing sensitive information. Anonymous mail
is labeled and has no reader to reply to.

The same-origin form writes to `POST /api/feedback`. It includes the page
unless the reader opts out. The link omits search text and map coordinates.
There is no public inbox endpoint. Treat submissions as private, untrusted
input. Keep them out of public issues, research exports and logs.

The Worker sends plain text through the `FEEDBACK_MAIL` binding from
`cloudpost@forms.mistystep.io`. Set the sole recipient with
`wrangler secret put FEEDBACK_TO`. The Worker saves feedback in D1 before
sending. The ten-minute schedule retries pending deliveries. A crash after
mail acceptance but before the database update can repeat a notification
with the same reference in its subject.

For recovery, `bun run feedback` lists the 50 newest unresolved records
with D1 access. `bun run feedback resolve <id>` marks one handled and keeps
its history. Email replies do not change this archive.

## API

[Community data](https://cloudpost.mistystep.io/api/impact) returns series,
periods, scopes, citations, the date of the last successful federal refresh and
project milestones. A series can appear in multiple local views. Deduplicate
utility histories by state and EIA utility number before comparing across providers.
Use `area=loudoun` or another local key from [the area index](src/shared/areas.json)
on the facilities endpoint for a point-in-boundary selection.

GET requests return JSON by default. The public [health endpoint](https://cloudpost.mistystep.io/api/health)
includes the inventory date and release. Use `/api/facilities` for the index,
`/api/facilities/:id` for a site and `/data/footprints-us.geojson` for outlines.
For an overview, `/api/facilities?view=summary` returns fleet totals and pins
with coordinates rounded to three decimals. Use the index for exact locations.
The homepage requests `/api/impact?place=US&scope=home` and
`/api/stories?scope=home` for previews. Their omitted records and milestones
say nothing about the availability of evidence. Use `?place=loudoun` on
either endpoint for a local view, or omit parameters for the complete data.

Use `format=csv` or `format=geojson` to export. Filters include `q`, `state`,
`iso`, `tier`, `status`, `window`, `cooling`, `bbox`, `minMw`, `hasPower`,
`hasWater`, `undisclosedWater`, `contested`, `verifiedOnly` and `proposalsOnly`.
Use `scope=index` to match the map search. Full text also searches permits
and registry identifiers. See [shared contracts](src/shared/types.ts) for
field names and [the query implementation](src/shared/query.ts) for formats.

Use `/api/grid/live`, `/api/pulse/live?window=7d`, `/api/telemetry/summary`
and `/api/telemetry/live?facilityId=meta-richland-parish-hyperion` for observations.

## Overmind checks

Numbered [domain promises](intent/) use permanent file-stem/number IDs.
The [design contract](intent/design/DESIGN.md) travels separately.
[Standing orders](automations/) select the shared packs and complement
the existing publication workflows. The [visitor walks](automations/simulacra/)
separate the visitor's task from observer checks. Assigned coverage alone
does not establish that the walks passed.

For the foundations Live Feel probe use `.q-tabs button:nth-of-type(2)`
on the deployed HTTPS root and `.lenses button:nth-of-type(2)` on
`/?map=1`. Also try `.front-mast a[href*="map"]` from the root.
Check cold and warm timings, concurrent transfers, immutable hashed assets,
feedback under 100 ms and zero reloads or scroll drift. Run
`CHROME_PATH=/usr/bin/google-chrome bun scripts/check-loading.ts` against
the local production build to check the inner scrolling panes and Back.

[Production Live Feel results for 3ae452a](docs/live-feel-2026-12-27.md)
include the Chrome commands and timings for all five runs.
