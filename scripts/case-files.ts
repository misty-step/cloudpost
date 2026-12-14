import { readdirSync,readFileSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding,Ambiguity } from "../src/data/publication.ts";
import type { FacilityIndexItem } from "../src/shared/types.ts";
import { isSafeHttpUrl } from "../src/shared/validate.ts";
import { hasWaterFigure } from "../src/shared/fleet.ts";
import { siteLinks } from "./site-links.ts";
import { readLinks, type Original } from "./search.ts";
import { assessSite } from "./site-evidence.ts";
import { assignments,examine,type CaseFile } from "./site-sweep.ts";

interface Partition {run:string;part:number;total:number;assigned:string[];cases:CaseFile[]}

export function readPartitions(dir:string){
  const cases = new Map<string,CaseFile>();
  const parts = readdirSync(dir).filter(n=>/^part-\d+\.json$/.test(n)).map(n=>{
    const part=JSON.parse(readFileSync(join(dir,n),"utf8")) as Partition;
    if(n!=="part-"+part.part+".json" || !/^\d+$/.test(part.run) || !Array.isArray(part.assigned) ||
       !Array.isArray(part.cases) || part.assigned.length>5000) throw Error("Invalid water research partition");
    for(const c of part.cases){
      if(cases.has(c.id)||!part.assigned.includes(c.id)||!Array.isArray(c.searches)||!Array.isArray(c.documents)||
        !c.searches.length || !c.searches.every(s=>s.id===c.id) || !c.documents.every(d=>
          isSafeHttpUrl(d.url) && typeof d.body==="string" && c.searches.some(s=>
            s.hits.some(h=>h.url===d.url) && s.pages.some(p=>p.url===d.url && !p.error))))
        throw Error("Invalid case or evidence does not match the search record");
      cases.set(c.id,c);
    }
    return part;
  });
  if(!parts.length || !parts.every(p=>p.total===parts[0].total && p.run===parts[0].run && p.part<p.total))
    throw Error("Inconsistent evidence snapshots");
  return cases;
}

export function candidateLinks(files:CaseFile[]){
  const matched=new Set<string>();
  function consider(s:string) {
    if(s.length<500 && s.startsWith("https://") &&
        (/\/[a-z0-9]{4}-[a-z0-9]{4}\b/.test(s) || /\.xlsx(?:$|\?)/i.test(s))) matched.add(s);
  }
  for(const c of files){
    for(const search of c.searches) for(const hit of search.hits) consider(hit.url);
    for(const d of c.documents) for(const link of d.body.match(/https:\/\/[^\s<>"()]+/g) ?? []) consider(link);
  }
  return [...matched];
}

export async function completeSweep(dir:string, index:FacilityIndexItem[], run:string, supplement?:string) {
  const existing=readPartitions(dir);
  const current=assignments(index);
  const missingIds = new Set(current.map(j=>j.id));
  // A bulk publication can land while a multi-runner investigation is open.
  // Preserve the original case and its queries even for a newly covered site.
  const jobs = current.concat(index.filter(s=>existing.has(s.id) && !missingIds.has(s.id))
    .map(site=>({id:site.id,query:existing.get(site.id)!.searches[0].query})));
  const extra = supplement ? siteLinks(supplement, run, existing) : [];
  const linked = new Set(extra.map(l=>l.id));
  if (extra.length) {
    const originals = new Map<string, Original[]>();
    for (const result of await readLinks(extra, originals)) {
      const file = existing.get(result.id)!;
      file.searches.push({...result, provider:"web"});
      file.documents.push(...originals.get(result.id) ?? []);
    }
  }
  const missing=jobs.filter(job=>!linked.has(job.id) && !existing.get(job.id)?.documents.length);
  // Reuse successful work, including when the same run is deliberately resumed.
  // Bound the serial retry. Every remaining failure is itemized for the next run.
  for(let i=0;i<Math.min(missing.length,180);i+=12) {
    for(const c of await examine(missing.slice(i,i+12),index)){
      const prev = existing.get(c.id);
      existing.set(c.id,{...c,searches:[...prev?.searches??[],...c.searches]});
    }
  }
  return jobs.map(({id})=>existing.get(id) ?? {id,searches:[],documents:[]});
}

export function analyze(files:CaseFile[], day:string){
  const cases=files.map(c=>{
    const assessment=assessSite(c.id,c.documents,day);
    const searched=c.searches.some(s=>!s.error);
    const supplemental=c.searches.filter(s=>s.provider==="web").flatMap(s=>s.hits.map(h=>h.url));
    return { id:c.id, supplemental, queries:c.searches.map(s=>s.query), searched,
      documents:[...new Set(c.documents.map(d=>d.url))], leads:assessment.leads,
      reason:searched ? assessment.reason : "Search unavailable",
      claims:assessment.claims, review:assessment.review,
      failures:c.searches.flatMap(s=>s.error?[s.error]:s.pages.filter(p=>p.error).map(p=>p.url)) };
  });
  const retry=cases.filter(c=>!c.documents.length).map(c=>c.id);
  const counts={
    individualSupplemented:cases.filter(c=>c.supplemental.length).length,
    individualTargets:cases.length, individualSearched:cases.filter(c=>c.searched).length,
    individualRead:cases.filter(c=>c.documents.length).length,
    individualDocuments:new Set(cases.flatMap(c=>c.documents)).size,
    individualLeads:cases.filter(c=>c.leads.length).length, individualRetries:retry.length,
  };
  return {cases,counts,claims:cases.flatMap(c=>c.claims),review:cases.flatMap(c=>c.review),retry};
}

export function reportCases(dir:string, investigation:ReturnType<typeof analyze>, before:FacilityIndexItem[],
  after:FacilityIndexItem[], changes:Finding[], reviews:Ambiguity[]){
  const inventory=new Map(before.map(s=>[s.id,s]));
  const covered=new Set(after.filter(hasWaterFigure).map(s=>s.id));
  const rows=investigation.cases.map(c=>{
    const finding=changes.find(f=>f.id===c.id && f.metric.includes("Water"));
    const already=hasWaterFigure(inventory.get(c.id)!);
    const conflict=reviews.find(r=>r.id===c.id && (r.metric?.includes("Water") ??
      !/digitalrealty\.com|databank\.com/.test(r.url)));
    const site=inventory.get(c.id)!;
    return {id:c.id, name:site.name,state:site.state,searches:c.queries.length,documents:c.documents.length,
      outcome:already?"published during search":covered.has(c.id)?"published":conflict?"ambiguous":!c.documents.length?"retry":c.leads.length?"lead":"unresolved",
      reason:finding?.basis ?? conflict?.reason ?? c.reason, citation:finding?.source.url ?? conflict?.url ?? "",
      query:c.queries.join(" | "),externalSearchResult:c.supplemental.join(" | "),read:c.documents.join(" | ")};
  });
  writeFileSync(join(dir,"individual.json"),JSON.stringify(investigation,null,2));
  const quote=(v:unknown)=>'"'+String(v).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
  if(rows.length) writeFileSync(join(dir,"individual.csv"),[Object.keys(rows[0]).join(","),
    ...rows.map(row=>Object.values(row).map(quote).join(","))].join("\n")+"\n");
}
