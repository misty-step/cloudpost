import { mkdir } from "node:fs/promises";
import { buildEdition, decodeStories, summarizeEdition } from "../src/shared/edition.ts";
import { communityReport } from "../src/worker/impact.ts";
import { decodeLocal } from "../src/worker/local.ts";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import type { FacilityRecord } from "../src/shared/types.ts";

// Inputs come only from Cloudpost's approved data branches and public API.
// No search-result URL is fetched or evaluated by the publisher.
const run = process.env.GITHUB_RUN_ID;
if (!run || !/^\d+$/.test(run)) throw new Error("Expected a cloud workflow run");
const local = decodeLocal(await Bun.file("local.json").json());
const annual = communityReport(await Bun.file("annual.json").json());
if (!local || !annual.refreshed) throw new Error("No valid local or annual edition");
const records = (await Bun.file("atlas.json").json()).facilities as FacilityRecord[];
const sites = new Map(ALL_INDEX_ITEMS.map(s=>[s.id,s]));
if (records.length !== sites.size || records.some(s=>sites.get(s.id)?.state!==s.state ||
    !Array.isArray(s.sources) || !sites.delete(s.id))) throw new Error("Site index mismatch");
const next = buildEdition({...annual,local},records,run);
const previousFile = Bun.file("previous.json");
const previous = await previousFile.exists() ? decodeStories(await previousFile.json()) : null;
if (previous && (next.day < previous.day || local.day < (previous.localDay ?? "") ||
    annual.refreshed < (previous.annualDay ?? ""))) throw new Error("Evidence dates moved backwards");
const summary = summarizeEdition(next);
const pending = next.places.filter(place => {
  const web = local.coverage[place].search?.web;
  return !web || !["found","no-match"].includes(web);
});
const before = new Map(previous?.stories.map(s=>[s.id,JSON.stringify(s)]));
const changed = next.stories.filter(s=>before.get(s.id)!==JSON.stringify(s)).map(s=>s.id);
const report = {run, day:next.day, localDay:next.localDay, annualDay:next.annualDay, ...summary,
  pendingWeb:pending.length, newOrChanged:changed.length};
console.log(JSON.stringify(report,null,2));
await mkdir("edition", {recursive:true});
await Bun.write("edition/latest.json", JSON.stringify(next)+"\n");
await Bun.write("edition/coverage.json", JSON.stringify({...report,pending,changed},null,2)+"\n");
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = Object.entries(report).map(([key,value])=>"| "+key+" | "+value+" |").join("\n");
  await Bun.write(process.env.GITHUB_STEP_SUMMARY,"## Field notes\n\n| Measure | Result |\n|---|---:|\n"+rows+"\n");
}
