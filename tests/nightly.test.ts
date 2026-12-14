import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { digitalRealty, dataBank } from "../scripts/operators";
import { extractLeads, figures, toolText } from "../scripts/search";
import { indexGaps } from "../scripts/research";
import { addEvidence, type SiteEvidence } from "../src/data/evidence";
import { recordToIndexItem } from "../src/data/recordToIndexItem";
import { ALL_FACILITIES, ALL_INDEX_ITEMS, BASE_INDEX_ITEMS, getFacilityRecordById } from "../src/data";
import { capacityMw, computeFleetSummary, hasPowerFigure, hasWaterFigure } from "../src/shared/fleet";
import { filterFacilityIndex } from "../src/shared/query";
import { nextSnapshot, confirmedRecords } from "../src/worker/research";
import evidence from "../src/data/site-evidence.json" with { type: "json" };

const facts = evidence as SiteEvidence[];
const row = facts.find(r => r.source.publisher === "DataBank" && r.value === 4)!;
const observation = { id: row.id, url: row.source.url, scope: row.scope!, value: 4.5 };
const receipt = (day: string, ratings = [observation]) => ({
  day, run: "1001", counts: { matched: ratings.length }, ratings,
});

test("registry claims are traceable, unique, and never inflate MW totals", () => {
  const before = computeFleetSummary(BASE_INDEX_ITEMS);
  const after = computeFleetSummary(ALL_INDEX_ITEMS);
  expect(after.verifiedOperationalMwTotal).toBe(before.verifiedOperationalMwTotal);
  expect(after.verifiedPlannedMwTotal).toBe(before.verifiedPlannedMwTotal);
  expect(after.reportedOrProposedMwTotal).toBe(before.reportedOrProposedMwTotal);
  const index = new Map(ALL_INDEX_ITEMS.map(site => [site.id, site]));
  for (const fact of facts) {
    const site = getFacilityRecordById(fact.id)!;
    const metric = fact.metric === "ratedMw" || fact.metric === "annualElectricityMwh"
      ? site.power[fact.metric]! : site.waterAndCooling[fact.metric];
    expect(metric.value).toBe(fact.value);
    expect(site.sources.find(s => s.id === metric.sourceId)?.url).toBe(fact.source.url);
    expect(index.get(fact.id)).toEqual(recordToIndexItem(site));
  }
  expect(() => addEvidence(structuredClone(getFacilityRecordById(row.id)!), row)).toThrow(/duplicate/);
  expect(ALL_FACILITIES.length).toBe(index.size);
});

test("electricity use is searchable but never passes for MW", () => {
  const energyOnly = ALL_INDEX_ITEMS.filter(s => s.annualElectricityMwh != null && capacityMw(s) === null);
  expect(energyOnly.length).toBeGreaterThan(0);
  expect(filterFacilityIndex(energyOnly, new URLSearchParams("hasPower=1")).items).toEqual(energyOnly);
  expect(filterFacilityIndex(energyOnly, new URLSearchParams("minMw=0")).items).toEqual([]);
  const both = filterFacilityIndex(ALL_INDEX_ITEMS, new URLSearchParams("hasPower=1&hasWater=1")).items;
  expect(both.length).toBe(computeFleetSummary(ALL_INDEX_ITEMS).bothFacilityCount);
  const gaps = Array.from({ length: 14 }, (_, d) => indexGaps(ALL_INDEX_ITEMS, d)).flat();
  expect(gaps.map(s => s.id).sort()).toEqual(ALL_INDEX_ITEMS.filter(s => hasPowerFigure(s) !== hasWaterFigure(s)).map(s => s.id).sort());
});

test("operator parsers reject ambiguous sites, wrong buildings and generator ratings", () => {
  const html = "<h1>10 Oak Ave</h1><h2>Dallas (DFW1)</h2><p>8 MW Generator</p><b>450 kW</b> Critical IT Load";
  expect(dataBank(html, "DFW1", "10 Oak Ave")).toBe(0.45);
  expect(dataBank(html, "DFW10", "10 Oak Ave")).toBeUndefined();
  expect(dataBank(html, "DFW1", "12 Oak Ave")).toBeUndefined();
  expect(dataBank(html + " 22 MW Critical IT Load", "DFW1", "10 Oak Ave")).toBeUndefined();
  const site = { title: "ATL1", country: "USA", "url-alias": "/atl1", field_utility_power_capacity: [{ value: "4250" }] };
  const page = (facilities: unknown[]) => '<script id="__NEXT_DATA__">' + JSON.stringify({ props: {pageProps: {data: {facilities}}} }) + "</script>";
  expect([...digitalRealty(page([site])).values()]).toEqual([4.25]);
  expect(() => digitalRealty(page([site, site]))).toThrow(/Ambiguous/);
});

test("MCP text only generates review leads, never active links to private addresses", () => {
  const text = "Title: File\nURL: https://example.gov/1.pdf\nPublished: 2026-01-02\n100 MW and 21 million gallons";
  expect(toolText("event: message\ndata: " + JSON.stringify({result:{content:[{text}]}}))).toBe(text);
  expect(extractLeads(text + "\nTitle: Fake\nURL: http://127.0.0.1/")).toHaveLength(1);
  expect(figures(text)).toHaveLength(2);
  expect(() => toolText('{"result":{"isError":true}}')).toThrow();
});

test("only consistent, consecutive, bounded readings from an approved source can update one rating", () => {
  const first = nextSnapshot(receipt("2026-12-15"));
  expect(confirmedRecords(first).size).toBe(0);
  const second = nextSnapshot(receipt("2026-12-16"), first);
  const changed = confirmedRecords(second).get(row.id)!;
  expect(changed.power.ratedMw?.value).toBe(4.5);
  expect(changed.power.operationalMw.value).toBeNull();
  expect(getFacilityRecordById(row.id)!.power.ratedMw?.value).toBe(4);
  expect(confirmedRecords(nextSnapshot(receipt("2026-12-16", []), second)).get(row.id)).toEqual(changed);
  expect(confirmedRecords(nextSnapshot(receipt("2026-12-18"), first)).size).toBe(0);
  for (const bad of [{url:"https://example.com/"}, {value: 400}, {scope: "site" as const}, {value: 0}]) {
    const altered = [{...observation, ...bad}];
    const before = nextSnapshot(receipt("2026-12-15", altered));
    expect(confirmedRecords(nextSnapshot(receipt("2026-12-16", altered), before)).size).toBe(0);
  }
  const third = nextSnapshot(receipt("2026-12-17", [{...observation, value: 3}]), second);
  const fourth = nextSnapshot(receipt("2026-12-18", [{...observation, value: 3}]), third);
  expect(confirmedRecords(fourth).get(row.id)?.power.ratedMw?.value).toBe(4.5);
  expect(() => nextSnapshot(receipt("2026-12-16", [observation, observation]))).toThrow();
});

test("the research migration preserves existing audit history, grid data and signals", () => {
  const db = new Database(":memory:");
  db.exec(readFileSync("migrations/0001_live_observatory.sql", "utf8"));
  db.exec("INSERT INTO ingest_runs VALUES(1,'2026-12-14','live','{}'); INSERT INTO grid_snapshots VALUES('PJM', 'PJM', NULL, '{}', '2026-12-14'); INSERT INTO live_signals (id,stream,title,publisher,published_at,summary,url,epistemic,ingested_at) VALUES('1','peeringdb','site','PeeringDB','2026-12-14','changed','https://www.peeringdb.com','reported','2026-12-14')");
  const migration = readFileSync("migrations/0002_research_snapshots.sql", "utf8");
  db.exec(migration);
  db.exec(migration);
  for (const table of ["ingest_runs", "live_signals", "grid_snapshots"]) {
    expect(db.query("SELECT COUNT(*) AS n FROM " + table).get()).toEqual({ n: 1 });
  }
  db.close();
});

test("an annual disclosure keeps its own evidence type alongside a daily permit", () => {
  const mesa = ALL_INDEX_ITEMS.find(s => s.id === "meta-mesa")!;
  expect(mesa.waterEpistemic).toBe("permitted");
  expect(mesa.annualWaterEpistemic).toBe("disclosed");
  expect(mesa.annualWaterProjection).toBeFalse();
});
