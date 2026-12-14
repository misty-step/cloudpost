import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyze, readPartitions, candidateLinks } from "../scripts/case-files";
import { validFinding, type Finding } from "../src/data/publication";
const id="im3-or-google-taylor-lake-data-center";
const day="2026-12-14";
test("rate limits, missing documents and rejected links never create a successful case",()=>{
  const a=analyze([{id,searches:[{id,query:"case",error:"429",hits:[],pages:[]}],documents:[]}],day);
  expect(a.counts.individualSearched).toBe(0);
  expect(a.counts.individualRead).toBe(0);
  expect(a.retry).toEqual([id]);
  expect(a.review).toHaveLength(0);
  expect(a.claims).toHaveLength(0);
});
test("the reader checks origin, uniqueness and association with a successful fetch",()=>{
  const dir=mkdtempSync(join(tmpdir(),"cloudpost-cases-"));
  try {
    const url="https://data.example.gov/meter.xlsx";
    const entry={id,searches:[{id,hits:[{url}],pages:[{url}]}],documents:[{url,body:"A record"}]};
    const file={part:0,total:1,run:"12",assigned:[id],cases:[entry]};
    const save=()=>writeFileSync(join(dir,"part-0.json"),JSON.stringify(file));
    save();
    expect(candidateLinks([...readPartitions(dir).values()])).toEqual([url]);
    file.cases.push(entry);save();
    expect(()=>readPartitions(dir)).toThrow();
    file.cases.pop();entry.documents[0].url="https://wrong.example.com/";save();
    expect(()=>readPartitions(dir)).toThrow();
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test("service totals must have the correct permit and a municipal meter release",()=>{
  const row: Finding={method:"bulk_meter",id,source:{url:"https://www.thedalles.gov/departments/city%20clerk/Data%20Center%20Webpages/Google%20Water%20Meter%20Readings%20Formatted%2011-04-2026.xlsx?t=202611051433370",title:"Reading dates",publisher:"City",date:"2026-11-05",kind:"municipal_or_court_record"},
    metric:"annualWaterMgy",value:316.561,epistemic:"filed",asOf:"2025-12-31",basis:"Water delivered",identity:"Matched street and title",reviewed:day,
    corroboration:"https://www.datacenterpermits.org/reports/or-permit-record-2026-09/#p-33-0028-st-01-%C2%B7-standard-acdp"};
  expect(validFinding(row,day)).toBe(true);
  for (const bad of [{id:"google-the-dalles"},{id:"im3-or-google-data-center-the-dalles-oregon"},{projection:true},{value:0},{corroboration:"https://example.gov/fake"}])
    expect(validFinding({...row,...bad},day)).toBe(false);
});

import { siteLinks } from "../scripts/site-links";
import { gzipSync } from "node:zlib";
test("external searches are bound to a particular sweep and can only supply public links",()=>{
  const search={id,query:"utility",hits:[],pages:[],error:"429"};
  const originals=new Map([[id,{id,searches:[search],documents:[]}]]);
  const encode=(rows:unknown[])=>gzipSync(JSON.stringify(["576",rows])).toString("base64");
  const url="https://data.example.gov/meter.xlsx";
  expect(siteLinks(encode([[id,url]]),"576",originals)).toEqual([{id,url,query:"utility"}]);
  expect(()=>siteLinks(encode([[id,url]]),"1",originals)).toThrow();
  for (const rows of [[[id,url],[id,url]],[["wrong",url]],[[id,"https://127.0.0.1/data"]],
    [[id,"https://user@data.example.gov"]],[[id,url,{value:1}]],[[id,url,"search","document"]]])
    expect(()=>siteLinks(encode(rows),"576",originals)).toThrow();
  const extra={id,error:undefined,provider:"web" as const,query:"utility",hits:[{url,title:undefined,published:undefined,priority:0}],pages:[{url,error:"unavailable"}]};
  const r=analyze([{id,searches:[search,extra],documents:[]}],day);
  expect(r.counts.individualSearched).toBe(1);
  expect(r.counts.individualRead).toBe(0);
  expect(r.retry).toEqual([id]);
  expect(r.claims).toHaveLength(0);
});
