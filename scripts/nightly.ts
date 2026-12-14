import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { audit, backfill, inventory } from "./backfill.ts";
import { publish, type Ambiguity, type Finding } from "../src/data/publication.ts";
import { hasPowerFigure, hasWaterFigure } from "../src/shared/fleet.ts";
import { STATE_NAMES } from "../src/shared/query.ts";
import { fetchLivePulseFeed } from "../src/worker/pulse.ts";
import { worklist } from "./research.ts";
import { investigate, type Original } from "./search.ts";
import { webWater } from "./web-water.ts";
import { checkOperators } from "./operators.ts";
import { discoverOperator } from "./discover_operator.ts";

const dir = "out/research";
mkdirSync(dir, { recursive: true });
function save(name: string, value: unknown) {
  writeFileSync(dir + "/" + name + ".json", JSON.stringify(value, null, 2) + "\n");
}

const day = new Date().toISOString().slice(0, 10);
const previous = process.env.PREVIOUS_RECEIPT ? await Bun.file(process.env.PREVIOUS_RECEIPT).json() : {};
const prior: Finding[] = previous.findings ?? [];
const before = inventory(prior);
const plan = worklist(day, before);
const assignments = [
  ...plan.sites.map(({ id, query }) => ({ id, query })),
  ...plan.gaps,
  ...plan.discover.map(state => ({ id: "state-" + state,
    query: `Recent data center proposals, approvals, cancellations and water utility hearings in ${STATE_NAMES[state]}, United States` })),
];
save("worklist", plan);
const originals = new Map<string, Original[]>();
// Complete bulk discovery before the normal Exa rotation to avoid competing
// for the same search service. Direct public records still work without Exa.
const bulk = await backfill(before, previous.catalog ?? [], dir, prior);
const [searches, operators, pulse, directory] = await Promise.all([
  investigate(assignments, originals),
  checkOperators(),
  fetchLivePulseFeed({}, { refresh: true, window: "30d" }).catch(() => null),
  discoverOperator(day).catch(e => ({claims: [], review: [], failures: [String(e)]})),
]);
save("search", searches);
save("operators", operators);
save("pulse", pulse);
save("directory", directory);
const web = webWater(originals, day);
save("web-water", web);
const file = Bun.file(dir + "/benchmarks.json");
const benchmarks = process.env.DISCOVERY_RESULT && await file.exists() ? await file.json() : undefined;
const discovery: {claims: Finding[]; review: Ambiguity[]; failures: string[]} = process.env.DISCOVERY_RESULT === "success"
  ? await Bun.file(dir + "/discovery.json").json() : { claims: [], review: [], failures: ["Public datasets unavailable"] };

const ratings = operators.flatMap(o => o.value == null ? [] : [{ id: o.id, url: o.url, scope: o.scope, value: o.value }]);
const unusual = operators.flatMap(o => o.value != null && Math.abs(o.value / o.baseline - 1) > 0.25 ?
  [{ id: o.id, url: o.url, reason: "The operator rating differs by more than 25% from the published baseline" }] : []);
const candidates = [...discovery.claims, ...web.claims, ...directory.claims, ...bulk.claims];
const newIssues = bulk.review.filter(r => !discovery.review.some(issue => issue.id === r.id && issue.url === r.url && !r.asOf));
const { findings, review, changes, rejected } = publish(day, prior, candidates,
  [...discovery.review, ...web.review, ...directory.review, ...unusual, ...newIssues]);
const after = inventory(findings);
audit(dir, before, after, bulk, review, changes);
const addWater = after.filter((s,i) => !hasWaterFigure(before[i]) && hasWaterFigure(s));
const addPower = after.filter((s,i) => !hasPowerFigure(before[i]) && hasPowerFigure(s));
const pages = searches.flatMap(s => s.pages);
const counts = {
  ...bulk.counts,
  gapSearches: plan.gaps.length,
  benchmarks: benchmarks?.checked.length ?? 0,
  benchmarkCandidates: benchmarks?.candidates.length ?? 0,
  benchmarkFailures: benchmarks?.failures.length ?? 1,
  discoveryFailures: discovery.failures.length + directory.failures.length,
  verified: candidates.length - rejected, rejected, published: changes.length, review: review.length,
  addedWater: addWater.length, addedPower: addPower.length,
  addedWaterProjections: addWater.filter(s => s.waterProjection).length,
  water: after.filter(hasWaterFigure).length, power: after.filter(hasPowerFigure).length,
  both: after.filter(s => hasWaterFigure(s) && hasPowerFigure(s)).length,
  assigned: assignments.length,
  searched: searches.filter(s => !s.error).length,
  documents: new Set(pages.filter(p => p.excerpts).map(p => p.url)).size,
  withFigures: new Set(pages.filter(p => p.excerpts?.length).map(p => p.url)).size,
  inventory: operators.length, matched: ratings.length,
  differences: operators.filter(o => o.value != null && o.value !== o.baseline).length,
  filings: pulse?.items.length ?? 0,
  liveFeeds: Object.values(pulse?.streamStatus ?? {}).filter(status => status === "live").length,
};
const summary = [
  "## Cloudpost · " + day,
  `Checked ${counts.bulkChecked} of ${counts.bulkTargets} water gaps against ${counts.bulkSources} bulk sources. Compared ${counts.bulkRows} records. Found ${counts.bulkNewSources} new catalog datasets.`,
  `Published ${counts.published} findings. Added water for ${counts.addedWater} sites (including ${counts.addedWaterProjections} projections) and electricity for ${counts.addedPower}. ${counts.review} cases need review.`,
  `Electricity now covers ${counts.power} sites, water ${counts.water} and both ${counts.both}.`,
  `Checked ${counts.searched} of ${counts.assigned} searches, including ${counts.gapSearches} targeted gaps. Read ${counts.documents} documents and found quantities on ${counts.withFigures}.`,
  `Rechecked ${counts.benchmarks} annual figures and ${counts.matched} operator ratings. Found ${counts.filings} leads across ${counts.liveFeeds} live feeds.`,
  `Source failures ${counts.discoveryFailures + counts.benchmarkFailures + counts.bulkFailures} · Invalid results ${counts.rejected}. See the artifact for citations and retries.`,
].join("\n\n") + "\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
save("changes", changes);
save("review", review);
if (!counts.matched && !counts.documents && !counts.benchmarks && !counts.verified) throw new Error("No sources available");
if (counts.bulkFailures || counts.benchmarkFailures || counts.discoveryFailures || counts.rejected ||
    counts.matched < counts.inventory || counts.searched < counts.assigned || counts.liveFeeds < 3)
  console.warn("::warning::Some sources failed. Retaining prior findings and publishing verified results.");
save("latest", { day, run: process.env.GITHUB_RUN_ID ?? "local", counts, ratings, findings, review, catalog:bulk.remembered });
