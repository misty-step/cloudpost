import { expect, test } from "bun:test";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import { buildingImpact, campusImpact, milestones } from "../src/shared/milestones.ts";
import county from "../src/shared/milestones-loudoun.json";
import { localArea } from "../src/shared/query.ts";
import { isCalendarDate, isSafeHttpUrl } from "../src/shared/validate.ts";

test("dated evidence identifies a catalog listing, source and valid event period", () => {
  const sites = new Set(ALL_INDEX_ITEMS.map(s => s.id));
  const unique = new Set<string>();
  for (const m of milestones) {
    expect(sites.has(m.site)).toBe(true);
    expect(isSafeHttpUrl(m.url)).toBe(true);
    expect(m.source.trim()).not.toBe("");
    expect(m.date).toMatch(/^\d{4}(-\d{2}(-\d{2})?)?$/);
    expect(isCalendarDate(m.date + "-01-01".slice(0, 10 - m.date.length))).toBe(true);
    expect(m.date < "1990").toBe(false);
    unique.add([m.site, m.date, m.topic, m.event].join("/"));
    if (m.event === "completed" || m.event === "opened") expect(m.kind).not.toBe("plan");
  }
  expect(unique.size).toBe(milestones.length);
  expect(new Set(milestones.map(m => m.event)).size).toBe(7);
  expect(milestones.some(m => m.topic === "noise" && m.kind === "plan")).toBe(true);
  expect(milestones.some(m => m.topic === "noise" && m.kind === "reported")).toBe(true);
});

test("Loudoun counts the entire dated inventory separately from spatial matches", () => {
  const { points } = buildingImpact[0];
  expect(points.reduce((n, item) => n + item.value, 0)).toBe(197);
  expect(points.find(i => i.period === "2019")?.value).toBe(21);
  expect(points.at(-1)).toEqual({period: "2026", value: 6});
  expect(county.permits.length).toBeGreaterThan(100);
  expect(new Set(county.permits.map(p => p.site)).size).toBe(county.permits.length);
  expect(new Set(county.permits.map(p => p.permit)).size).toBe(county.permits.length);
  for (const p of county.permits) {
    const entries = milestones.filter(m => m.site === p.site && m.source.endsWith(p.permit));
    expect(entries.map(m => m.event)).toEqual(p.final ? ["permitted", "completed"] : ["permitted"]);
    expect(entries.every(m => m.date <= county.asOf && m.url.includes(p.permit))).toBe(true);
    if (p.final) expect(p.issued <= p.final).toBe(true);
  }
  // Conflicting registry street numbers and conflicting build year vs final date.
  expect(county.permits.some(p => p.site === "im3-va-amazon-iad-10" || p.site === "im3-va-amazon-iad-32")).toBe(false);
});

test("campus observations keep unreported years blank and use withdrawals consistently", () => {
  expect(campusImpact.every(s => localArea(s.place) && isSafeHttpUrl(s.url))).toBe(true);
  expect(campusImpact.find(s => s.id === "meta-water-04013")?.points).toEqual([
    { period: "2024", value: 15 }, { period: "2025", value: 81 },
  ]);
  expect(campusImpact.find(s => s.id === "meta-electricity-19153")?.points.at(-1)?.value).toBe(2124570);
});
