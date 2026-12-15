# Nightly research

[GitHub Actions](https://github.com/misty-step/cloudpost/actions/workflows/research.yml)
runs daily at 10:17 UTC on hosted Linux. Trigger an extra run from main with
`gh workflow run research.yml --ref main`. The job needs no Mac, personal login
session or Cloudflare deployment key. Cloudflare checks for a new receipt every ten minutes.

[The latest run](https://cloudpost.mistystep.io/api/research) shows new
coverage, cited findings and the review queue. In the atlas open **Data
coverage** and expand **Published findings and sources**. Select a building
and open a measurement to see its period and basis. CSV and GeoJSON exports
include the citation links.

## Bulk water search

Every night the job compares **every site missing water** with the available
bulk records. It also revisits earlier bulk findings for revisions, keeping
those IDs out of the missing count. The individual search rotation runs
separately. A comparison can end without a match, especially when the registry
provides only a point or the source combines multiple sites.

- Exa searches the web for datasets and links from publisher pages, including
  four rotating state searches. The collector also queries the US Socrata
  catalog and remembers working dataset URLs between runs. It reconstructs
  requests from validated portal names and identifiers. It checks official
  provenance on the publisher's portal and infers property, address,
  classification, period, total water and unit fields. Newly discovered
  releases with compatible schemas work without a code change.
- The ArcGIS collector looks up public releases from Philadelphia and
  Washington, DC. Both municipal collectors retrieve a matching property
  separately and check the site against the entire registry, including sites
  with water data. A building total stays with that building.
- The operator collector locates annual reports for Google, Meta and
  Microsoft. It checks units, tables, years, location directories and
  campus boundaries. It distinguishes consumption from withdrawal and
  skips market totals and figures rounded to zero.
- The utility collector checks quarterly Fairfax Water bills against county
  address points, individual buildings and Virginia permits. It verifies four
  statements and the preceding billing date. Billing and meter periods may
  differ. Recycled water benefits alone cannot establish deliveries.

### Writing and testing adapters

The agent builds a small program for each recognizable source. It has
instructions to select columns, parse dates, check property fields and
convert explicit units. It cannot run downloaded code, install packages or
give a source permission to publish a number.

- `scripts/adapter_writer.py` learns layouts on Socrata and San José CKAN,
  separates examples from held-out properties, checks independent arithmetic
  and dates, and creates malformed records to test rejection. A nearby
  withdrawal or a matching street alone stays a lead.
- `scripts/meter_writer.py` scans public government workbooks for a unique
  delivery table, writes the column, date and unit instructions and tests
  them on the records. A second download goes through an independent Excel
  XML reader. The Dalles also requires complete monthly service readings,
  an address point and a permit. Deliveries at an address can overlap a
  campus disclosure and must never be added to it.
- The next run re-derives each program from the source and repeats its tests
  before reuse. A schema change produces a new program. Unknown units,
  ambiguous fields, inaccessible files and unsupported formats stay out of
  publication. A new source family can still need engineering work.

The GitHub artifact includes these files.

| File | Contents |
| --- | --- |
| `backfill.csv` and `backfill.json` | One result per missing site with the reason and any citation. The candidate count covers Socrata only. |
| `bulk-search.json` | Search leads and page retrieval outcomes |
| `bulk-plan.json` | Original missing IDs, earlier findings to recheck and candidate links |
| `bulk-sources.json` | Sources, mappings, row counts, unsupported datasets and errors |
| `adapters.json` | Generated instructions, example and holdout checks, counterexamples and rejected sources |
| `individual.csv` and `individual.json` | Site queries and links, retrieved documents, leads, failures, disputes and outcomes |
| `bulk-results.json` | Candidate figures, excluded matches, disputes and checks |

Counts of catalog listings can include the same release in several searches.
Source and row counts include identity records such as address points.
A failed catalog sweep stays incomplete. Failed downloads are retried on
later runs. To compare locally without publishing, install the Python
dependencies pinned in the workflow and run
`METRICS_PYTHON=/path/to/venv/bin/python bun run backfill`. Inspect
`out/backfill/`. The local result labels eligible figures as verified.

## Research every missing site

Run `gh workflow run site-sweep.yml --ref main` to start an individual sweep.
GitHub Actions pins one inventory and distributes its missing IDs across
16 runners. In Loudoun County, the nightly job also checks
[public address points](https://logis.loudoun.gov/metadata/Address.html)
inside traced buildings. It excludes ambiguous and shared streets and never
uses these search terms as verification. The current hints appear in
`search-addresses.json` and the next sweep's inventory. Each runner builds queries from names, operator, location and registry
identifiers, requests up to four documents and tries different wording
when retrieval fails. Each runner saves its own case files for three days.

Completion starts the publication workflow. It verifies the originating
repository, branch and workflow, checks retrieved documents against the
search logs and keeps original cases even if a site was covered meanwhile.
Within the retention period use
`gh workflow run research.yml --ref main -f sweep=RUN_ID` to reassess the
partitions and retry up to 180 sites without readable documents. Up to 80
outstanding IDs return each night in addition to the normal rotation.

A second search provider can supplement a sweep via the optional `web`
dispatch input. Encode a JSON pair `[sweepId, rows]` with gzip and base64.
Each row is `[siteId, publicHttpsUrl, query]`. Omit the query only when
it matches the first query for that site. Only include actual search results.
The input is limited to 65,000 characters. The reader validates membership
and retrieves the linked documents via Exa. A result link counts as a search
only. No imported text, measurements or assertions of a successful read
are accepted. A failed fetch stays eligible for retry.

## Individual searches and verification

- Each night the job downloads the previous receipt as JSON. It uses published
  coverage to choose gaps. Sites with one figure get a focused search every
  14 days. Sites missing both get a dedicated water search every 45 days.
  The normal rotation checks active projects weekly, other records every 90
  days and three states or districts nightly.
- The job uses [Exa](https://exa.ai/mcp) to locate original documents. Search
  snippets and partial statements are leads only. The general site reader
  requires a government record and a second independent government or
  operator record agreeing on the site, scope, quantity and period. The
  annual street-address check uses two government domains. Both links
  accompany each finding. Other searches stay in rotation.
- Site-specific collectors recheck original project filings, government
  reports, developer disclosures and public utility reporting. They check
  service addresses, permit locations, reporting periods, revised plans
  and the scope of a full development. A proposed peak reservation or
  forecast stays marked as a projection.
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
`python -m unittest discover -s scripts -p 'test_*.py'`. Verify the
deployed site, citation, coverage totals and following research run.

## Community evidence

[Community evidence](../.github/workflows/community.yml) runs at 09:47 UTC
and on demand. It compares the latest annual [EIA electricity
tables](https://www.eia.gov/electricity/data/eia861/) and [BLS QCEW
records](https://www.bls.gov/cew/additional-resources/open-data/) with
published history. Only a successful run appends a snapshot to
`codex/community-evidence`. The Worker validates periods, provider IDs,
geographies and values again before serving `/api/impact`. A failed check
leaves the earlier snapshot in place. The API reports the snapshot day, or
null when serving only the checked-in release. No community series can add a
facility measurement. Facility, federal and local research have separate publication histories.
The source checks below protect the original scope of each observation.
Dated case studies remain intact when a new edition arrives.

- Rebuild area membership and locator maps with `uv run scripts/impact-areas.py`.
  The [2025 Census cartographic files](https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html)
  are generalized at 1:500,000. Use the location of a listing inside a polygon
  in the same state. Retain unmatched points in the national index. West Des
  Moines is an additional city view and overlaps county views.
- Use `scripts/impact-prices.py --rebuild --output <path>` with the workflow
  dependencies to reproduce state and provider series. Review both the numeric
  and provider files before adopting a new baseline. County links require
  repeated presence in EIA service territory records. The comparison uses
  nominal bundled residential revenue per kWh across each provider's operations
  in the state. It cannot identify the rate paid by a particular address.
  The provider comparison counts each utility once per state regardless of size.
- Run `python3 scripts/impact-jobs.py` to rebuild annual employment. Private
  payrolls in NAICS 518210 include computing infrastructure, data processing and
  hosting jobs. Skip suppressed observations. Do not treat these jobs as
  direct hires or subtract them from a project forecast.
- Rebuild [Loudoun building milestones](../scripts/impact-milestones.py)
  and [Texas household water examples](../scripts/impact-water-rates.py) with
  their source-specific scripts. The municipal sample excludes ambiguous
  counties, conflicting responses, short or old histories and possible
  unit errors outside half to twice the city median. Select one city by
  completeness, recency and name. It illustrates a 5,000-gallon monthly bill.
  Per-gallon charges from other rate tables exclude fixed charges where noted.
- [Prince William Water bills](https://www.datacenterwaterleaks.com/data/wateruse.csv)
  use statement month, calendar 2025. Of 61 addresses, 52 had twelve months
  and 38 matched annual Cloudpost bills by normalized address and total.
  [The chart data](../src/shared/bills.json) are monthly sums in millions
  of gallons, rounded to one gallon. Compare all 52, the 38 and a sensitivity
  check excluding 13051 Rollins Ford Road. The last address lacks a confirmed
  parcel match. These views describe sample selection rather than total county
  demand. The two individual examples each reconcile to their annual bills.
- Keep [local evidence](../src/shared/localImpact.ts), [milestones](../src/shared/milestones.ts)
  and [national context](../src/shared/context.ts) tied to their source
  publication, scope and time. Where a point cites an earlier document,
  preserve its URL. Track plan revisions separately from realized outcomes.
  Treat a noise complaint, an operator response and a sound measurement as
  separate evidence. Do not infer an effect from coincident trends.

## Automatic local publication

[Discovery](../.github/workflows/local-discovery.yml) runs on GitHub Actions
at 08:11 UTC. A second pass scheduled for 00:09 UTC picks up deferred, failed
and quota-limited searches, starting with the least recently attempted. Both use the same independent
[publication job](../.github/workflows/local.yml). No personal machine, manual
merge or Cloudflare credential is needed for an evidence update.

Each publication compares all Census counties and equivalents in the 50 states
and DC, plus the overlapping city of West Des Moines, with the available bulk
reports. The nightly civic pass checks domains for every place with listings
and 16 rotating places without them. Exa gets up to 32 of the former and eight
of the latter. Topics rotate each lap. Use the jurisdiction's domain when
known. If the provider asks for a pause, direct checks continue. Retry up to
100 outstanding searches, breaking ties by the oldest queue date. Sitemap
visits update civic coverage separately and preserve the web queue.
Use the following for a
full search of all listed places using a combined query. Reuse successful
leads from a previous full search by adding `-f resume=RUN_ID`.

```sh
gh workflow run local-discovery.yml --ref main -f full=true
```

The search step resolves eligible domains against the
[.gov registry](https://github.com/cisagov/dotgov-data), reads publisher
sitemaps and uses Exa for leads. It honors rate limits. Only an actual
retrieved page from the matched jurisdiction can establish a finding. Page
headings and the relevant text must agree. A dated tax receipt requires
express language about actual revenue, the tax base, period, amount and budget
share. A noise reference says only that a local government discussed the
subject. Its date is a retrieval date. A search result alone is never evidence.

- [Water rates](../scripts/local_rates.py) discovers current Texas Municipal
  League surveys and California Water Board assessments. It reconciles Texas
  survey counts and the state city directory, or checks two California
  worksheets and recomputes the price ratio. Up to two systems per county
  illustrate actual bill examples. California's assessment can use older bills.
- [Ohio EPA bills](../scripts/local_ohio.py) verify the annual residential
  water charges in Appendix C against the report's system count, mean,
  median and range. The volume is 4,000 gallons per month. A county shows one
  named system, preferring repeated observations without selecting on price.
- [The MWRA Advisory Board comparison](../scripts/local_cities.py) checks the
  national city panel in the [annual survey](https://www.mwraadvisoryboard.com/document-library/2025-annual-water-and-sewer-retail-rate-survey/).
  Recompute all three printed averages and check each water and sewer sum.
  Report only the water component for 12,000 cubic feet a year. Omit the
  combined change column. Locate each city using its Census reference point
  and county polygon. Neither identifies a service territory.
- [Projects](../scripts/local_events.py) matches the Georgia regional review
  index with the application and supplemental filing. Jobs and taxes on these
  forms are projections. It also verifies Google state milestones and Meta
  campus pages against place identities and linked operator releases.
- [Texas tax records](../scripts/local_texas.py) compare Comptroller agreement
  tables and registration identifiers with a project and its county. A state
  registration does not establish local tax savings. Industry-wide agreements
  carry the broader scope in the title.
- [History](../scripts/local_history.py) checks PeeringDB facility IDs against
  the atlas, city, state, dates and coordinates. These are directory events.
  The [local policy survey by Michael J. Bommarito](https://github.com/mjbommar/moratorium-data-2026)
  is adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Match its inventory to the detailed state entry and Census polygon. Require
  an exact date, single sector and no verification flags. A municipality is
  located via its reference point. Its action does not apply countywide by
  implication. Noise must appear in both the category and stated reasons.
  Both survey representations have the same publisher. The record describes
  a reported concern and does not establish measured exposure or current law.

[The publisher](../scripts/local_publish.py) checks identity, source, geography,
dates, scope and values. Duplicates collapse. Incompatible accounts for the same
claim stay out of the update and appear in the collisions artifact. A missing
feed retains its earlier findings and their original check dates. A separate
job with write access appends the data to `codex/local-evidence`. A failed
publication leaves history in place. The Worker validates the new edition
before using it and retains a checked snapshot for offline use.

Inspect [local evidence](https://cloudpost.mistystep.io/api/local-evidence)
for each area's record counts, supplemental web-search status and the
number of years with published federal payroll observations in the baseline.
The `beyondDirectory` counts exclude PeeringDB directory events. A match can
be a projection or a reported policy concern. A missing record is a gap.
Run `gh workflow run local.yml --ref main -f discovery=RUN_ID` to recheck
publications with a completed discovery run. New source families with other
formats still need a compatible reader.

## Stories and commitments

After each local publication run, [Stories and commitments](../.github/workflows/stories.yml)
reads the latest validated local and annual editions and the public facility
records. It checks every community with listings, including overlapping city
and county pages. A failed research run can leave older evidence in place.
Check the reporting periods and the dates of both inputs. Use
`gh workflow run stories.yml --ref main` to rebuild from those sources.

The [story builder](../src/shared/storyEngine.ts) compares like units and
periods, ranks the candidates and selects up to three different topics per
place. Local records, household bill examples and named plans keep their
original scope. Wider trends cover a utility or industry and do not establish
what a specific project caused. A listing alone supports an inventory entry.
Every chart point links to evidence from the same place.

The [commitment tracker](../src/shared/commitmentEngine.ts) looks for a
named plan, a date and a traceable source. A project can have separate
questions about construction, jobs or resources. The tracker distinguishes
an open plan, a revision, a reported follow-up and a documented observation.
A later announcement or forecast cannot establish delivery. A place with no
match stays in the nightly checks.

The verifier rejects missing sites, unmatched citations and older input dates.
The writer appends the edition and its coverage report to `codex/field-notes`.
[The API](https://cloudpost.mistystep.io/api/stories) serves a validated
edition or the last valid copy. A bundled fallback has a null run ID.
[Coverage](https://github.com/misty-step/cloudpost/blob/codex/field-notes/coverage.json)
separates local stories, wider context, commitments and pending web searches.

## Public records

[Public records](../.github/workflows/records.yml) runs at 11:41 UTC on
GitHub Actions. Run it on demand with `gh workflow run records.yml --ref main`.
The verification job has read access. It reads the local, annual, field note
and site releases, checks identities against the catalog, runs the source
adapters, joins the evidence and verifies SQLite integrity. A separate job
writes the verified edition to a new commit on `codex/public-record`. It
executes no downloaded code. Older commits retain previous editions.
A failure of a required award table or base edition stops the release.
For optional sources, retain the last checked claim with its original check
date when the next retrieval fails. The compact and full editions identify
their own publication day and run. Compare the run IDs when joining exports.

### What gets published

- [Award tables](../scripts/deals_awards.py) reconcile four public reports.
  [Iowa FY 2025](https://opportunityiowa.gov/media/7827/download?inline=#page=7)
  distinguishes projection, contract, maintenance and successful closure.
  Job totals include other positions. The deadline, report cutoff and printed
  column dates may differ. The [2014 portfolio](https://www.legis.iowa.gov/docs/publications/SD/435115.pdf#page=2)
  retains earlier terms separately. Avoid summing revisions.
- The [Illinois 2025 agreements](https://dceo.illinois.gov/content/dam/soi/en/web/dceo/aboutdceo/reportsrequiredbystatute/2025-data-centers-annual-report.pdf#page=8)
  match earlier rows by entity, city and agreement year. Only compare with
  [reported spending](https://dceo.illinois.gov/content/dam/soi/en/web/dceo/aboutdceo/reportsrequiredbystatute/2024-data-centers-annual-report-submission.pdf#page=16)
  if the target agrees. Spending above a threshold by itself cannot show
  compliance. Multi-county municipalities stay at state scope without a
  confident local match.
- [State indexes](../scripts/deals_watch.py) locate additional releases and
  check their dated summaries. The [Federal Register](../scripts/deals_notices.py)
  discovery pass independently retrieves document details. These are
  context. Changing a table layout does not automatically authorize new verdicts.
- [Local reporting](../scripts/deals_sources.py) checks RSS leads from WVPE and
  Mississippi Free Press against article dates, headlines and opening paragraphs.
  [Passage checks](../scripts/deals_sources.json) preserve the scope of selected
  compacts, official releases, interviews, posts and headlines. The YouTube
  check covers the outlet and title. It makes no assertion about the footage.
  Three [Madison County records](../scripts/checked-sources.json) were checked
  separately on December 15 UTC and retain that date until checked again.
- [Social discovery](../scripts/deals_social.py) samples up to 100 recent posts
  each from five newsrooms on Bluesky. It checks the domain, stable author ID,
  creation date, post contents and publisher's own linked headline. Fetch up
  to 25 matches a second time. Preserve headline, locator and text digest.
  State mentions are search aids. No social post, interview or headline can
  establish a measured reading or settle an award.
- Extend discovery with a bounded reader and fixtures. A publisher's claim
  and an independent observation remain distinct records. Store missing
  amounts and units as null. Never infer a facility from a nearby city.
  Only use the published evidence for its stated geography, scope and date.

### National tracker

Start with `GET /api/coverage` or `coverage.json` on `codex/public-record`.
The [register](../src/shared/register.ts)
counts **targets**, grouped by `deal` or, if absent, record ID. Each target
lists its evidence IDs. A single award can have separate jobs and investment
targets. A recurring payment has a separate target each fiscal year.
Count unique targets before joining evidence or citations. Jurisdiction counts include DC. State counts exclude DC. A program rule, a past proposal and a current plan can all have named targets. Coverage depends on
which releases the readers support. It cannot estimate a national success rate.

A **past** proposal has a documented decision on that version. It stays
searchable even if a later project uses a new design or files an appeal.
An **open** target has a plan or terms. **Progress** means a reported update,
which can include a pending audit. **Met** and **missed** apply only to the
named measure. The [validator](../src/shared/records.ts) requires a government
observation and one matching contractual or statutory target with the same
project, geography, scope, topic, unit, deadline and deal. A missed spending
credit alone says nothing about default. Keep `scope=program` separate when
analyzing individual projects. A state location alone can also mean a regional
announcement or an uncertain county match.

The [national collector](../scripts/deals_national.py) runs these readers.

| Reader | What to check |
| --- | --- |
| [New York](../scripts/deals_compliance.py) | Compare positive payments in lieu of taxes due with payments recorded for the same agency project and fiscal year. Both totals must reconcile to county, local and school components. Employment and net exemptions are separate. |
| [Nevada and Virginia](../scripts/deals_compliance.py) | Nevada audit statuses show withdrawals and compliance checkpoints without establishing site headcounts. Virginia matches grant IDs, deadlines and performance percentages. Results before the state's April 2017 verification procedure stay reported. |
| [Texas](../scripts/deals_texas.py) | Keep registrations, eligibility rules and local agreement terms separate. Check the Fort Worth audit's Chapter 380 column against its exact filing. The abatement column can repeat the same construction. Local spending can be part of total spending. |
| [Michigan and Washington](../scripts/deals_programs.py) | Michigan's verified employment test covers the whole program, including contractors. Washington publishes beneficiary job reports and estimated tax savings. Neither allocates results to individual sites. |
| [East](../scripts/deals_east.py), [West](../scripts/deals_west.py) and [Northeast](../scripts/deals_northeast.py) | Verify release text, decision pages and dated reporting. A lease request, application for service and first-phase estimate each describe a proposal. Rejected and withdrawn versions remain in the historical filter. |
| [Operators](../scripts/deals_portfolio.py) | Meta directory dates mark revisions. Amazon announcements can supersede or overlap earlier forecasts. Google reports modeled jobs, giving and hourly energy matching by state. Its worldwide goal appears once as context. These sources cannot settle outcomes. |

### Attributed research leads

Cloudpost adapts the [Data Center Fact Check exports](https://datacenterfactcheck.org/data)
by Perspective Holdings, LLC under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The [indexer](../scripts/deals_leads.py) reads projects, tax agreements,
bills, dockets and selected project events. It normalizes geography, dates
and units, assigns IDs and summarizes entries. Keep the credit, source link,
license and notice of changes when redistributing. Quoted third-party
material falls outside that license.

These records have `kind=lead` in the archive only. Each points to the
publisher's page and lists upstream links in `references`. The reader checks
the export and link format without verifying each linked document. Check the
originals before adding a separately sourced finding. Announced MW, load
thresholds and estimated incentives never enter measured totals. When an
event date is missing, the caveat identifies the index update date.

### Reproduce and audit

In a clean checkout use the Python and Bun dependencies from
[records.yml](../.github/workflows/records.yml). To run only the tests and
national collection without publishing, run these commands from the root.

```sh
python -m unittest discover -s scripts -p 'test_deals_*.py'
bun test tests/records.test.ts
python scripts/deals_national.py
jq '{feeds, skipped, leads: (.leads | length)}' national.json
```

`national.json` contains this retrieval only. For a complete rebuild follow
the workflow's `verify` job, including the prior editions and baseline.
The [publisher](../scripts/publish-records.ts) merges compatible revisions
by ID. Missing claims retain their previous `checked` date from the prior
book or [saved edition](../scripts/national-snapshot.json). An unavailable
lead index falls back to the previous index as a whole. Publication stops
if all national readers return empty. If the first index fetch fails,
the register can publish with zero leads and a null check date.

For an exact audit, take `coverage.json`, `book.json`, `archive.json`,
`pilot.json` and `cloudpost.sqlite` from one commit or the same
`verified-records` artifact. Live sources can change between runs. Compare
`feeds` with `acquisitions.national` for incoming and carried records,
and `leadIndex.checked` with `day` for index freshness. Inspect
`leadIndex.unassigned` for invalid or unmatched rows. Follow each target's
record IDs to its URL, locator, caveat and reporting date.

### Pilot and reuse

The [selection and stopping rule](pilot.json) precede scoring. This feasibility
sample uses five Iowa awards excluding the 2013 worked example and the first
five Illinois agreements in report order. The sources were previously
explored. The [baseline](https://github.com/misty-step/cloudpost/blob/def9914758a93e7c5ed271229fd0ac87f235855a/coverage.json)
has 99 questions and no independent results. The [pilot receipt](https://cloudpost.mistystep.io/api/pilot)
tracks repeatability, collection yield, run IDs and per-project citations.
GitHub Actions records elapsed time. Reading the four required reports uses
no paid search calls. Human effort and general collection costs are separate.

`GET /api/records` takes `q`, `place`, `topic`, `medium`, `kind`, `stage`,
`outcome`, `id`, `site`, `deal`, `pilot`, `collection`, `dataset`, `scope`,
`offset` and `limit` (default 50,
maximum 500). Use `format=csv` or `format=json` for all matches. For example,
[one award](https://cloudpost.mistystep.io/api/records?pilot=1) includes
terms, related disclosures and independent results. `collection=national`
selects the national readers. `kind=lead&dataset=dockets` selects indexed
cases. `view=book` returns the complete compact edition without search
filters or pagination. A record can refer to several
overlapping places. The count of records is neither a count of projects nor
a count of independent sources.

Open [the database](https://cloudpost.mistystep.io/api/records.sqlite) in SQLite.
The evidence view joins the source and its locator. History includes all
periods in the available series, including point-specific source links.
Geography maps records to places without copying observations.

```sql
SELECT state, scope, status, COUNT(*) AS target_count
FROM targets GROUP BY state, scope, status ORDER BY state, scope, status;

SELECT t.id, t.status, e.stage, e.date, e.due, e.value, e.unit,
       e.checked, e.url, e.locator, e.caveat
FROM targets t JOIN target_evidence x ON x.target = t.id
JOIN evidence e ON e.id = x.record
WHERE t.state = 'TX' AND t.status IN ('met', 'missed')
ORDER BY t.id, e.date;

SELECT e.id, e.url AS index_page, c.url AS original
FROM evidence e JOIN citations c ON c.record = e.id
WHERE e.kind = 'lead' AND e.dataset = 'dockets' ORDER BY e.id;

SELECT pilot, project, stage, value, unit, outcome, url, locator
FROM evidence WHERE pilot IS NOT NULL AND stage IS NOT NULL
ORDER BY pilot, date;

SELECT period, project, value, unit, url FROM history
WHERE place = 'west-des-moines' AND topic = 'electricity-price'
ORDER BY project, period;
```
