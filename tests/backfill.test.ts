import { test,expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit, inventory } from "../scripts/backfill";
import { publish, type Finding } from "../src/data/publication";
import { nextSnapshot, confirmedRecords } from "../src/worker/research";
import { hasWaterFigure } from "../src/shared/fleet";
const day = "2026-12-14";
const row: Finding = {
  id:"peeringdb-519-lumen-boston",method:"bulk_catalog",metric:"annualWaterMgy",value:0.0789,
  asOf:"2024-12-31",reviewed:day,epistemic:"filed",identity:"Unique address and independent building point.",
  basis:"The building reported 78,900 gallons during 2024.",
  source:{title:"Building disclosure",publisher:"City of Cambridge",kind:"municipal_or_court_record",
    url:"https://data.cambridgema.gov/resource/72g6-j7aq.json?reporting_id=B1558&data_year=2024",date:"2026-01-01"},
};
test("matching public water data can publish on the first night and remains idempotent", () => {
  const first=nextSnapshot({day,run:"301",counts:{matched:0},ratings:[],findings:[row]});
  expect(confirmedRecords(first).get(row.id)?.waterAndCooling.annualWaterMgy.value).toBe(row.value);
  expect(publish(day,[row],[row]).changes).toHaveLength(0);
  for (const change of [{projection:true},{value:0},{metric:"annualElectricityMwh"},{asOf:"2024-05-01"},
    {source:{...row.source,url:"https://fake.example/resource/aaaa-bbbb.json?property=42"}},
    {source:{...row.source,url:"https://example.gov/news?number=100"}},
    {method:"bulk_operator"}, {method:"bulk_city"}, {method:"bulk_utility"}]) {
    expect(publish(day,[],[{...row,...change} as Finding]).rejected).toBe(1);
  }
});
test("every missing ID has one outcome and no prior water site is searched as missing", () => {
  const before=inventory([]), after=inventory([row]);
  const gaps=before.filter(s=>!hasWaterFigure(s));
  const checked=Object.fromEntries(gaps.map(s=>[s.id,{address:false,outlines:0,candidates:0}]));
  const dir=mkdtempSync(join(tmpdir(),"cloudpost-audit-"));
  try {
    audit(dir,before,after,{claims:[row],checked,matches:{},failures:[],review:[],sources:[],scanned:0,unsupported:[]},[],[row]);
    const rows=JSON.parse(readFileSync(join(dir,"backfill.json"),"utf8")) as {id:string;outcome:string}[];
    expect(rows.map(s=>s.id)).toEqual(gaps.map(s=>s.id));
    expect(rows.filter(s=>s.outcome==="published").map(s=>s.id)).toEqual([row.id]);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("a disputed document or matching annual dispute cannot publish through another adapter", () => {
  const conflict = {id:row.id, reason:"Conflicting amounts",url:row.source.url};
  expect(publish(day,[],[row],[conflict]).changes).toHaveLength(0);
  const other = {...conflict,metric:row.metric,asOf:row.asOf,url:"https://example.gov/filing"};
  expect(publish(day,[],[row],[other]).changes).toHaveLength(0);
  expect(publish(day,[],[row],[{...other,asOf:"2023-12-31"}]).changes).toHaveLength(1);
  expect(publish(day,[row],[row],[other]).findings).toEqual([row]);
});

test("more precise site attribution can be included without double counting the measurement", () => {
  const revised = {...row,identity:"The assessor confirms a unique service point."};
  const result = publish(day,[row],[revised]);
  expect(result.changes).toHaveLength(0);
  expect(result.findings).toEqual([revised]);
});
