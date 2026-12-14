import { expect, test } from "bun:test";
import { communityReport } from "../src/worker/impact";
import { areaOf, communities, filterFacilityIndex, placeName } from "../src/shared/query";
import { ALL_INDEX_ITEMS } from "../src/data";
import { isSafeHttpUrl } from "../src/shared/validate";
import { handleRequest } from "../src/worker";
import { communityId, listings, projectDates, relevantSeries } from "../src/client/lib/community";
import { validPayrolls } from "../src/shared/context";
import payrolls from "../src/shared/employment.json";
import prices from "../src/shared/impactPricesData.json";

test("geography uses polygon membership and filters the same map and download", async () => {
  expect(Object.values(communities).filter(g=>g.sites.length).length).toBe(444);
  expect(new Set(Object.values(communities).filter(g=>g.fips.length===5).map(g=>g.fips)).size).toBe(3144);
  const empty = Object.keys(communities).find(k=>!communities[k].sites.length)!;
  expect(placeName(empty)).toBeTruthy();
  expect(filterFacilityIndex(ALL_INDEX_ITEMS, new URLSearchParams({area:empty})).items).toEqual([]);
  for (const [area, count] of [["loudoun",207],["prince-william",71],["west-des-moines",7]] as const) {
    const {items} = filterFacilityIndex(ALL_INDEX_ITEMS, new URLSearchParams({area}));
    expect(items.length).toBe(count);
    const res = await handleRequest(new Request("https://example.org/api/facilities?format=geojson&area="+area));
    const body = await res.json() as {features:{properties:{id:string}}[]};
    expect(new Set(body.features.map(f=>f.properties.id))).toEqual(new Set(items.map(s=>s.id)));
  }
  expect(areaOf(ALL_INDEX_ITEMS.find(s=>s.id==="peeringdb-5187-digital-realty-iad-39-44274-round-table")!)).toBe("VA");
  for (const area of ["toString", "ignore", "__proto__"]) {
    expect(placeName(area)).toBe("");
    expect(filterFacilityIndex(ALL_INDEX_ITEMS, new URLSearchParams({area})).error).toBeDefined();
  }
});

test("community evidence names real places, keeps a single scope per series and supplies sources", () => {
  const {series} = communityReport();
  expect(new Set(series.map(s => s.id)).size).toBe(series.length);
  for (const s of series) {
    expect(placeName(s.place)).toBeTruthy();
    expect(s.source && s.scope && s.note && isSafeHttpUrl(s.url)).toBe(true);
    expect(s.points.length).toBeGreaterThan(0);
    expect(new Set(s.points.map(p=>p.period)).size).toBe(s.points.length);
    for (const p of s.points) {
      expect(Number.isFinite(p.value)).toBeTrue();
      if (p.url) expect(isSafeHttpUrl(p.url)).toBeTrue();
    }
  }
  expect(relevantSeries(series,"loudoun","water")[0].id).toEqual("loudoun-water");
  expect(relevantSeries(series,"loudoun","jobs").some(s=>s.id==="industry-loudoun")).toBeTrue();
  expect(relevantSeries(series,"loudoun","jobs").some(s=>s.id==="pw-jobs")).toBeFalse();
  const bills = series.find(s => s.id === "bills-linked")!;
  expect(bills.points.reduce((sum,p)=>sum+p.value,0)).toBeCloseTo(79.638, 4);
  expect(bills.points[5].value/bills.points[0].value).toBeCloseTo(8.54,2);
});

test("shared place links accept state, national and local IDs regardless of case", () => {
  expect(communityId("us")).toBe("US");
  expect(communityId("Va")).toBe("VA");
  for (const id of Object.keys(communities)) expect(communityId(id.toUpperCase())).toBe(id);
  expect(communityId("unknown")).toBe("US");
  expect(listings(1)).toBe("1 listing");
});

test("date filters default to the most documented local event without mixing completion and opening", () => {
  const sites = filterFacilityIndex(ALL_INDEX_ITEMS, new URLSearchParams({area:"loudoun"})).items;
  const {milestones} = communityReport();
  const {basis, dated} = projectDates(milestones, sites, null);
  expect(basis).toBe("completed");
  expect(dated.size).toBe(115);
  expect(projectDates(milestones, sites, "opened").dated.size).toBe(0);
  expect(projectDates(milestones, [], null).dated.size).toBe(0);
});

test("a broken, future or revised release cannot displace reviewed observations", () => {
  const release = {day: "2026-12-14", jobs:payrolls, prices};
  expect(validPayrolls(payrolls)).toBeTrue();
  expect(communityReport(release).refreshed).toBe(release.day);
  expect(communityReport({...release,day:"2099-01-01"}).refreshed).toBeNull();
  const revised = structuredClone(release);
  revised.jobs["2025"]["51107"] = 0;
  expect(validPayrolls(revised.jobs)).toBeFalse();
  expect(communityReport(revised).refreshed).toBeNull();
  expect(communityReport(revised).series.find(s=>s.id==="industry-loudoun")?.points.at(-1)?.value).toBe(2034);
  expect(communityReport({...release,prices:{}}).refreshed).toBeNull();
  expect(communityReport(null).refreshed).toBeNull();
});
