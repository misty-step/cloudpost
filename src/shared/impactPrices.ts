import baseline from "./impactPricesData.json";
import providerIndex from "./impactPricesProviders.json";
import type { ImpactSeries } from "./types.ts";

// Annual EIA releases change the end year. Fixed start years make gaps detectable.
// "place" chooses where to surface a provider. The scope always spans that
// provider's residential customers within the indicated state.
const knownNames: Record<string, string> = {
  "VA-19876": "Virginia Electric & Power",
  "VA-13640": "Northern Virginia Electric Cooperative",
  "IA-12341": "MidAmerican Energy",
  "GA-4432": "Coweta-Fayette Electric Membership Corporation",
  "LA-11241": "Entergy Louisiana",
};
const preferred = Object.keys(knownNames);
const codes = new Set(preferred);
const utilities: Record<string, { name: string; places: string[] }> = providerIndex;
const providerKeys = [...preferred, ...Object.keys(utilities).filter(key => !codes.has(key))];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Never take source links, strings or render instructions from the research branch.
// Require complete state series. A provider that stopped reporting can end early.
function complete(
  raw: unknown, known: Record<string, number[]>, start: number, through: number, allowShorter = false,
): raw is Record<string, number[]> {
  if (!isRecord(raw) || Object.keys(raw).length !== Object.keys(known).length) return false;
  for (const [key, prior] of Object.entries(known)) {
    const series = raw[key];
    const length = through - start + 1;
    if (!Array.isArray(series) || series.length > length ||
        series.length < (allowShorter ? prior.length : length)) return false;
    for (let i = 0; i < series.length; i++) {
      const value = series[i];
      if (typeof value !== "number" || !(value > 0 && value < 200) ||
          Number(value.toFixed(2)) !== value || (i < prior.length && value !== prior[i])) return false;
    }
  }
  return true;
}

function points(values: number[], start: number) {
  return values.map((value, i) => ({ period: String(start + i), value }));
}

const nationalUse: ImpactSeries[] = [
  {
    id: "us-data-center-electricity", place: "US", topic: "electricity",
    label: "Data center electricity use", scope: "US data centers, excluding cryptocurrency mining",
    kind: "estimate", unit: "TWh",
    note: "Berkeley Lab estimates 4.7% of US electricity use in 2024 from equipment shipments, power use and cooling models. This is the last historical year in the study.",
    source: "Berkeley Lab · 2025 update, p. 8",
    url: "https://www.energy.gov/documents/united-states-data-center-energy-usage-report-2025-update#page=10",
    points: [{ period: "2024", value: 192 }],
  },
  {
    id: "us-data-center-forecast", place: "US", topic: "electricity",
    label: "Projected data center electricity use", scope: "US data centers, excluding cryptocurrency mining",
    kind: "projection", unit: "TWh",
    note: "Berkeley Lab’s reference case depends on chip shipments and how hard servers run. Its 2030 scenarios span 521 to 843 TWh. The reference case implies 11.8% of projected US electricity use.",
    source: "Berkeley Lab · 2025 update, pp. 8–9",
    url: "https://www.energy.gov/documents/united-states-data-center-energy-usage-report-2025-update#page=10",
    points: [{ period: "2028", value: 464 }, { period: "2030", value: 649 }],
  },
];

function series(states: Record<string, number[]>, providers: Record<string, number[]>): ImpactSeries[] {
  const rows: ImpactSeries[] = [];
  for (const [place, values] of Object.entries(states)) {
    rows.push({
      id: "residential-" + place, place, topic: "electricity-price",
      label: "Residential electricity price", scope: place + " · all residential electricity sales",
      unit: "¢/kWh", kind: "observed",
      note: "EIA’s annual average price for delivered electricity, in the cents of each year. It reflects sales volume, generation and delivery costs, taxes and fees. The trend alone cannot tell us what data centers changed.",
      source: "US EIA · annual sales by state and sector",
      url: "https://www.eia.gov/electricity/data/state/",
      points: points(values, 1970),
    });
  }
  for (const key of providerKeys) {
    const [state, number] = key.split("-");
    const { name: published, places } = utilities[key];
    const name = knownNames[key] ?? published;
    const history = points(providers[key], 2016);
    for (const place of places) {
      rows.push({
        id: "residential-" + place + "-" + number, place, topic: "electricity-price",
        label: name + " residential price", scope: name + " · bundled residential service across " + state,
        unit: "¢/kWh", kind: "observed",
        note: "Residential revenue divided by electricity sold, in nominal cents. Covers supply and delivery together across this provider’s state territory. The annual EIA records use the same utility number throughout. These prices cannot isolate data center effects.",
        source: "US EIA · Form 861, sales to ultimate customers, utility " + number,
        url: "https://www.eia.gov/electricity/data/eia861/",
        points: history,
      });
    }
  }
  return [...rows, ...nationalUse];
}

export function decodeImpactPrices(raw: unknown): ImpactSeries[] | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { through, states, utilities: providers } = raw;
  if (typeof through !== "number" || !Number.isInteger(through) || through < baseline.through ||
      through >= new Date().getUTCFullYear() ||
      !complete(states, baseline.states, 1970, through) ||
      !complete(providers, baseline.utilities, 2016, through, true)) return null;
  return series(states, providers);
}

export const impactPrices: ImpactSeries[] = series(baseline.states, baseline.utilities);
