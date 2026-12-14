import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { FLEET_SUMMARY } from "../src/data/index.ts";
import { STATE_NAMES } from "../src/shared/query.ts";
import { fetchLivePulseFeed } from "../src/worker/pulse.ts";
import { worklist } from "./research.ts";
import { investigate } from "./search.ts";
import { checkOperators } from "./operators.ts";

const day = new Date().toISOString().slice(0, 10);
const plan = worklist(day);
const assignments = [
  ...plan.sites.map(({ id, query }) => ({ id, query })),
  ...plan.gaps,
  ...plan.discover.map(state => ({ id: "state-" + state,
    query: `Recent data center proposals, approvals, cancellations and water utility hearings in ${STATE_NAMES[state]}, United States` })),
];
const dir = "out/research";
mkdirSync(dir, { recursive: true });
function save(name: string, value: unknown) {
  writeFileSync(dir + "/" + name + ".json", JSON.stringify(value, null, 2) + "\n");
}
save("worklist", plan);
const [searches, operators, pulse] = await Promise.all([
  investigate(assignments),
  checkOperators(),
  fetchLivePulseFeed({}, { refresh: true, window: "30d" }).catch(() => null),
]);
save("search", searches);
save("operators", operators);
save("pulse", pulse);
const file = Bun.file(dir + "/benchmarks.json");
const benchmarks = process.env.BENCHMARK_RESULT && await file.exists() ? await file.json() : undefined;
const counts = {
  gapSearches: plan.gaps.length,
  benchmarks: benchmarks?.checked.length ?? 0,
  benchmarkCandidates: benchmarks?.candidates.length ?? 0,
  benchmarkFailures: benchmarks?.failures.length ?? Number(process.env.BENCHMARK_RESULT === "failure"),
  assigned: assignments.length,
  searched: searches.filter(s => !s.error).length,
  documents: new Set(searches.flatMap(s => s.document?.excerpts ? [s.document.url] : [])).size,
  withFigures: new Set(searches.flatMap(s => s.document?.excerpts?.length ? [s.document.url] : [])).size,
  inventory: operators.length,
  matched: operators.filter(o => o.value != null).length,
  differences: operators.filter(o => o.value != null && o.value !== o.baseline).length,
  filings: pulse?.items.length ?? 0,
  liveFeeds: Object.values(pulse?.streamStatus ?? {}).filter(status => status === "live").length,
};
const summary = [
  "## Cloudpost · " + day,
  `Checked ${counts.searched} of ${counts.assigned} searches. Covered ${plan.sites.length} scheduled sites, ${plan.discover.length} states and ${plan.gaps.length} targeted gaps.`,
  `Rechecked ${counts.benchmarks} building reports. Found ${counts.benchmarkCandidates} candidates and ${counts.benchmarkFailures} failures.`,
  `Read ${counts.documents} original pages. Found quantities on ${counts.withFigures}. All web matches require review.`,
  `Matched ${counts.matched} of ${counts.inventory} operator records. Found ${counts.differences} differences.`,
  `Found ${counts.filings} filing and registry leads across ${counts.liveFeeds} live feeds.`,
  `Bundled electricity coverage is ${FLEET_SUMMARY.powerFacilityCount}, water ${FLEET_SUMMARY.disclosedWaterFacilityCount} and both ${FLEET_SUMMARY.bothFacilityCount}.`,
  "See the research artifact for source URLs, evidence, skipped records and errors.",
].join("\n\n") + "\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
// The only public output is a receipt and typed observations. No retrieved text,
// estimates, new site matches, URLs supplied by search or executable material.
const ratings = operators.flatMap(o => o.value == null ? [] : [{ id: o.id, url: o.url, scope: o.scope, value: o.value }]);
save("latest", { day, run: process.env.GITHUB_RUN_ID ?? "local", counts, ratings });
if (counts.benchmarkFailures) console.warn("::warning::Some annual benchmarks were unavailable. Inspect benchmarks.json and the benchmark step.");
if (counts.matched < counts.inventory) console.warn("::warning::Unmatched operator records. Inspect operators.json.");
if (counts.matched < counts.inventory * 0.75 || !counts.documents || counts.searched < counts.assigned * 0.8 || !counts.liveFeeds) {
  throw new Error("Research incomplete. Inspect the saved results before relying on this run.");
}
