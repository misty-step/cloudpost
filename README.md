# Cloudpost

[Open the US data center atlas](https://cloudpost.mistystep.io) · [Explore Richland Parish](https://cloudpost.mistystep.io/?facility=meta-richland-parish-hyperion) · [Download the index](https://cloudpost.mistystep.io/api/facilities?format=csv)

Find a site, check the evidence behind its power and water figures, and see
nearby grid, weather and river readings. Numbers on the map count records.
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
| `bun run capture --size 390x844 --theme dark` | Exercise the running Worker on port 8788 in headless Chromium |
| `bun run research` | Print the scheduled sites, missing figures and discovery states |
| `bun run backfill` | Compare all water gaps without publishing using the [research dependencies](docs/research.md) |
| `bun run nightly` | Check operators, filings and web evidence without publishing |
| `uv run scripts/benchmarks.py` | Check annual electricity and water records |
| `bun run cli --help` | Query the catalog, sites and observations without a browser |
| `bun run deploy` | Build and publish to Cloudflare using the existing account |

## API

GET requests return JSON by default. The public [health endpoint](https://cloudpost.mistystep.io/api/health)
includes the inventory date and release. Use `/api/facilities` for the index,
`/api/facilities/:id` for a site and `/data/footprints-us.geojson` for outlines.
Use `format=csv` or `format=geojson` to export. Filters include `q`, `state`,
`iso`, `tier`, `status`, `window`, `cooling`, `bbox`, `minMw`, `hasPower`,
`hasWater`, `undisclosedWater`, `contested`, `verifiedOnly` and `proposalsOnly`.
Use `scope=index` to match the map search. Full text also searches permits
and registry identifiers. See [shared contracts](src/shared/types.ts) for
field names and [the query implementation](src/shared/query.ts) for formats.

Use `/api/grid/live`, `/api/pulse/live?window=7d`, `/api/telemetry/summary`
and `/api/telemetry/live?facilityId=meta-richland-parish-hyperion` for observations.
