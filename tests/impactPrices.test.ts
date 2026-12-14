import { expect, test } from "bun:test";
import { decodeImpactPrices, impactPrices } from "../src/shared/impactPrices";
import baseline from "../src/shared/impactPricesData.json";
import areas from "../src/shared/areas.json";
import { isSafeHttpUrl } from "../src/shared/validate";

test("annual US, state and DC prices reconcile with EIA's residential series", () => {
  const states = impactPrices.filter(s => /^residential-[A-Z]{2}$/.test(s.id));
  expect(states.length).toBe(52);
  expect(new Set(states.map(s => s.place)).size).toBe(52);
  for (const item of states) {
    expect(item.points[0].period).toBe("1970");
    expect(item.points.at(-1)?.period).toBe(String(baseline.through));
    expect(item.points.length).toBe(baseline.through - 1969);
    expect(item.unit).toBe("¢/kWh");
  }
  const point = (place: string, year: string) =>
    states.find(s => s.place === place)?.points.find(p => p.period === year)?.value;
  expect(point("US", "1970")).toBe(2.22);
  expect(point("US", "2025")).toBe(17.23);
  expect(point("VA", "2025")).toBe(15.28);
  expect(point("DC", "2025")).toBeGreaterThan(0);
});

test("a single county can have multiple state-wide service series with different price changes", () => {
  const records = impactPrices.filter(s => s.place === "loudoun");
  expect(records.length).toBe(2);
  const years = records.map(s => s.points.filter(p => ["2023", "2024"].includes(p.period)).map(p => p.value));
  expect(years).toEqual([[13.92, 14.09], [13.92, 11.57]]);
  for (const s of records) {
    expect(s.scope).toContain("across VA");
    expect(s.points[0].period).toBe("2016");
    expect(s.topic).toBe("electricity-price");
  }
});

test("the national model keeps historical estimates separate from scenarios", () => {
  expect(impactPrices.find(s => s.kind === "estimate")?.points).toEqual([{ period: "2024", value: 192 }]);
  expect(impactPrices.find(s => s.kind === "projection")?.points.map(p => p.period)).toEqual(["2028", "2030"]);
  expect(new Set(impactPrices.map(s => s.id)).size).toBe(impactPrices.length);
  for (const s of impactPrices) expect(isSafeHttpUrl(s.url)).toBe(true);
});

test("the remote price decoder rejects changed history, partial releases and extra keys", () => {
  expect(decodeImpactPrices(baseline)).toEqual(impactPrices);
  for (const change of [
    { through: baseline.through - 1 }, { through: 9999 },
    { source: "alternate publisher" }, { states: { ...baseline.states, US: [] } },
    { states: { ...baseline.states, VA: baseline.states.VA.map(() => 2.2) } },
    { utilities: {} }, { utilities: { ...baseline.utilities, "GA-4432": [NaN] } },
    { utilities: { ...baseline.utilities, extra: [] } },
  ]) expect(decodeImpactPrices({ ...baseline, ...change })).toBeNull();
  expect(decodeImpactPrices(null)).toBeNull();
});

test("each utility link stays inside its state and points to one contiguous service history", () => {
  const regional = impactPrices.filter(s => /^residential-.+-[0-9]+$/.test(s.id));
  const groups = areas.groups as Record<string, { state: string }>;
  expect(new Set(regional.map(s => s.place)).size).toBeGreaterThan(400);
  const failures = regional.filter(s =>
    !groups[s.place] || !s.scope.endsWith("across " + groups[s.place].state) ||
    !s.points.every((p, i) => p.period === String(2016 + i) && p.value > 0));
  expect(failures.map(s => s.id)).toEqual([]);
  expect(regional.filter(s => s.place === "west-des-moines").map(s => s.id))
    .toEqual(["residential-west-des-moines-12341"]);
});
