import { describe, expect, test } from "bun:test";
import { ALL_INDEX_ITEMS } from "../src/data/catalog.ts";
import { snapshot } from "../src/shared/visit.ts";
import { localArea } from "../src/shared/query.ts";
import { handleRequest } from "../src/worker/index.ts";
import type {
  FacilitiesIndexApiResponse,
  FacilitiesSummaryApiResponse,
  ImpactResponse,
  StoryEdition,
} from "../src/shared/types.ts";

describe("Scoped summary and place API endpoints", () => {
  test("GET /api/facilities?view=summary returns compact pins with full fleet summary", async () => {
    const [fullRes, summaryRes] = await Promise.all([
      handleRequest(new Request("https://example.org/api/facilities?view=index")),
      handleRequest(new Request("https://example.org/api/facilities?view=summary")),
    ]);
    expect(fullRes.status).toBe(200);
    expect(summaryRes.status).toBe(200);

    const fullText = await fullRes.text();
    const summaryText = await summaryRes.text();
    const full = JSON.parse(fullText) as FacilitiesIndexApiResponse;
    const summary = JSON.parse(summaryText) as FacilitiesSummaryApiResponse;

    expect(summary.summary).toEqual(full.summary);
    expect(summary.pins.length).toBe(full.facilities.length);
    expect(summary.pins.length).toBeGreaterThan(2200);
    // Compact summary must be at least 20x smaller than full index
    expect(summaryText.length).toBeLessThan(fullText.length / 20);
    for (const [state, lng, lat] of summary.pins.slice(0, 25)) {
      expect(typeof state).toBe("string");
      expect(state.length).toBe(2);
      expect(Number.isFinite(lng)).toBe(true);
      expect(Number.isFinite(lat)).toBe(true);
    }
  });

  test("GET /api/facilities?view=index&area=loudoun&omit=regions scopes sites and omits ISO polygons", async () => {
    const res = await handleRequest(
      new Request("https://example.org/api/facilities?view=index&area=loudoun&omit=regions"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as FacilitiesIndexApiResponse;
    expect(body.facilities.map(site => site.id).sort()).toEqual([...localArea("loudoun")!.sites].sort());
    expect(body.isoRegions.features).toEqual([]);
  });

  test("GET /api/impact?place=US&scope=home returns lean homepage series without dropping local day", async () => {
    const [fullRes, homeRes] = await Promise.all([
      handleRequest(new Request("https://example.org/api/impact")),
      handleRequest(new Request("https://example.org/api/impact?place=US&scope=home")),
    ]);
    expect(fullRes.status).toBe(200);
    expect(homeRes.status).toBe(200);

    const fullText = await fullRes.text();
    const homeText = await homeRes.text();
    const full = JSON.parse(fullText) as ImpactResponse;
    const home = JSON.parse(homeText) as ImpactResponse;

    expect(home.scope).toBe("home");
    expect(home.visit).toEqual(snapshot("US", full, ALL_INDEX_ITEMS));
    expect(home.milestones).toEqual([]);
    expect(home.local?.day).toBe(full.local?.day);
    expect(home.local?.records).toEqual([]);
    expect(home.series.some(s => s.place === "US")).toBe(true);
    expect(home.series.some(s => s.id === "loudoun-equipment")).toBe(true);
    expect(home.series.some(s => s.id === "bills-linked")).toBe(true);
    expect(home.series.some(s => s.id === "richland-jobs")).toBe(true);
    expect(home.series.some(s => s.id === "richland-construction")).toBe(true);
    expect(homeText.length).toBeLessThan(fullText.length / 50);
  });

  test("GET /api/impact?place=loudoun scopes series, milestones, and local findings to place", async () => {
    const res = await handleRequest(new Request("https://example.org/api/impact?place=loudoun"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as ImpactResponse;
    expect(body.scope).toBe("place");
    expect(body.series.some(s => s.id === "loudoun-equipment")).toBe(true);
    expect(body.series.some(s => s.id === "loudoun-water")).toBe(true);
    expect(body.series.some(s => s.id === "richland-jobs")).toBe(false);
    expect(body.local?.records.every(r => r.place === "loudoun")).toBe(true);
  });

  test("state views retain precisely the local findings, project history and linked provider", async () => {
    const full = await (await handleRequest(new Request("https://example.org/api/impact"))).json() as ImpactResponse;
    const against = full.series.find(s => s.topic === "electricity-price" && localArea(s.place)?.state === "VA")!;
    const res = await handleRequest(new Request("https://example.org/api/impact?place=va&against=" + encodeURIComponent(against.id)));
    const state = await res.json() as ImpactResponse;
    const ids = new Set(ALL_INDEX_ITEMS.filter(site => site.state === "VA").map(site => site.id));
    expect(state.milestones).toEqual(full.milestones.filter(m => ids.has(m.site)));
    expect(state.local?.records).toEqual(full.local?.records.filter(r => r.place === "VA" || localArea(r.place)?.state === "VA"));
    expect(state.series).toContainEqual(against);
    expect(state.series.filter(s => s.place === "VA")).toEqual(full.series.filter(s => s.place === "VA"));
  });

  test("GET /api/stories?scope=home and ?place=loudoun return lean slices while preserving metadata", async () => {
    const [fullRes, homeRes, loudounRes] = await Promise.all([
      handleRequest(new Request("https://example.org/api/stories")),
      handleRequest(new Request("https://example.org/api/stories?scope=home")),
      handleRequest(new Request("https://example.org/api/stories?place=loudoun")),
    ]);
    expect(fullRes.status).toBe(200);
    expect(homeRes.status).toBe(200);
    expect(loudounRes.status).toBe(200);

    const fullText = await fullRes.text();
    const homeText = await homeRes.text();
    const full = JSON.parse(fullText) as StoryEdition;
    const home = JSON.parse(homeText) as StoryEdition;
    const loudoun = (await loudounRes.json()) as StoryEdition;

    expect(home.scope).toBe("home");
    expect(home.stories.length).toBeLessThanOrEqual(2);
    expect(home.commitments.length).toBe(full.commitments.length);
    const expectedLocalCount =
      3 + full.stories.filter(s => s.kind !== "inventory" && s.kind !== "context").length;
    expect(home.localStoryCount).toBe(expectedLocalCount);
    expect(homeText.length).toBeLessThan(fullText.length / 10);

    expect(loudoun.scope).toBe("place");
    expect(loudoun.stories.every(s => s.place === "loudoun")).toBe(true);
    expect(loudoun.commitments.every(c => c.place === "loudoun")).toBe(true);
  });

  test("rejects unknown place or scope parameters safely", async () => {
    const badImpactPlace = await handleRequest(
      new Request("https://example.org/api/impact?place=__proto__"),
    );
    expect(badImpactPlace.status).toBe(400);

    const badImpactScope = await handleRequest(
      new Request("https://example.org/api/impact?place=US&scope=everything"),
    );
    expect(badImpactScope.status).toBe(400);

    const badStoriesPlace = await handleRequest(
      new Request("https://example.org/api/stories?place=toString"),
    );
    expect(badStoriesPlace.status).toBe(400);

    const badStoriesScope = await handleRequest(
      new Request("https://example.org/api/stories?scope=invalid"),
    );
    expect(badStoriesScope.status).toBe(400);
  });
});
