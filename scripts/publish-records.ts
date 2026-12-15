import { mkdir } from "node:fs/promises";
import { buildIndex } from "./record-index.ts";
import { validateBook, validEntry } from "../src/shared/records.ts";
import { decodeStories } from "../src/shared/edition.ts";
import { decodeLocal } from "../src/worker/local.ts";
import { communityReport } from "../src/worker/impact.ts";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import { localArea } from "../src/shared/query.ts";
import type { EvidenceEntry, FacilityRecord } from "../src/shared/types.ts";
import saved from "./checked-sources.json";
import sample from "../docs/pilot.json";

const read=(name:string)=>Bun.file(name+".json").json();
const run=process.env.GITHUB_RUN_ID;
if(!run || !/^\d+$/.test(run)) throw Error("Missing cloud publication ID");
const day=new Date().toISOString().slice(0,10);
const local=decodeLocal(await read("local"));
const annual=communityReport(await read("annual"));
const stories=decodeStories(await read("stories"));
const baseline=decodeStories(await read("baseline"));
if(baseline?.run!=="49455866737" || baseline.commitments.length!==99 ||
    baseline.commitments.some(c=>c.evidence.some(r=>r.kind==="observed"))) throw Error("Unexpected pilot baseline");
const sites:FacilityRecord[]=(await read("atlas")).facilities;
const ids=new Map(ALL_INDEX_ITEMS.map(s=>[s.id,s.state]));
if(!local || !annual.refreshed || !stories?.run || sites.length!==ids.size || sites.some(s=>ids.get(s.id)!==s.state || !ids.delete(s.id))) throw Error("Incomplete base editions");
const {records,tracked,points,unused}=buildIndex({...annual,local},sites,stories);
const old=await Bun.file("prior.json").exists() ? validateBook(await read("prior")) : null;
if (old && day<old.day) throw Error("Record publication date moved backwards");
const acquisitions:Record<string,{count:number;kept:number;added:number;revised:number}>={};
const fresh:EvidenceEntry[]=[];
for(const input of ["awards","sources"]){
  const incoming:EvidenceEntry[]=await read(input);
  if (!Array.isArray(incoming) || !incoming.length || incoming.length>10000) throw Error("Invalid "+input);
  const before=new Map(old?.records.filter(r=>!r.id.startsWith("track-") && (input==="awards"?r.collection==="awards":r.collection==="sources")).map(r=>[r.id,r]));
  if(input==="sources") for(const r of saved as EvidenceEntry[]) {
    if(!r.checked || r.checked>day || !validEntry(r) || r.outcome || r.pilot || r.kind!=="plan") throw Error("Invalid saved plan");
    if(!before.has(r.id)) before.set(r.id,r);
  }
  const counts=acquisitions[input]={count:incoming.length,kept:0,added:0,revised:0};
  for(const r of incoming){
    if(!validEntry(r)||r.id.startsWith("track-") || (input==="sources" && (r.pilot || r.outcome))) throw Error("Invalid "+input+" row "+r.id);
    const last=before.get(r.id);
    const content=(v:EvidenceEntry)=>JSON.stringify({...v,checked:undefined,collection:undefined});
    if(!last) counts.added++;
    else if(content(r)!==content(last)) {
      if(last.place!==r.place || last.topic!==r.topic || last.deal!==r.deal || last.pilot!==r.pilot ||
        last.date>r.date || (last.outcome && !r.outcome)) throw Error("Incompatible revision "+r.id);
      counts.revised++;
    }
    before.delete(r.id);
    fresh.push({...r,collection:input==="awards"?"awards":"sources",checked:day});
  }
  // Missing pages keep their last successful retrieval date. A reader can
  // distinguish a carried observation from a new sighting of that evidence.
  counts.kept=before.size;
  fresh.push(...before.values());
}
const book=validateBook({day,run,records:[...fresh,...tracked]});
const archive=validateBook({day,run,records:[...fresh,...records]});
const norm=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,"");
const projects=sample.projects.map(([state,award,actor],i)=>{
  const rows=fresh.filter(r=>r.pilot===i+1);
  const terms=rows.filter(r=>r.stage==="contracted");
  if(!terms.length || terms.some(r=>!(r.place===state || localArea(r.place)?.state===state) ||
    !norm(r.project+" "+r.locator+" "+r.source).includes(norm(actor)) ||
    !(state==="IA"?[award]:award.split(" ")).every(term=>norm([r.project,r.locator,r.date,r.text].join(" ")).includes(norm(term))))) {
    throw Error("Pilot identity mismatch at "+(i+1));
  }
  const answers=rows.filter(r=>r.outcome);
  return {pilot:i+1,state,award,actor,status:answers[0]?.outcome??(rows.some(r=>r.stage==="progress")?"progress":"open"),
    records:rows.map(r=>r.id),evidence:rows.filter(r=>r.stage).map(r=>({id:r.id,date:r.date,due:r.due,limit:r.limit,stage:r.stage,value:r.value,unit:r.unit,topic:r.topic,source:r.source,url:r.url,locator:r.locator}))};
});
const resolved=projects.filter(p=>["met","missed"].includes(p.status)).length;
const summary={day,run,
  comparison:{run:baseline.run,questions:baseline.commitments.length,independentOutcomes:0,
    newOutcomes:resolved,threshold:3,paidSearchRequestsForAwards:0,requiredReports:4,
    repeatVerified:!!old && acquisitions.awards.kept===0 && projects.every(p=>p.evidence.every(e=>old.records.some(
      r=>r.id===e.id && e.value===r.value && r.unit===e.unit && r.url===e.url)))},
  local:local.day,annual:annual.refreshed,storyRun:stories.run,acquisitions,
  records:archive.records.length,observations:points.length,sources:new Set([...archive.records,...points].map(r=>r.url)).size,
  places:new Set(archive.records.map(r=>r.place)).size,accounts:archive.records.filter(r=>r.kind==="account").length,
  media:Object.fromEntries([...new Set(archive.records.map(r=>r.medium))].map(m=>[m,archive.records.filter(r=>r.medium===m).length])),
  unindexed:unused,determinations:resolved,sample:projects.length};
await mkdir("publication",{recursive:true});
for(const [file,obj] of Object.entries({book,archive,pilot:{...summary,...sample,projects}}))
  await Bun.write("publication/"+file+".json",JSON.stringify(obj)+"\n");
await Bun.write("series.json",JSON.stringify(points));
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY) await Bun.write(process.env.GITHUB_STEP_SUMMARY,
  "## Evidence publication\n\n"+resolved+" of "+projects.length+" pilot awards have recorded outcomes.\n\n"+
  projects.map(p=>"- "+p.state+" · "+p.actor+" · "+p.award+" · "+p.status).join("\n")+"\n\n    "+JSON.stringify(summary));
