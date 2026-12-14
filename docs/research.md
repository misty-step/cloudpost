# Nightly research

[GitHub Actions](https://github.com/misty-step/cloudpost/actions/workflows/research.yml)
runs the collection every day at 10:17 UTC on a hosted Linux runner. It can
also run on demand from main. No desktop session, personal key, local checkout
or Cloudflare deployment token is involved. Check the
[latest imported run](https://cloudpost.mistystep.io/api/research) and open
its GitHub link for the summary and research artifact. GitHub retains those
artifacts for 60 days. An assignment or an unchanged result never moves a
site's review date.

## What runs

- `bun run research` prints the worklist. Pass a UTC date to reconstruct it.
  Active projects and disputes rotate through weekly, the rest every 90 days.
  Sites with one quantity get a second search for the missing one every 14
  days. Three states or districts rotate through each night.
- `bun run nightly` checks the Federal Register, SEC and PeeringDB. It calls
  [Exa](https://exa.ai/mcp) for each assignment, ranks the URLs, requests
  original pages and saves excerpts with units for review. An excerpt might
  describe a different project, backup generator or municipal water supply.
  Search results can never write to the atlas.
- The same job checks the Digital Realty US directory and DataBank building
  specifications. It requires an approved site code, source URL and rating
  type. DataBank also requires the full approved street heading. Digital Realty
  utility figures are in kW. Divide by 1,000 for MW. DataBank critical IT
  figures carry their own unit.
- `uv run scripts/benchmarks.py` checks annual public reports. The workflow
  installs the same pinned dependencies in an isolated environment. Chicago
  and Los Angeles require matching property IDs, addresses, filing status
  and a single building. California adds meter, unit and reporting-year
  checks. For the [Virginia billing compilation](https://www.datacenterwaterleaks.com/pages/usage.html),
  require 12 distinct months, the approved company and address and one
  registry match or a unique site outline containing the county premise.
  Billed water is reported supply, which can differ from consumption.

## Publication

Collection runs with read-only repository access. A separate job appends a
single [JSON receipt](https://github.com/misty-step/cloudpost/blob/codex/nightly-evidence/latest.json)
to the data branch. It contains counts and readings from previously approved
operator links. Cloudflare's hourly job imports it into an append-only D1
table. The Worker checks the site, source, metric, units and bounds again.
Only matching ratings seen on two consecutive UTC days qualify. A shift above
25% from either the reviewed or latest confirmed rating requires review.
Missing pages, changed URLs, skipped days and reruns cannot remove a confirmed
value. After 48 hours without a current receipt the API marks it stale.
The online atlas, site API and exports include confirmed changes. The CLI
uses the reviewed repository snapshot.

The artifact includes `worklist.json`, `operators.json`, `search.json`,
`pulse.json`, `benchmarks.json` and `latest.json`. Look for failed sources,
unresolved assignments, annual revisions, new building reports, conflicting
specifications and new permits. Partial source coverage is visible in the
receipt. On failure, inspect the artifact and rerun from main after recovery.
Revisit missed dates using the dated worklist.

## Reviewing a new claim

1. Inspect the original dated source. Match the address, operator, building and
   phase. Keep campus and building boundaries distinct. Record the scope,
   reporting period, units, evidence class and exact citation. Preserve
   disagreements. Leave unknowns null. Mark projections explicitly.
2. Edit `src/data/flagship-dossiers.json` for a detailed site. Add concise
   registry claims to `src/data/site-evidence.json`. Each site and metric
   pair can occur once. The national index supplies the original identity.
   Reviewed claims are joined at load time so withdrawn evidence cannot
   survive as an orphaned number in the base index. Preserve registry and
   footprint IDs. Move claims into the dossier when promoting a site.
3. Run `bun run research --sync` and `./scripts/check fast`. Compare index
   records, citations and totals by ID. Check `bun run cli get ID --json` and
   the Worker. Publish the reviewed revision through the normal Cloudflare
   release path. Verify the live figures and source links.

New releases of sustainability reports, water allocations, conflicting claims,
press estimates and new site identities require editorial review. Never assign
a fleet average to a building or infer operating demand from backup power,
transmission voltage, annual consumption or a nameplate rating.
