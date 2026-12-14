import { expect, test } from "bun:test";
import { ALL_INDEX_ITEMS, getFacilityRecordById } from "../src/data";
import { applyFindings, publish, type Finding } from "../src/data/publication";
import { hasWaterFigure, hasPowerFigure } from "../src/shared/fleet";
import { recordToIndexItem } from "../src/data/recordToIndexItem";
import { confirmedRecords, nextSnapshot } from "../src/worker/research";
import { statements, webWater } from "../scripts/web-water";
import { waterSweep } from "../scripts/research";

const day = "2026-12-14";
const bill: Finding = {
  id: "im3-va-amazon-iad-105", method: "bills", metric: "annualWaterMgy", value: 1.4190002,
  epistemic: "reported", asOf: "2025-12-31", reviewed: day, basis: "Twelve bills for the same service address.",
  identity: "County address point inside a single mapped building.",
  source: { title: "Water bills", date: day, publisher: "Data Center Water Leaks", kind: "public_reporting",
    url: "https://www.datacenterwaterleaks.com/data/wateruse.csv" },
};
const receipt = {day, run: "314", counts: {matched: 0}, ratings: []};

test("one sweep assigns every completely empty site to water research exactly once", () => {
  const rows = Array.from({length:45}, (_, i) => waterSweep(ALL_INDEX_ITEMS, i)).flat();
  const target = ALL_INDEX_ITEMS.filter(s => !hasPowerFigure(s) && !hasWaterFigure(s));
  expect(rows.map(s => s.id).sort()).toEqual(target.map(s => s.id).sort());
});

test("verified new water and citations survive missing results, without editing the bundled registry", () => {
  const first = nextSnapshot({...receipt, findings:[bill]});
  const second = nextSnapshot({...receipt, run:"315", findings:[]}, first);
  const record = confirmedRecords(second).get(bill.id)!;
  const water = record.waterAndCooling.annualWaterMgy;
  expect(record.sources.find(s => s.id === water.sourceId)?.url).toBe(bill.source.url);
  expect(water.value).toBe(bill.value);
  expect(water.basis).toContain(bill.identity);
  expect(hasWaterFigure(recordToIndexItem(record))).toBeTrue();
  expect(getFacilityRecordById(bill.id)?.waterAndCooling.annualWaterMgy.value).toBeNull();
  expect(publish(day,[bill],[bill]).changes).toBeEmpty();
});

test("conflicts cannot win by order and an independent newer period can replace the old observation", () => {
  const different = {...bill, value: 1400};
  for (const group of [[bill, different],[different, bill]]) {
    const result = publish(day,[],group);
    expect(result.review).toHaveLength(1);
    expect(result.changes).toBeEmpty();
  }
  const conflict = publish(day, [bill], [different]);
  expect(conflict.findings).toEqual([bill]);
  expect(conflict.review).toHaveLength(1);
  const newer = {...bill, asOf: "2026-04-30", value: 1.61};
  const updated = publish(day, [bill], [newer]);
  expect(updated.findings).toEqual([newer]);
  expect(publish(day, updated.findings, [bill]).findings).toEqual([newer]);
  expect(applyFindings(updated.findings).get(bill.id)?.waterAndCooling.annualWaterMgy.value).toBe(1.61);
});

test("publisher and importer reject unknown sites, future or missing dates, misclassified units and unsafe links", () => {
  for (const patch of [{ id:"unknown" },{ asOf:"2027-01-01" },{ value:NaN },{ value:-1 },{ metric:"ratedMw" },
    { identity:"" }, { reviewed:"2026-13-01" }, {projection:true}, { method:"web" },
    ...["javascript:void(0)", "https://www.datacenterwaterleaks.com.evil.org/data/wateruse.csv",
        "https://www.datacenterwaterleaks.com@localhost/"].map(url => ({source:{...bill.source,url}}))]) {
    const candidate = {...bill, ...patch} as Finding;
    expect(publish(day,[],[candidate]).rejected).toBe(1);
    expect(() => nextSnapshot({...receipt,findings:[candidate]})).toThrow();
  }
});

test("a forecast never displaces actual water, and its scope remains visible throughout the index", () => {
  const plan: Finding = {...bill, method: "reports", id:"im3-tx-meta-el-paso-data-center", metric:"peakOrAvgWaterMgd",
    projection:true, epistemic:"permitted", value:2.5, asOf:day,
    source:{...bill.source, kind:"municipal_or_court_record", url:"https://www.elpasotexas.gov/data-centers"}};
  const row = recordToIndexItem(applyFindings(publish(day,[],[plan]).findings).get(plan.id)!);
  expect(row.waterProjection).toBeTrue();
  expect(publish(day, [], [{...plan,projection:false}]).rejected).toBe(1);
  expect(publish(day, [], [{...plan,metric:"annualWaterMgy"}]).rejected).toBe(1);
  expect(row.annualWaterMgy).toBeNull();
  expect(publish(day,[bill],[{...plan,id:bill.id,metric:"annualWaterMgy"}]).changes).toBeEmpty();
});

test("government web evidence needs two agreeing authorities, a whole sentence and a unique building", () => {
  const id = "im3-ca-equinix";
  const body = "The Equinix data center at 1501 Francisco Street, Los Angeles used 1,250,000 gallons of water during 2025.";
  const original = {body, published:day, url:"https://www.lacity.gov/water"};
  const other = {...original,url:"https://water.ca.gov/records"};
  const read = (...sources: typeof original[]) => webWater(new Map([[id,sources]]),day);
  expect(read(original).claims).toBeEmpty();
  expect(read(original,{...original,url:"https://reports.lacity.gov/bills"}).claims).toBeEmpty();
  expect(read(original,other).claims[0]?.value).toBe(1.25);
  expect(read(original,{...other,body:body.replace("250","251")}).review).toHaveLength(1);
  for (const changed of ["could use","is expected to use","used up to","was permitted","used approximately"]) {
    expect(statements(body.replace("used",changed),"Equinix","1501 Francisco Street","Los Angeles")).toBeEmpty();
  }
});
