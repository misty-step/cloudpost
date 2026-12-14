import { expect, test } from "bun:test";
import { nightlySites, syncIndex } from "../scripts/research";
import { ALL_INDEX_ITEMS, getFacilityRecordById } from "../src/data";
import type { FacilityRecord } from "../src/shared/types";
import dossiersJson from "../src/data/flagship-dossiers.json" with { type: "json" };

const dossiers = dossiersJson as FacilityRecord[];

test("one rotation covers every record and visits active projects at least weekly", () => {
  const week = new Set<string>();
  const quarter = new Set<string>();
  for (let day = 0; day < 90; day++) {
    const batch = nightlySites(ALL_INDEX_ITEMS, day);
    expect(new Set(batch.map(site => site.id)).size).toBe(batch.length);
    for (const { id } of batch) {
      if (day < 7) week.add(id);
      quarter.add(id);
    }
  }
  expect(quarter).toEqual(new Set(ALL_INDEX_ITEMS.map(site => site.id)));
  expect(ALL_INDEX_ITEMS.filter(site =>
    ((site.lifecycleStatus !== "operational" && site.lifecycleStatus !== "unknown") || site.moratoriumOrLitigationActive) && !week.has(site.id)
  )).toEqual([]);
});

test("every published row agrees with its source, with no second census or implicit date change", () => {
  expect(syncIndex(ALL_INDEX_ITEMS, dossiers)).toEqual(ALL_INDEX_ITEMS);
  const [first, ...rest] = dossiers;
  const updated = structuredClone(first);
  updated.power.totalPlannedMw = { ...updated.power.totalPlannedMw, epistemic: "reported", value: 250 };
  const result = syncIndex(ALL_INDEX_ITEMS, [updated, ...rest]);
  expect(result.find(row => row.id === first.id)).toMatchObject({totalPlannedMw: 250, totalPlannedMwEpistemic: "reported"});
  expect(result.filter(row => row.id !== first.id)).toEqual(ALL_INDEX_ITEMS.filter(row => row.id !== first.id));
});

test("incomplete input, untraceable claims and undated sources cannot refresh the index", () => {
  const [first, ...rest] = structuredClone(dossiers);
  expect(() => syncIndex(ALL_INDEX_ITEMS, rest)).toThrow(/missing/i);
  first.power.totalPlannedMw.sourceId = "no-evidence";
  expect(() => syncIndex(ALL_INDEX_ITEMS, [first, ...rest])).toThrow(/sourceId/);
  first.power.totalPlannedMw.sourceId = first.sources[0].id;
  first.sources[0].date = "";
  expect(() => syncIndex(ALL_INDEX_ITEMS, [first, ...rest])).toThrow(/date/i);
});

test("metric dates preserve month precision but reject invalid calendar values", () => {
  const input = structuredClone(dossiers);
  const metric = input[0].power.operationalMw;
  for (const date of ["2024-02", "2024-02-29"]) {
    metric.asOf = date;
    expect(() => syncIndex(ALL_INDEX_ITEMS, input)).not.toThrow();
  }
  for (const date of ["unknown", "2026-13", "2026-02-29", "2026-01-01T00:00Z"]) {
    metric.asOf = date;
    expect(() => syncIndex(ALL_INDEX_ITEMS, input)).toThrow(/asOf/);
  }
});

test("reviewing a registry entry preserves linked IDs and actual footprint coverage", () => {
  const site = ALL_INDEX_ITEMS.find(row => row.catalogTier === "registry" &&
    row.sourceTags.includes("peeringdb") && row.sourceTags.includes("epa_echo") && row.mappedPolygonCount > 0)!;
  const draft = structuredClone(getFacilityRecordById(site.id)!);
  const sync = () => syncIndex(ALL_INDEX_ITEMS, [...dossiers, draft]);
  const metadata = draft.registryMetadata!;
  for (const field of ["peeringDbFacId", "epaRegistryId"] as const) {
    draft.registryMetadata = { ...metadata, [field]: null };
    expect(sync).toThrow(new RegExp(field));
  }
  delete draft.registryMetadata;
  expect(sync).toThrow(/registry/i);
  draft.registryMetadata = { ...metadata, mappedPolygonCount: 0 };
  expect(sync).toThrow(/footprint/i);
  delete draft.registryMetadata.mappedPolygonCount;
  expect(sync().find(row => row.id === site.id)?.mappedPolygonCount).toBe(site.mappedPolygonCount);
  draft.footprintCoverage = "point_only";
  expect(sync).toThrow(/footprint/i);
});

test("registry changes link by facility ID even when names match a different building", async () => {
  const { fetchLivePulseFeed } = await import("../src/worker/pulse");
  const facilities = [100, 101].map(id => ({
    ...dossiers[0],
    id: `denver-${id}`,
    city: "Denver",
    state: "CO",
    name: "A company with multiple Denver buildings",
    registryMetadata: { peeringDbFacId: id },
  }));
  const feed = await fetchLivePulseFeed({}, {
    facilities, refresh: true, window: "all", stream: "peeringdb",
    fetchFn: (async (url: string) => url.includes("peeringdb.com")
      ? Response.json({ data: [100, 102].map(id => ({
        id, name: facilities[0].name, city: "Denver", state: "CO", updated: "2026-12-12",
      })) })
      : new Response(null, { status: 503 })) as typeof fetch,
  });
  expect(feed.items.find(item => item.peeringDbFacId === 100)?.matchedFacilityIds).toEqual(["denver-100"]);
  expect(feed.items.find(item => item.peeringDbFacId === 102)?.matchedFacilityIds).toEqual([]);
});
