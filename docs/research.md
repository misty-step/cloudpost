# Nightly research

[GitHub Actions](https://github.com/misty-step/cloudpost/actions/workflows/research.yml)
runs daily at 10:17 UTC on hosted Linux. Trigger an extra run from main with
`gh workflow run research.yml --ref main`. The job needs no Mac, personal login
session or Cloudflare deployment key. Cloudflare imports the data hourly.

[The latest run](https://cloudpost.mistystep.io/api/research) shows new
coverage, cited findings and the review queue. In the atlas open **Data
coverage** and expand **Published findings and sources**. Select a building
and open a measurement to see its period and basis. CSV and GeoJSON exports
include the citation links.

## Discovery and verification

- Each night the job downloads the previous receipt as JSON. It uses published
  coverage to choose gaps. Sites with one figure get a focused search every
  14 days. Sites missing both get a dedicated water search every 45 days.
  The normal rotation checks active projects weekly, other records every 90
  days and three states or districts nightly.
- The job uses [Exa](https://exa.ai/mcp) to locate original documents. Search
  snippets and partial statements are leads only. For automatic publication
  from prose, two government domains must agree on an explicit annual amount,
  units, year and meaning for the same operator and unique registered address.
  Both links accompany the finding. Other searches stay in rotation.
- Public datasets run every night independently of the search rotation.
  `scripts/discover_bills.py` reads the full [billing compilation](https://www.datacenterwaterleaks.com/pages/usage.html)
  for Prince William Water. It verifies twelve consecutive monthly bills,
  recalculates them from a second download and checks county premise points,
  tax parcels, individual building outlines, addresses and operator identity.
  Virginia environmental records can confirm shared permit addresses.
  Billed supply at an address can differ from consumption.
- `scripts/discover_cities.py` reads Chicago, Los Angeles, New York, Seattle,
  Kansas City and San José building disclosures. It checks the reporting
  fields, units and period, resolves a building using registry identifiers,
  property details or a unique mapped footprint, then retrieves the single
  property filing by ID to confirm it. A building total cannot be copied to
  its tenants. `scripts/benchmarks.py` also checks established annual filings
  and new California workbook releases. A new annual figure must reproduce
  on a second read with the property and address checks intact.
- `scripts/discover_reports.py` checks three project-specific filings for
  El Paso and Santa Clara against separate operator or registry records.
  It labels forecasts and allocations explicitly. Project totals, cooling
  components and daily limits retain their own meanings.
- Digital Realty discovery compares the directory and individual building
  specification with the registry street, site code and location. Capacity in
  kW converts to MW. Existing Digital Realty utility ratings and DataBank IT
  ratings require two consecutive UTC days of matching observations within
  25% of both the baseline and current rating. Ratings and annual MWh do
  not contribute to operating or planned MW.

## Publication and recovery

The collector runs with read-only access. It validates the combined records
and index. A separate writer appends one [JSON receipt](https://github.com/misty-step/cloudpost/blob/codex/nightly-evidence/latest.json)
to the data branch. The Worker checks the schema, dates, source hosts, allowed
metrics and conflicts again before storing the snapshot in D1. Git and D1
retain earlier versions. Repeated findings preserve the original review date.
A failed download cannot delete a published value. A forecast cannot replace
a reported observation. Multiple matching buildings, incompatible identities
and conflicting quantities go into `review`. A newer comparable period from
the same source can publish automatically. Empty searches remain eligible for
the next rotation. After 48 hours without a current run the API marks it stale.

The GitHub artifact lasts 60 days. Inspect `changes.json` for this run's
publications and `review.json` for unresolved matches. Check `discovery.json`,
`benchmarks.json`, `directory.json`, `operators.json`, `search.json` and
`pulse.json` for evidence, skipped work or failed sources. A partial run
publishes verified findings from healthy sources. A failed receipt import
leaves the last accepted snapshot in place.

```sh
bun run cli summary --published
bun run cli list --published --has-water
bun run cli get im3-va-amazon-iad-105 --published --json
```

Omit `--published` to inspect the bundled snapshot offline. For an editorial
correction, reconcile the original document with the facility identity and
period. Update the relevant adapter and test, or record authoritative
evidence in `src/data/site-evidence.json` or `src/data/flagship-dossiers.json`.
Run `bun run research --sync` for bundled data, then `./scripts/check fast`.
Run the Python tests using the pinned workflow dependencies with
`python -m unittest discover -s scripts -p 'test_discover*.py'`. Verify the
deployed site, citation, coverage totals and following research run.
