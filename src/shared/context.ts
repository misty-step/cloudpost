import areas from "./areas.json";
import employment from "./employment.json";
import { communities, placeName } from "./query.ts";
import type { ImpactSeries } from "./types.ts";

const fips = new Map(Object.entries({ ...areas.states, US: "US000" }).map(([place, id]) => [id, place]));
for (const [place, area] of Object.entries(communities)) {
  if (area.fips.length === 5) fips.set(area.fips, place);
}

type Payrolls = Record<string, Record<string, number>>;
export function validPayrolls(data: unknown): data is Payrolls {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const years = Object.keys(data);
  if (years.length < Object.keys(employment).length || years.length > new Date().getUTCFullYear() - 2015) return false;
  return Object.entries(data).every(([year, rows], i) => {
    if (year !== String(2015 + i) || !rows || typeof rows !== "object" || rows.US000 < 100000 ||
      !Object.hasOwn(rows, "US000") || Object.keys(rows).length < 100) return false;
    const prior = (employment as Payrolls)[year];
    if (prior && Object.keys(prior).length !== Object.keys(rows).length) return false;
    return Object.entries(rows).every(([id, n]) => fips.has(id) && typeof n === "number" &&
      Number.isSafeInteger(n) && n >= 0 && n <= 5000000 && (!prior || prior[id] === n));
  });
}

export function payrollSeries(release: Payrolls = employment) {
  const result: ImpactSeries[] = [];
  for (const [id, place] of fips) {
    const points = Object.entries(release).flatMap(([period, values]) => values[id] == null ? [] :
      [{ period, value: values[id], url: "https://data.bls.gov/cew/data/api/" + period + "/a/industry/518210.csv" }]);
    if (!points.length) continue;
    result.push({
      id: "industry-" + place, place, topic: "jobs", label: "Computing and hosting jobs",
      scope: placeName(place) + " · Private employers", unit: "jobs", kind: "observed",
      note: "Annual average payroll employment in NAICS 518210, including web hosting and data processing. This broader industry count cannot isolate jobs created by data centers. Missing or suppressed years are omitted.",
      source: "Bureau of Labor Statistics · QCEW", url: "https://www.bls.gov/cew/additional-resources/open-data/", points,
    });
  }
  return result;
}

export const nationalContext: ImpactSeries[] = [
  {
    id: "water-cpi", place: "US", topic: "water-price", label: "Water and sewer price index",
    scope: "US city average · All urban consumers", unit: "index points", kind: "observed",
    note: "June CPI for water and sewerage maintenance, with 1982–84 set to 100. This national price index is unadjusted for seasonality and cannot explain a specific household’s bill.",
    source: "Bureau of Labor Statistics · CUUR0000SEHG01",
    url: "https://api.bls.gov/publicAPI/v2/timeseries/data/CUUR0000SEHG01?startyear=2017&endyear=2026",
    points: [531.685,549.461,567.442,583.204,602.795,626.248,657.110,689.664,724.990,761.856]
      .map((value, i) => ({period: String(2017 + i), value})),
  },
  {
    id: "us-water", place: "US", topic: "water", label: "Direct water consumption",
    scope: "US data centers · On site", unit: "billion liters", kind: "estimate",
    note: "Two modeled benchmarks from the 2024 national study. These estimates exclude indirect water use for electricity generation. Years in between are omitted.",
    source: "Berkeley Lab · 2024 study, pp. 54–55",
    url: "https://eta-publications.lbl.gov/sites/default/files/2024-12/us_data_center_energy_usage_report_lbnl-2001637_0.pdf#page=55",
    points: [{ period: "2014", value: 21.2 }, { period: "2023", value: 66 }],
  }
];

import bills from "./bills.json";
export const billSeries: ImpactSeries[] = ([
  ["linked", "38 matched addresses", "June’s bills were 8.5 times January’s. Each address has twelve bills matching a Cloudpost annual record. This sample covers 73% of the 52 full-year addresses and only 20% of their gallons."],
  ["all", "All 52 full-year addresses", "The July peak includes unresolved addresses. One unverified service address accounts for 73% of the volume. The file cannot establish that all these gallons went to data centers."],
  ["remainder", "51 addresses without the largest bill", "Omitting the unresolved 13051 Rollins Ford Road shifts the peak back to June. Thirteen other addresses remain unassigned. This tests how sensitive the result is to which bills are included."],
  ["amazon", "Amazon IAD-11", "7510 Mason King Court. June’s billed volume was roughly 65 times January’s. The bills cannot tell us what caused the change."],
  ["equinix", "Equinix DC14", "7400 Infantry Ridge Road. June and January each came to about 1.23 million gallons despite the seasonal variation at other addresses."],
] as const).map(([key, label, note]) => ({
  id: "bills-" + key, label, note: note + " Statement months can span meter periods. Billed supply differs from consumption.",
  topic: "water", place: "prince-william", unit: "million gal", kind: "observed", scope: "Prince William Water · 2025 billing sample",
  source: "Data Center Water Leaks · billing file", url: "https://www.datacenterwaterleaks.com/data/wateruse.csv",
  points: bills[key].map((value, i) => ({ period: "2025-" + String(i + 1).padStart(2, "0"), value })),
}));
