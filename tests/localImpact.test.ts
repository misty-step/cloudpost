import { expect, test } from "bun:test";
import { localImpact } from "../src/shared/localImpact.ts";
import { placeName } from "../src/shared/query.ts";
import { isSafeHttpUrl } from "../src/shared/validate.ts";

function series(id: string) {
  const match = localImpact.find(row => row.id === id);
  if (!match) throw new Error("Missing series " + id);
  return match;
}

test("each local series has one known geography and a resolvable citation at every point", () => {
  expect(new Set(localImpact.map(row => row.id)).size).toBe(localImpact.length);
  for (const row of localImpact) {
    expect(placeName(row.place)).toBeTruthy();
    expect(row.scope && row.unit && row.source && row.note).toBeTruthy();
    expect(isSafeHttpUrl(row.url)).toBe(true);
    expect(row.points.length).toBeGreaterThan(0);
    let prior = "";
    for (const point of row.points) {
      expect(point.period).toMatch(/^(FY )?\d{4}(-(?:0[1-9]|1[0-2]))?$/);
      expect(point.period > prior).toBe(true);
      expect(Number.isFinite(point.value)).toBe(true);
      expect(isSafeHttpUrl(point.url ?? row.url)).toBe(true);
      prior = point.period;
    }
  }
});

test("Loudoun keeps separate water supplies and avoids treating budget proposals as tax receipts", () => {
  expect(series("loudoun-water").points).toEqual([{ period: "2025", value: 2.6 }]);
  expect(series("loudoun-reclaimed").points).toEqual([{ period: "2025", value: 2 }]);
  expect(series("loudoun-equipment").points.find(p => p.period === "FY 2025")?.value).toBe(699.82);
  expect(series("loudoun-equipment").points.some(p => p.value === 794.78)).toBe(false);
  expect(series("loudoun-tax").points).toContainEqual({ period: "FY 2026", value: 1200 });
});

test("rates keep their tariff basis and the historical source for earlier years", () => {
  for (const [id, latest] of [["pw-rate", 4.4], ["loudoun-rate", 3.37], ["wdm-rate", 6.98]] as const) {
    const rate = series(id);
    expect(rate.kind).toBe("tariff");
    expect(rate.unit).toBe("USD / 1,000 gal");
    expect(rate.points.find(p => p.period.endsWith("2026"))?.value).toBe(latest);
    expect(rate.points[0].url).toBeDefined();
  }
});

test("revisions to construction and operating plans stay separate from reported or modeled jobs", () => {
  for (const id of ["richland-construction", "richland-jobs", "coweta-jobs", "coweta-tax"]) {
    expect(series(id).kind).toBe("projection");
  }
  expect(series("richland-construction").points.map(p => p.value)).toEqual([5000, 7500]);
  expect(series("richland-jobs").points.map(p => p.value)).toEqual([500, 1000]);
  expect(series("pw-jobs").kind).toBe("estimate");
  expect(series("va-jobs").points.map(p => p.value)).toEqual([1350, 792, 1197, 1610]);
  expect(series("va-exemption").kind).toBe("estimate");
});
