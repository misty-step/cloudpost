import { mkdirSync, writeFileSync } from "node:fs";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import { applyFindings, publish, type Ambiguity, type Finding } from "../src/data/publication.ts";
import { recordToIndexItem } from "../src/data/recordToIndexItem.ts";
import { hasWaterFigure } from "../src/shared/fleet.ts";
import type { FacilityIndexItem } from "../src/shared/types.ts";
import { validateFacilities, validateFacilityIndex } from "../src/shared/validate.ts";
import { investigate, type Original } from "./search.ts";

type Dataset = {url:string; title:string; rows:number; method:string; mapping:unknown};
export interface Program { url:string; version:number }
type Trial = {url:string; mode:string; passed:boolean; examples:number; heldOut:number; negative:number};
interface Bulk {
  programs?:Program[]; tests?:Trial[]; rejected?:{url:string;reason:string}[];
  claims: Finding[]; review: Ambiguity[]; failures: string[]; sources: Dataset[];
  matches: Record<string,string>; checked: Record<string,{address:boolean;outlines:number;candidates:number}>;
  scanned: number; unsupported:string[];
}
const queries = [
  "Open municipal annual energy and water benchmarking datasets, all water sources kgal data center building address Socrata",
  "site:data.cityofnewyork.us data center water use annual Local Law 84 disclosure dataset",
  "site:gov Water Use (All Water Sources) energy disclosure annual building data center downloadable csv",
  "site:gov water utility facility-level annual gallons withdrawals data centers public water use database",
  "data centers annual water consumption and withdrawal by location operator sustainability table site data Excel csv",
  "data center bills by service address monthly gallons public record FOIA CSV",
];
export function inventory(findings: Finding[]) {
  const records = applyFindings(findings);
  const index = ALL_INDEX_ITEMS.map(base => {
    const site = records.get(base.id);
    return site ? recordToIndexItem(site) : base;
  });
  const validation = [validateFacilities([...records.values()]), validateFacilityIndex(index)];
  for (const v of validation) if (!v.valid && records.size) throw new Error(v.errors.join("\n"));
  return index;
}

function save(dir:string, file:string, value:unknown) {
  writeFileSync(dir + "/" + file + ".json", JSON.stringify(value,null,2) + "\n");
}

export async function backfill(before: FacilityIndexItem[], previous: string[], dir:string, prior: Finding[] = [],
  programs:Program[] = [], siteLinks:string[] = []) {
  const targets = before.filter(s => !hasWaterFigure(s));
  if (targets.length + before.filter(hasWaterFigure).length !== ALL_INDEX_ITEMS.length ||
      new Set(targets.map(s => s.id)).size !== targets.length) throw new Error("Incomplete inventory");
  const top = new Map<string,number>();
  for (const site of targets) top.set(site.state,(top.get(site.state) ?? 0)+1);
  const states = [...top.keys()].sort();
  const start = Math.floor(Date.now()/86400000) * 4;
  const rotation = Array.from({length:Math.min(4,states.length)}, (_,i) => states[(start+i)%states.length]);
  const jobs = [...queries,...rotation.map(s => `${s} state open data building water use withdrawal annual facilities FOIA data centers dataset`)];
  const originals = new Map<string, Original[]>();
  const search = await investigate(jobs.map((query,i) => ({id: "bulk-" + i, query})), originals,
    "Find public, downloadable datasets with annual water quantities for many buildings or facilities. Prioritize original government data portals, reporting tables and utility ledgers with addresses, property IDs, units and years.");
  // A landing page may point to a portal release that never appears in search.
  // Only validated host and dataset IDs are used to rebuild the request in Python.
  const linked = [...originals.values()].flat().flatMap(o => o.body.match(/https:\/\/[^\s<>"()]+/g) ?? []);
  const links = [...new Set([...previous,...siteLinks,...search.flatMap(r => r.hits.map(h => h.url)),...linked.filter(url=>
    url.length < 500 && /\/[a-z0-9]{4}-[a-z0-9]{4}\b/.test(url))])];
  save(dir, "bulk-search", search);
  // Revisit every prior bulk finding for revisions without counting it as a gap.
  const watchIds = new Set(prior.filter(f => f.method.startsWith("bulk_")).map(f => f.id));
  const watched = ALL_INDEX_ITEMS.filter(s => watchIds.has(s.id) && !hasWaterFigure(s));
  save(dir, "bulk-plan", { targets, watched, links, programs });
  const proc = Bun.spawn([process.env.METRICS_PYTHON || "python3","scripts/backfill.py",dir], {
    stdout:"inherit",stderr:"inherit",
  });
  if (await proc.exited) throw new Error("Bulk ingestion failed");
  const result = await Bun.file(dir+"/bulk-results.json").json() as Bulk;
  for (const job of search) if (job.error) result.failures.push("Bulk search " + job.id + " — " + job.error);
  const checked = Object.keys(result.checked);
  if (checked.length !== targets.length || !targets.every(s => Object.hasOwn(result.checked,s.id))) {
    result.checked = {};
    result.failures.push("Catalog comparison did not account for every missing site");
  }
  const catalog = result.sources.filter(s => s.method === "bulk_catalog");
  const remembered = [...new Set([...catalog.map(s => s.url),...previous])].slice(0,100);
  const trials = result.tests ?? [];
  save(dir, "adapters", { programs:result.programs, tests:trials, rejected:result.rejected });
  // Preserve previously tested recipes across outages. Replay still requires regeneration and tests.
  const recipes = [...new Map([...programs,...result.programs ?? []].map(p=>[p.url,p])).values()].slice(-80);
  const counts = {
    writtenAdapters:trials.filter(t=>t.passed && t.mode==="generated").length,
    reusedAdapters:trials.filter(t=>t.passed && t.mode==="replayed").length,
    adapterChecks:trials.reduce((n,t)=>n+t.heldOut+t.negative+t.examples,0),
    unsupportedAdapters:result.rejected?.length ?? 0,
    bulkTargets:targets.length, bulkRechecked:watched.length, bulkChecked:Object.keys(result.checked).length,
    bulkSearches:search.filter(r=>!r.error).length, bulkCatalogEntries:result.scanned,
    bulkSources:new Set(result.sources.map(s=>s.url)).size,
    bulkNewSources:catalog.filter(s=>!previous.includes(s.url)).length,
    bulkRows:result.sources.reduce((n,s)=>n+s.rows,0), bulkFailures:result.failures.length,
  };
  save(dir, "bulk-sources", { counts, sources:result.sources, unavailable:result.failures, unsupported:result.unsupported });
  return {...result, counts, remembered, recipes};
}

export function audit(dir:string, before:FacilityIndexItem[], after:FacilityIndexItem[], bulk:Bulk, review:Ambiguity[], changes:Finding[], dryRun = false) {
  const final = new Map(after.map(s => [s.id,s]));
  const audit = before.filter(s => !hasWaterFigure(s)).map(site => {
    const {id} = site;
    const checked = bulk.checked[id];
    const added = hasWaterFigure(final.get(id)!);
    const finding = changes.find(c=>c.id===id && c.metric.includes("Water"));
    const conflict = review.find(r=>r.id===id && !r.url.includes("digitalrealty.com") && !r.url.includes("databank.com"));
    const outcome = added ? (dryRun ? "verified" : "published") : conflict ? "ambiguous" : !checked ? "incomplete" : "unresolved";
    const note = finding?.basis ?? conflict?.reason ?? bulk.matches[id] ?? (!checked ? "Catalog comparison failed."
      : !checked.address && !checked.outlines ? "Only a point or name available. No verified site match."
      : "No attributable water quantity found in the checked sources.");
    return {id, name:site.name,state:site.state,checked:!!checked, catalogCandidates:checked?.candidates ?? 0,
      outcome, note, source:finding?.source.url ?? conflict?.url ?? ""};
  });
  save(dir,"backfill",audit);
  const csv = (v:unknown) => '"' + String(v).replace(/^[=+@-]/,"'$&").replaceAll('"','""') + '"';
  if (audit.length) writeFileSync(dir+"/backfill.csv", [Object.keys(audit[0]).join(","),
    ...audit.map(row=>Object.values(row).map(csv).join(","))].join("\n")+"\n");
}

if (import.meta.main) {
  const dir = "out/backfill";
  mkdirSync(dir, {recursive:true});
  const response = await fetch("https://raw.githubusercontent.com/misty-step/cloudpost/codex/nightly-evidence/latest.json",
    {redirect:"error",signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw new Error("Prior receipt HTTP " + response.status);
  const prior = await response.json() as {day:string; findings:Finding[]; catalog?:string[];programs?:Program[]};
  const before = inventory(prior.findings);
  const result = await backfill(before, prior.catalog ?? [],dir,prior.findings,prior.programs);
  const merged = publish(new Date().toISOString().slice(0,10), prior.findings, result.claims,result.review);
  audit(dir,before,inventory(merged.findings),result,merged.review,merged.changes,true);
  console.log({...result.counts,verified:merged.changes.length,rejected:merged.rejected,ambiguous:merged.review.length});
  if (result.counts.bulkChecked !== result.counts.bulkTargets || merged.rejected) process.exitCode=1;
}
