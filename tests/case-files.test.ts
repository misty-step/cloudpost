import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyze, readPartitions, candidateLinks } from "../scripts/case-files";
import { applyFindings, validFinding, type Finding } from "../src/data/publication";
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

test("project filings must match the exact site, independent article and forecast scope",()=>{
  const item: Finding={
    id:"openai-project-camellia-effingham",method:"planning",metric:"peakOrAvgWaterMgd",
    reviewed:day,asOf:"2026-09-16",epistemic:"filed",projection:true,value:0.03,
    basis:"Projected water supply at buildout.",identity:"Effingham County Project Camellia.",
    source:{date:"2026-09-16",title:"DRI 4801",publisher:"Georgia Department of Community Affairs",
      kind:"municipal_or_court_record",url:"https://apps.dca.ga.gov/DRI/AdditionalForm.aspx?driid=4801"},
    corroboration:"https://www.wtoc.com/2026/09/16/state-reveals-full-dri-report-openais-data-center-project/",
  };
  expect(validFinding(item,day)).toBe(true);
  for(const bad of [{projection:false},{id:"tract-hanover-tech-park"},{metric:"annualWaterMgy" as const},
    {source:{...item.source,url:item.source.url.replace("4801","4256")}},{corroboration:undefined},{value:0}])
    expect(validFinding({...item,...bad},day)).toBe(false);
});
test("a site-wide utility report cannot move to a different building or period",()=>{
  const item: Finding={
    id:"im3-ut-ebay",method:"utility",metric:"annualWaterMgy",epistemic:"reported",
    reviewed:day,asOf:"2025-09-30",value:19.487,basis:"Twelve months of reported use.",identity:"South Jordan site.",
    source:{date:"2026-01-14",title:"Utah data centers",publisher:"Salt Lake Tribune",kind:"public_reporting",
      url:"https://greatsaltlakenews.org/latest-news/salt-lake-tribune/can-utah-become-a-data-center-hub-without-draining-its-water-supply"},
    corroboration:"https://www.utah.gov/pmn/files/1414237.pdf#page=14",
  };
  expect(validFinding(item,day)).toBe(true);
  const site = applyFindings([item]).get(item.id)!;
  expect(site.sources.find(s=>s.url===item.corroboration)?.title).toBe("South Jordan council packet");
  for(const bad of [{asOf:"2025-12-31"},{id:"peeringdb-7865-aligned-salt-lake-slc-01"},{projection:true},
    {corroboration:item.source.url},{epistemic:"filed" as const}])
    expect(validFinding({...item,...bad},day)).toBe(false);
});
