import type { ImpactSeries } from "./types.ts";
import sample from "./waterRatesData.json";

// City names are matched to a single county in the Texas Comptroller directory.
// A county is only a way to find a municipal example, never a service boundary.
export const waterRates: ImpactSeries[] = Object.entries(sample).map(([place, { city, bills }]) => ({
  id: "tx-water-" + place,
  place,
  topic: "water-price",
  label: city + " water bill",
  scope: city + ", TX · Residential, 5,000 gallons",
  unit: "USD / month",
  kind: "tariff",
  note: "One municipal example selected for the length of its survey record. Cities reported the monthly cost for 5,000 gallons of water, excluding sewer. Gaps are omitted. Meter terms can vary. The figures cannot establish countywide prices or the effect of data centers.",
  source: "Texas Municipal League · Annual city surveys",
  url: "https://www.tml.org/229/Water-Wastewater-Survey-Results",
  points: Object.entries(bills).map(([period, { value, report, page }]) => ({
    period,
    value,
    url: "https://www.tml.org/Archive.aspx?ADID=" + report + (page ? "#page=" + page : ""),
  })),
}));
