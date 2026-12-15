import { createHash } from "node:crypto";
import type { EvidenceEntry, FacilityRecord, FacilitySource, ImpactResponse, Medium, RecordKind, StoryEdition } from "../src/shared/types.ts";
import { communities } from "../src/shared/query.ts";
import { validEntry } from "../src/shared/records.ts";

const key=(...parts:unknown[])=>createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0,20);
const kinds:Record<string,Medium>={registry_census:"registry",operator_disclosure:"company",public_reporting:"news",utility_iso_record:"utility"};
function medium(url:string,source:string):Medium {
  const host=new URL(url).hostname;
  if(host.endsWith(".gov")) return "government";
  if(host.includes("peeringdb")) return "registry";
  if(/^(Meta|Google|Microsoft|Amazon|Compass)/.test(source)||/atmeta\.com|datacenters\.google/.test(host)) return "company";
  if(/utility|water works|authority|service board/i.test(source)) return "utility";
  if(/news|insider|times|tribune/i.test(source)) return "news";
  return "research";
}
const clean=(s:string)=>s.replace(/\s+/g," ").trim();
export function buildIndex(impact:ImpactResponse,sites:FacilityRecord[],edition:StoryEdition) {
  const records:EvidenceEntry[]=[], tracked:EvidenceEntry[]=[];
  const points:{id:string;period:string;value:number;url:string}[]=[];
  const unused:Record<string,number>={};
  const seen=new Set<string>();
  function add(row:EvidenceEntry){
    if(!validEntry(row)){
      const group=row.id.split("-")[0];
      unused[group]=(unused[group]??0)+1;
      return;
    }
    if(seen.has(row.id)) return;
    seen.add(row.id);
    records.push(row);
  }
  const locations=new Map<string,string>();
  for(const [place,g] of Object.entries(communities)) if(g.fips.length===5) for(const site of g.sites) locations.set(site,place);

  for(const c of edition.commitments){
    const deal="track-"+key(c.place,c.site,c.project,c.question,c.evidence[0].url,c.evidence[0].date);
    c.evidence.forEach((r,i)=>{
      const row:EvidenceEntry={id:i?deal+"-"+key(r.date,r.kind,r.url,r.text):deal,
        deal, ...(r.kind==="plan"?{stage:"projected" as const}:r.kind==="reported"?{stage:"progress" as const}:{}),
        place:c.place, ...(c.site?{site:c.site}:{}), project:c.project,
        topic:c.topic==="development"?"buildings":c.topic,kind:r.kind,medium:medium(r.url,r.source),
        date:r.date,title:c.question,text:r.text,limit:c.next,value:null,unit:null,
        source:r.source,url:r.url,locator:c.project+" · "+r.date};
      add(row);
      tracked.push(row);
    });
  }
  for(const r of impact.local?.records??[]){
    const kind:RecordKind=r.kind==="projection"?"plan":r.kind==="registry"||r.kind==="tariff"?"context":
      r.kind==="reference"?"policy":r.kind==="estimate"?"reported":r.kind;
    add({id:"local-"+key(r.place,r.title,r.date,r.url,r.topic,r.site,r.kind,r.unit),
      place:r.place,project:r.title,site:r.site,topic:r.topic,kind,checked:r.checked,medium:medium(r.url,r.source),
      title:r.title,date:r.date,text:r.text,
      limit:r.kind==="registry"?"A directory date cannot establish an opening.":kind==="plan"?"A proposal can change before delivery.":
        r.kind==="tariff"?"Service areas can cross county boundaries.":r.kind==="reference"?"A mention alone cannot establish local exposure.":"This finding covers the named source and reporting period.",
      value:r.value??null,unit:r.unit??null,source:r.source,url:r.url,locator:r.kind+" · "+r.date});
  }
  for(const s of impact.series) {
    const sorted=[...s.points].sort((a,b)=>a.period.localeCompare(b.period));
    const last=sorted.at(-1);
    if(!last) continue;
    const url=last.url??s.url;
    const id="series-"+key(s.place,s.id);
    const context=s.id.startsWith("industry-")||s.id.startsWith("residential-");
    add({id,place:s.place,project:s.scope,title:s.label,topic:s.topic,kind:s.kind==="projection"?"plan":
      s.kind==="estimate"?"reported":context||s.kind==="tariff"?"context":"observed",medium:medium(url,s.source),
      date:last.period.replace(/^FY /,""),text:s.label+" · "+last.period+" · "+last.value.toLocaleString("en-US",{maximumFractionDigits:6})+" "+s.unit,
      limit:s.note,value:last.value,unit:s.unit,source:s.source,url,locator:s.id+" · "+last.period});
    if(seen.has(id)) for(const p of sorted) points.push({id,period:p.period,value:p.value,url:p.url??s.url});
  }
  const names=new Map(sites.map(s=>[s.id,s.name]));
  for(const r of impact.milestones) {
    const place=locations.get(r.site);
    if(!place) continue;
    const project=names.get(r.site)!;
    add({id:"event-"+key(r.site,r.date,r.url,r.event,r.topic,r.text),place,project,site:r.site,
      topic:r.topic==="development"?"buildings":r.topic,kind:r.kind,medium:medium(r.url,r.source),
      date:r.date,title:project+" · "+r.event,text:r.text,limit:"This source documents one milestone. Later phases may differ.",
      value:null,unit:null,source:r.source,url:r.url,locator:r.date+" · "+r.event});
  }
  for(const f of sites){
    const place=locations.get(f.id);
    const base={place:place??f.state,project:f.name,...(place?{site:f.id}:{}),value:null,unit:null};
    const ref=(s:FacilitySource)=>({source:clean(s.publisher),url:s.url,medium:kinds[s.kind]??"government" as Medium,
      locator:clean(s.title),date:s.date});
    for(const s of f.sources){
      add({...base,...ref(s),id:"source-"+key(f.id,s.id,s.url),topic:"buildings",kind:"context",
        title:clean(s.title),text:clean(f.name+" · "+f.city+", "+f.state),
        limit:"Index reference. The date belongs to the source, not necessarily the project."});
    }
    for(const [side,claims] of Object.entries(f.perspectives)){
      for(const c of claims){
        const source=f.sources.find(s=>s.id===c.sourceId);
        if(!source) continue;
        add({...base,...ref(source),id:"voice-"+key(f.id,side,c.sourceId,c.claim),topic:"community",
          kind:"account",title:clean(c.claim),text:clean(c.evidence),
          limit:"A perspective from the project record. Check the original for attribution and scope."});
      }
    }
    for(const [label,metric,water] of [
      ["Operating capacity",f.power.operationalMw,false],["Planned capacity",f.power.totalPlannedMw,false],
      ["Rated capacity",f.power.ratedMw,false],["Annual electricity",f.power.annualElectricityMwh,false],
      ["Daily water",f.waterAndCooling.peakOrAvgWaterMgd,true],["Annual water",f.waterAndCooling.annualWaterMgy,true]
    ] as const) {
      if(metric?.value==null) continue;
      const source=f.sources.find(s=>s.id===metric.sourceId);
      if(!source) continue;
      const plan=label==="Planned capacity"||metric.projection||/\b(projected|proposed|planned|forecast|expected|potential)\b/i.test(metric.basis);
      add({...base,...ref(source),id:"metric-"+key(f.id,label,metric.asOf,metric.sourceId),
        topic:water?"water":"electricity",kind:plan?"plan":metric.epistemic==="measured"?"observed":"reported",
        date:metric.asOf,title:label+" · "+metric.epistemic,text:clean(metric.basis),unit:metric.unit,value:metric.value,
        limit:plan?"A plan cannot establish actual use.":water?"Check the reporting boundary and the definition of water use.":"Capacity and energy use measure different things."});
    }
  }
  return {records,tracked,points,unused};
}
