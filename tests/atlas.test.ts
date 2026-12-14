import { expect, test } from "bun:test";
import { DEFAULT_FILTERS } from "../src/client/lib/constants";
import { filterFacilities, buildFacilityExportUrl } from "../src/client/lib/filters";
import { ALL_INDEX_ITEMS } from "../src/data";
import { handleRequest } from "../src/worker";
import type { FacilityIndexItem } from "../src/shared/types";

test("a zero threshold includes disclosed zeroes but never unknown power", () => {
  const sites = filterFacilities(ALL_INDEX_ITEMS, { ...DEFAULT_FILTERS, minMw: 0 });
  expect(sites.some(site => site.operationalMw === 0)).toBeTrue();
  expect(sites.filter(site => site.totalPlannedMw === null && site.operationalMw === null && site.ratedMw == null).length).toBe(0);
});

test("the map search and its actual GeoJSON download select exactly the same sites", async () => {
  for (const term of ["Louisiana", "Richland", "Google", "MISO", "unfindable-project"]) {
    const filters = { ...DEFAULT_FILTERS, q: term };
    const sites = filterFacilities(ALL_INDEX_ITEMS, filters);
    if (term === "Louisiana") expect(sites.some(site => site.state === "LA")).toBeTrue();
    const response = await handleRequest(new Request("https://example.org" + buildFacilityExportUrl("geojson", filters)));
    const data = await response.json() as { features: {properties: FacilityIndexItem}[] };
    expect(new Set(data.features.map(f => f.properties.id))).toEqual(new Set(sites.map(s => s.id)));
  }
});

test("a listing alone cannot establish operation, grid connection or verification", () => {
  const listings = ALL_INDEX_ITEMS.filter(site => site.catalogTier === "registry" && !site.sourceTags.includes("curated"));
  expect(listings.length).toBeGreaterThan(0);
  expect(listings.every(site => site.lifecycleStatus === "unknown" && site.interconnectionStatus === "unknown")).toBeTrue();
  expect(filterFacilities(listings, { ...DEFAULT_FILTERS, verifiedOnly: true })).toEqual([]);
});

test("a power purchase agreement or generator rating cannot establish campus load", () => {
  expect(ALL_INDEX_ITEMS.some(site => site.id === "constellation-crane-tmi")).toBeFalse();
  expect(ALL_INDEX_ITEMS.find(site => site.id === "homer-city-energy-campus")).toMatchObject({
    operationalMw: null, totalPlannedMw: null,
  });
});
