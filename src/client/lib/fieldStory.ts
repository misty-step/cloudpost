import type { ImpactSeries } from "@shared/types";
import { isSafeHttpUrl } from "@shared/validate";

// The county's FY 2027 proposed budget includes three columns of actuals.
// Keep whole dollars for the division. The public equipment series rounds to $10,000.
const revenueTables = "https://www.loudoun.gov/DocumentCenter/View/219184/General-Fund-Revenue-and-Trends-PDF";
export const generalFundSource = revenueTables + "#page=3";
export const equipmentSource = revenueTables + "#page=4";
const actuals = [
  { year: 2023, equipment: 581_550_433, total: 2_359_867_662 },
  { year: 2024, equipment: 684_787_341, total: 2_665_127_665 },
  { year: 2025, equipment: 699_818_945, total: 2_842_741_733 },
];

export function fundShares(series: ImpactSeries[]) {
  const taxes = series.find(s => s.id === "loudoun-equipment" && s.place === "loudoun"
    && s.kind === "observed" && s.unit === "million USD");
  if (!taxes) return [];
  return actuals.flatMap(row => {
    const period = "FY " + row.year;
    const point = taxes.points.find(p => p.period === period);
    if (!point || (point.url ?? taxes.url) !== equipmentSource
      || point.value !== Number((row.equipment / 1e6).toFixed(2))) return [];
    return [{ ...row, period, share: 100 * row.equipment / row.total }];
  });
}

export const months = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

export function billingSample(series: ImpactSeries[]) {
  const bills = series.find(s => s.id === "bills-linked" && s.place === "prince-william"
    && s.kind === "observed" && s.unit === "million gal" && s.label === "38 matched addresses");
  if (!bills || !isSafeHttpUrl(bills.url)) return null;
  const volumes = months.map((_, i) => bills.points.find(p => p.period === "2025-" + String(i + 1).padStart(2, "0"))?.value);
  if (!volumes.every((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
    || !volumes[0]) return null;
  return { bills, volumes, ratio: volumes[5] / volumes[0] };
}

const announcements = [
  { date: "December 2024", period: "2024-12", url: "https://datacenters.atmeta.com/2024/12/hello-louisiana/" },
  { date: "July 2026", period: "2026-07", url: "https://datacenters.atmeta.com/2026/07/deepening-our-investment-in-richland-parish-louisiana/" },
];

export function richlandPlans(series: ImpactSeries[]) {
  const forecasts = series.filter(s => s.place === "richland" && s.unit === "jobs" && s.kind === "projection");
  const jobs = forecasts.find(s => s.id === "richland-jobs");
  const building = forecasts.find(s => s.id === "richland-construction");
  if (!jobs || !building) return [];
  return announcements.flatMap(plan => {
    const operations = jobs.points.find(p => p.period === plan.period);
    const peak = building.points.find(p => p.period === plan.period);
    if (!operations || !peak || !Number.isSafeInteger(operations.value) || !Number.isSafeInteger(peak.value)
      || operations.value <= 0 || peak.value <= 0) return [];
    return [{ ...plan, jobs: operations.value, peak: peak.value, state: operations.url ?? jobs.url }];
  });
}
