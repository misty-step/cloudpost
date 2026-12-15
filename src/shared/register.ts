import { localArea, STATE_NAMES } from "./query.ts";
import type { EvidenceEntry } from "./types.ts";

export type Study={id:string;first:EvidenceEntry; rows:EvidenceEntry[]; result:EvidenceEntry|undefined};
export function studyIndex(records:EvidenceEntry[],place:string) {
  const groups = new Map<string,EvidenceEntry[]>();
  for (const r of records) {
    if (place!=="US" && r.place!==place && localArea(r.place)?.state!==place && !r.places?.includes(place)) continue;
    if (!r.stage && r.kind!=="contract" && r.kind!=="plan") continue;
    const key=r.deal ?? r.id;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(r);
  }
  const sequence = {historical:0,projected:0,contracted:1,progress:2,final:3};
  const groupsByDate:Study[]=[];
  for (const [id,rows] of groups) {
    rows.sort((a,b)=>sequence[a.stage??"projected"]-sequence[b.stage??"projected"] || a.date.localeCompare(b.date));
    const first=rows[0];
    const result=rows.find(s=>s.outcome);
    if(rows.every(r=>r.kind==="reported")) continue;
    groupsByDate.push({id,rows,first,result});
  }
  return groupsByDate.sort((a,b)=>b.first.date.localeCompare(a.first.date) || a.first.project.localeCompare(b.first.project));
}

export const stateOf=(r:EvidenceEntry)=>localArea(r.place)?.state ?? r.place;
export type Status="met"|"missed"|"progress"|"open"|"historical";
export const statusOf=(s:Study):Status=>s.result?.outcome ??
  (s.rows.some(r=>r.stage==="progress")?"progress":s.rows.every(r=>r.stage==="historical")?"historical":"open");

export function register(records:EvidenceEntry[],leads:EvidenceEntry[]){
  const studies=studyIndex(records,"US");
  const byState=Object.keys(STATE_NAMES).map(state=>{
    const set=studies.filter(s=>stateOf(s.first)===state);
    const total=(k:Status)=>set.filter(s=>statusOf(s)===k).length;
    return {state,targets:set.length,programs:set.filter(s=>s.first.scope==="program").length,
      met:total("met"),missed:total("missed"),progress:total("progress"),open:total("open"),historical:total("historical"),
      leads:leads.filter(r=>stateOf(r)===state).length};
  });
  return {statesWithTargets:byState.filter(r=>r.state!=="DC" && r.targets).length,
    jurisdictionsWithTargets:byState.filter(r=>r.targets).length,
    statesWithOutcomes:byState.filter(r=>r.state!=="DC" && (r.met+r.missed)).length,
    jurisdictionsWithLeads:byState.filter(r=>r.leads).length,byState,
    targets:studies.map(s=>({id:s.id,state:stateOf(s.first),place:s.first.place,project:s.first.project,topic:s.first.topic,
      scope:s.first.scope??null,status:statusOf(s),records:s.rows.map(r=>r.id)}))};
}
