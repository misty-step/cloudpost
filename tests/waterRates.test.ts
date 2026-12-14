import { expect, test } from "bun:test";
import { communities } from "../src/shared/query.ts";
import { isSafeHttpUrl } from "../src/shared/validate.ts";
import { waterRates } from "../src/shared/waterRates.ts";

test("municipal water examples keep the service and survey scope visible", () => {
  expect(waterRates.length).toBeGreaterThanOrEqual(25);
  expect(new Set(waterRates.map(row => row.place)).size).toBe(waterRates.length);
  for (const row of waterRates) {
    expect(communities[row.place].state).toBe("TX");
    expect(row.scope).toContain("5,000 gallons");
    expect(row.kind).toBe("tariff");
    expect(row.points.length).toBeGreaterThanOrEqual(3);
    for (const point of row.points) {
      expect(point.value).toBeGreaterThan(0);
      expect(isSafeHttpUrl(point.url ?? "")).toBe(true);
      if (point.period !== "2026") expect(point.url).toContain("#page=");
    }
  }
});

test("5,000-gallon residential fees survive both PDF layouts and the workbook, without filling missed years", () => {
  const groom = waterRates.find(row => row.place === "48065")!;
  expect(groom.label).toBe("Groom water bill");
  expect(groom.points.map(p => p.value)).toEqual([21.2, 21.5, 22, 22.3, 22.8, 23.1, 23.6, 26.1, 29.6, 34.6]);
  const mckinney = waterRates.find(row => row.place === "48085")!;
  expect(mckinney.points.map(p => p.period)).toEqual(["2017", "2018", "2019", "2020", "2021", "2023", "2025"]);
  expect(mckinney.points.at(-1)?.value).toBe(43.05);
});
