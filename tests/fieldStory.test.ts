import { expect, test } from "bun:test";
import { billingSample, fundShares, richlandPlans } from "../src/client/lib/fieldStory.ts";
import { localImpact } from "../src/shared/localImpact.ts";
import { communityReport } from "../src/worker/impact.ts";

test("the Loudoun graphic uses whole-dollar actuals from the matching source and fiscal year", () => {
  const rows = fundShares(localImpact);
  expect(rows.map(r => [r.year, r.share.toFixed(2)])).toEqual([[2023, "24.64"], [2024, "25.69"], [2025, "24.62"]]);
  expect(rows[2].share).toBe(100 * 699_818_945 / 2_842_741_733);
  const taxes = localImpact.find(s => s.id === "loudoun-equipment")!;
  expect(fundShares([{ ...taxes, kind: "projection" }])).toEqual([]);
  expect(fundShares([{ ...taxes, points: [{ period: "FY 2025", value: 700 }] }])).toEqual([]);
});

test("a missing bill stays missing and statement order does not affect comparison", () => {
  const bills = communityReport().series.find(s => s.id === "bills-linked")!;
  expect(billingSample([{ ...bills, points: [...bills.points].reverse() }])?.ratio).toBeCloseTo(8.54, 2);
  expect(billingSample([{ ...bills, points: bills.points.slice(0, 11) }])).toBeNull();
  expect(billingSample([{ ...bills, label: "All 52 addresses" }])).toBeNull();
});

test("Richland pairs both forecasts by announcement, never across years", () => {
  const plans = richlandPlans(localImpact);
  expect(plans.map(p => [p.jobs, p.peak])).toEqual([[500, 5000], [1000, 7500]]);
  expect(plans[0].state).not.toBe(plans[1].state);
  const incomplete = localImpact.map(s => s.id === "richland-construction" ? { ...s, points: s.points.slice(1) } : s);
  expect(richlandPlans(incomplete)).toEqual(plans.slice(1));
});
