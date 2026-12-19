import { expect, test } from "bun:test";
import { register, studyIndex } from "../src/shared/register.ts";
import type { EvidenceEntry } from "../src/shared/types.ts";
import {
  classifySourceMedium,
  reconcileRecord,
  recordQuery,
  recordsCsv,
  sourceArchiveNote,
  sourceIssuer,
  validateBook,
  validEntry,
} from "../src/shared/records.ts";

const term:EvidenceEntry={id:"test",place:"19049",project:"Test project",topic:"jobs",medium:"government",
  date:"2020",kind:"contract",stage:"contracted",source:"State agency",locator:"Schedule 1",url:"https://example.gov/1",
  text:"Jobs based in this county",title:"Employment target",limit:"Includes retained jobs",value:45,unit:"jobs",deal:"test-1",pilot:1};
const result:EvidenceEntry={...term,id:"done",kind:"observed",stage:"final",date:"2023",outcome:"met",value:46};
const release=(...records:EvidenceEntry[])=>validateBook({day:"2025-10-02",run:"1",records});

test("require a unique comparable term and a final state determination",()=>{
  expect(release(term,result).records.length).toBe(2);
  expect(()=>release(result)).toThrow();
  expect(()=>release(term,term,result)).toThrow();
  for(const patch of [{topic:"water"},{date:"2019"},{place:"IL"},{project:"Other"},{unit:"FTE"},{stage:"progress"},
    {deal:"other"},{outcome:"missed"},{value:3},{medium:"news"},{url:"https://example.gov.evil.org"}] as const)
    expect(()=>release(term,{...result,...patch})).toThrow();
  expect(release(term,{...result,value:3,outcome:"missed"}).records.length).toBe(2);
});

test("accounts carry citations and cannot prove an outcome",()=>{
  const note:EvidenceEntry={...term,medium:"social",kind:"account",stage:undefined,value:null,unit:null};
  expect(validEntry(note)).toBe(true);
  for(const patch of [{medium:"video",kind:"observed"},{locator:""},{url:"javascript:alert(1)"},{url:"https://a:b@x.com"},
    {value:5},{date:"2023-02-29"},{place:"unknown"},{checked:"2099-12-24"}] as const)
    expect(()=>release({...note,...patch})).toThrow();
});

test("filter records by geography, evidence and text, protect CSV cells",()=>{
  const records=[term,result];
  const query=(s:string)=>recordQuery(records,new URLSearchParams(s));
  expect(query("place=IA&q=Iowa+retained&pilot=1")).toEqual(records);
  expect(query("place=IL")).toEqual([]);
  expect(query("place=19049&deal=test-1&stage=final&outcome=met")).toEqual([result]);
  expect(query("medium=news")).toEqual([]);
  expect(recordsCsv([{...term,title:' =HYPERLINK("a")'}])).toContain(`"' =HYPERLINK(""a"")"`);
});

const lead:EvidenceEntry={...term,id:"dcfc-demo-1",url:"https://datacenterfactcheck.org/projects/demo",
  references:["https://example.gov/a"],collection:"leads",dataset:"projects",kind:"lead",medium:"research",
  deal:undefined,pilot:undefined,stage:undefined};

test("leads are searchable with attribution but cannot settle or create a target",()=>{
  expect(validEntry(lead)).toBe(true);
  for(const patch of [{references:[]},{references:["javascript:alert(1)"]},{references:["https://username@example.gov"]},
    {stage:"contracted"},{site:"test"},{outcome:"met"},{deal:term.deal},{url:"https://other.gov"}] as const)
    expect(validEntry({...lead,...patch} as EvidenceEntry)).toBe(false);
  expect(recordQuery([term,lead],new URLSearchParams("place=IA&collection=leads&dataset=projects"))).toEqual([lead]);
  expect(recordsCsv([lead])).toContain("https://example.gov/a");
  expect(studyIndex([lead],"US")).toEqual([]);
});

test("national register counts distinct measures, statewide programs and open states separately",()=>{
  const plan:EvidenceEntry={...term,id:"public",kind:"plan",stage:"projected",place:"VA",deal:"plan",pilot:undefined};
  const report:EvidenceEntry={...plan,id:"reported",kind:"reported",stage:"progress"};
  const program:EvidenceEntry={...term,id:"program",deal:"jobs",place:"IA",pilot:undefined,scope:"program"};
  const set=register([term,result,plan,report,program,{...report,id:"isolated",deal:"no-plan"}],[lead]);
  expect(set.byState).toHaveLength(51);
  const past=register([{...plan,stage:"historical"}],[]);
  expect(past.targets[0].status).toBe("historical");
  expect(past.byState.find(s=>s.state==="VA")?.open).toBe(0);
  expect(set.statesWithOutcomes).toBe(1);
  expect(set.statesWithTargets).toBe(2);
  expect(set.byState.find(s=>s.state==="IA")).toEqual({state:"IA",targets:2,met:1,missed:0,progress:0,open:1,historical:0,programs:1,leads:1});
  expect(set.byState.find(s=>s.state==="VA")?.progress).toBe(1);
  expect(set.byState.find(s=>s.state==="DC")?.targets).toBe(0);
  expect(set.targets.find(t=>t.id==="test-1")?.records).toEqual(["test","done"]);
});

test("agency exceptions are document-specific and determinations match scope, amount and period",()=>{
  const mi={...term,scope:"program",place:"MI",deal:"mi-qdc-employment-2025",pilot:undefined,
    url:"https://www.michiganbusiness.org/globalassets/documents/reports/legislative-reports/qualified-data-centers-jobs-creation-report-12-12-25.pdf#page=1"} as const;
  expect(validEntry(mi)).toBe(true);
  expect(validEntry({...mi,scope:undefined})).toBe(false);
  expect(validEntry({...mi,url:mi.url+"0"})).toBe(false);
  expect(()=>release(term,{...result,scope:"program"})).toThrow();
  expect(()=>release(term,{...result,due:"2029"})).toThrow();
  expect(()=>release(term,result,{...result,id:"twice"})).toThrow();
  for(const topic of ["tax","investment","buildings"] as const){
    expect(()=>release({...term,topic},{...result,topic,value:0})).toThrow();
    expect(release({...term,topic},{...result,topic,value:0,outcome:"missed"}).records).toHaveLength(2);
  }
});

test("source attribution separates reporting outlets from .gov archive hosts without weakening contracts",()=>{
  const archivedNews:EvidenceEntry={
    ...term,
    id:"track-compass-noise",
    kind:"reported",
    stage:"progress",
    medium:"government",
    topic:"noise",
    source:"Business Insider · County archive",
    url:"https://www.pwcva.gov/assets/2024-09/Data-Center-Noise.pdf#page=2",
    value:null,
    unit:null,
  };
  const reconciled=reconcileRecord(archivedNews);
  expect(reconciled.medium).toBe("news");
  expect(sourceIssuer(reconciled.source)).toBe("Business Insider");
  expect(sourceArchiveNote(reconciled.source)).toBe("County archive");

  expect(classifySourceMedium("https://www.fox5dc.com/news/qts", "FOX 5 DC", "government")).toBe("news");
  expect(classifySourceMedium("https://www.pecva.org/warrenton", "Piedmont Environmental Council", "government")).toBe("community");
  expect(classifySourceMedium("https://www.federalregister.gov/documents/1", "Federal Register", "government")).toBe("government");
  expect(classifySourceMedium("https://www.eia.gov/electricity/data/eia861/", "US EIA · Form 861", "government")).toBe("government");

  // Contracted and observed government determinations stay government.
  expect(reconcileRecord(term).medium).toBe("government");
  expect(reconcileRecord(result).medium).toBe("government");
});
