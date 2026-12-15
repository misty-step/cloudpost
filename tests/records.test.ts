import { expect, test } from "bun:test";
import type { EvidenceEntry } from "../src/shared/types.ts";
import { validateBook, validEntry, recordQuery, recordsCsv } from "../src/shared/records.ts";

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
