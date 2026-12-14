import { mkdirSync, writeFileSync } from "node:fs";
import { ALL_FOOTPRINTS } from "../src/data/index.ts";
import type { FacilityIndexItem } from "../src/shared/types.ts";
import details from "../src/data/registry-details.json" with { type: "json" };
import { hasWaterFigure } from "../src/shared/fleet.ts";
import { STATE_NAMES } from "../src/shared/query.ts";
import { inventory } from "./backfill.ts";
import { investigate, type Original } from "./search.ts";

const registry = details as Record<string, {streetAddress?:string; zipcode?:string; website?:string;
  registryMetadata?:{epaRegistryId?:string;peeringDbFacId?:number}}>;
const labels = new Map<string, Set<string>>();
for (const { properties: f } of ALL_FOOTPRINTS.features) {
  if (!labels.has(f.facilityId)) labels.set(f.facilityId, new Set());
  if (f.label) labels.get(f.facilityId)!.add(f.label);
}
const generic = /^(?:registry colocation|undisclosed|unknown|data center facility —|unnamed)/i;
const objective = "Find original water records for this exact US data center. Read water bills, water withdrawal and consumption reports, municipal hearing exhibits, operator reports, filings or permit limits. Prefer annual gallons or gallons per day with address, year and operator. Avoid industry averages.";

export type AddressHints = Record<string, string>;

export function queryFor(site: FacilityIndexItem, second = false, hints?: AddressHints) {
  const {id,city,county,state,coordinates:[lon,lat]}=site;
  const info=registry[id];
  const hint=hints?.[id];
  const localAddress = state==="VA" && county==="Loudoun County" && typeof hint === "string" &&
    /^\d{1,6} [A-Z0-9 .'-]{3,70}$/.test(hint) ? hint : "";
  const street=info?.streetAddress?.trim() || localAddress;
  const names=[...new Set([site.name,...(labels.get(id) ?? []),site.operator]
    .filter(v=>v && !generic.test(v)))].slice(0,3);
  const local = [street,city,county,STATE_NAMES[state],info?.zipcode].filter(Boolean);
  const place = [...new Set(local)].join(" ");
  const ref = info?.registryMetadata?.epaRegistryId;
  const point = lat.toFixed(5)+", "+lon.toFixed(5);
  const identifier = street || (names.length && !second) ? "" : ref ? "EPA "+ref : point;
  return [names.join(" ").slice(0,146),place,identifier,"data center",
    second ? "public utility water service demand gallons per day site plan permit" :
      "water use gallons annual consumption withdrawals utility records"].filter(Boolean).join(" ");
}

export function assignments(index: FacilityIndexItem[], hints?:AddressHints) {
  const missing=index.filter(s=>!hasWaterFigure(s));
  const tasks=missing.map(site=>({id:site.id, query:queryFor(site,false,hints)}));
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for(const {query} of tasks) {
    if(seen.has(query)) repeated.add(query);
    seen.add(query);
  }
  for(const [i,task] of tasks.entries()) if(repeated.has(task.query)) {
    const s=missing[i], info=registry[task.id]?.registryMetadata;
    task.query += " near " + s.coordinates.slice().reverse().join(", ");
    if(info?.peeringDbFacId) task.query += " PeeringDB " + info.peeringDbFacId;
    if(info?.epaRegistryId) task.query += " EPA " + info.epaRegistryId;
  }
  if(new Set(tasks.map(t=>t.id)).size!==tasks.length) throw new Error("Duplicate site ID");
  return tasks;
}

type SweepSearch = Awaited<ReturnType<typeof investigate>>[number] & {provider?:"web"};
export type CaseFile = {id:string; searches:SweepSearch[]; documents:Original[]};

export async function examine(tasks: {id:string;query:string}[], index:FacilityIndexItem[], hints?:AddressHints) {
  const docs=new Map<string,Original[]>();
  const rows=await investigate(tasks,docs,objective,true);
  const rerun=rows.filter(r=>!docs.get(r.id)?.length).map(r=>({
    id:r.id,query:queryFor(index.find(s=>s.id===r.id)!,true,hints),
  }));
  const again=rerun.length ? await investigate(rerun,docs,objective,true) : [];
  return rows.map(r=>({
    id:r.id, searches:[r,...again.filter(a=>a.id===r.id)], documents:docs.get(r.id)??[],
  }));
}

if(import.meta.main){
  const [receipt,number,count]=process.argv.slice(2);
  const part=Number(number), total=Number(count);
  if(!Number.isInteger(part)||!Number.isInteger(total)||part<0||part>=total||total>32) throw Error("Invalid partition");
  const prior=await Bun.file(receipt).json();
  const index=inventory(prior.findings);
  const jobs=assignments(index,prior.searchAddresses).filter((_,i)=>i%total===part);
  const cases:CaseFile[]=[];
  const path="out/sweep/part-"+part+".json";
  mkdirSync("out/sweep",{recursive:true});
  const write=()=>writeFileSync(path,JSON.stringify({run:prior.run,part,total,assigned:jobs.map(j=>j.id),cases}));
  write();
  for(let i=0;i<jobs.length;i+=10){
    cases.push(...await examine(jobs.slice(i,i+10), index, prior.searchAddresses));
    write();
    console.log("Partition",part,"processed",cases.length,"of",jobs.length,"sites with original documents",cases.filter(c=>c.documents.length).length);
  }
}
