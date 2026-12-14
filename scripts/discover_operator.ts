import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import type { Ambiguity, Finding } from "../src/data/publication.ts";
import registry from "../src/data/registry-details.json" with { type: "json" };
import evidence from "../src/data/site-evidence.json" with { type: "json" };
import { isSafeHttpUrl } from "../src/shared/validate.ts";

const origin = "https://www.digitalrealty.com";
const directory = origin + "/data-centers";
const streets = registry as Record<string, { streetAddress?: string }>;
const ratedPages = new Set(evidence.filter(e => e.metric === "ratedMw").map(e => e.source.url));
type Result = { claims: Finding[]; review: Ambiguity[]; failures: string[] };
type Building = {
  title: string;
  node_id: string;
  country?: string;
  "url-alias"?: string;
  field_site_code_location?: Field;
  field_latitude?: Field;
  field_longitude?: Field;
  field_address_location?: Field;
  field_utility_power_capacity?: Field;
};
type Field = { value: string }[];

function data(html: string) {
  const json = html.match(/<script\b[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]+?)<\/script>/)?.[1];
  if (!json) throw new Error("Missing Digital Realty page data");
  return JSON.parse(json).props.pageProps.data;
}

function single(field?: Field) {
  return Array.isArray(field) && field.length === 1 && typeof field[0]?.value === "string"
    ? field[0].value.trim() : "";
}

function location(row: Building) {
  const lng = single(row.field_longitude);
  const lat = single(row.field_latitude);
  return [lng ? Number(lng) : NaN, lat ? Number(lat) : NaN];
}

function meters([x, y]: number[], [lon, lat]: number[]) {
  return 111320 * Math.hypot((x - lon) * Math.cos(lat * Math.PI / 180), y - lat);
}

function kw(row: Building) {
  const value = single(row.field_utility_power_capacity);
  return /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : 0;
}

function normalize(address: string) {
  const abbreviations: Record<string, string> = {
    avenue: "ave", boulevard: "blvd", drive: "dr", road: "rd", street: "st", place: "pl",
    parkway: "pkwy", north: "n", south: "s", west: "w", east: "e",
  };
  return address.trim().toLowerCase().replaceAll(".", "").split(/\s+/)
    .map(word => abbreviations[word] ?? word).join(" ");
}

async function load(url: string) {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(18000),
    headers: { "User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.text();
}

// A code and a coordinate alone can point to the building next door. The
// directory omits civic addresses, so require the full building specification.
export async function discoverOperator(day: string, read = load): Promise<Result> {
  const result: Result = { claims: [], review: [], failures: [] };
  let rows: Building[];
  try {
    rows = data(await read(directory)).facilities;
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== "object") ||
        !rows.some(r => r.country === "USA" && kw(r) > 0))
      throw new Error("No US utility capacities in the directory");
  } catch (error) {
    result.failures.push(directory + " — " + String(error).slice(0, 160));
    return result;
  }
  const sites = ALL_INDEX_ITEMS.filter(s => s.operator.toLowerCase() === "digital realty");
  for (const row of rows) {
    const code = row.title;
    if (row.country !== "USA" || typeof code !== "string" || !/^[A-Z]{2,4}\d{1,3}$/.test(code) || !kw(row)) continue;
    const alias = row["url-alias"] ?? "";
    if (typeof alias !== "string") continue;
    const url = origin + alias;
    if (!/^\/data-centers\/americas\/[a-z0-9-]+\/[a-z0-9]+$/.test(alias) ||
        !alias.endsWith("/" + code.toLowerCase()) || !isSafeHttpUrl(url) || ratedPages.has(url)) continue;
    const matching = sites.filter(s => s.name.toUpperCase().split(/\W+/).includes(code));
    if (matching.length !== 1) continue;
    const site = matching[0];
    const { id } = site;
    const street = streets[id]?.streetAddress;
    if (!street || site.ratedMw != null || site.operationalMw != null || site.totalPlannedMw != null ||
        !(meters(location(row), site.coordinates) <= 220)) continue;
    const flag = (reason: string) => result.review.push({ id, reason: code + " — " + reason, url });
    if (rows.filter(r => r.title === code && r.country === "USA").length !== 1) {
      if (!result.review.some(issue => issue.id === id)) flag("The operator lists multiple buildings for one code");
      continue;
    }
    try {
      const detail: Building = data(await read(url));
      const address = single(detail.field_address_location).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();
      if (!address || !detail.title || !detail.node_id || !row.node_id || !kw(detail) ||
          !single(detail.field_site_code_location) || !single(row.field_site_code_location) ||
          !Number.isFinite(meters(location(detail), site.coordinates))) {
        throw new Error("Incomplete Digital Realty building specification");
      }
      if (detail.title !== code || detail.node_id !== row.node_id ||
          single(detail.field_site_code_location) !== code || single(row.field_site_code_location) !== code ||
          meters(location(detail), location(row)) > 30 || meters(location(detail), site.coordinates) > 220) {
        flag("The building code or coordinates disagree across the directory and building page");
        continue;
      }
      // Retain suite and building designators. Missing street punctuation is fine.
      const postal = address.replace(/,\s*/g, " ").replace(/\s+\d{5}(?:-\d{4})?$/, "");
      if (normalize(postal) !== normalize(street + " " + site.city + " " + site.state)) {
        flag("The operator lists " + address.slice(0, 150) + " and the registry lists " + street + ", " + site.city + ", " + site.state);
        continue;
      }
      if (kw(row) !== kw(detail)) {
        flag("Directory and building utility capacities disagree");
        continue;
      }
      result.claims.push({
        id, method: "operator", metric: "ratedMw", scope: "utility", value: kw(detail) / 1000,
        reviewed: day, asOf: day, epistemic: "disclosed",
        identity: "The Digital Realty code, operator, street, city, state and coordinates match the registry.",
        basis: "Digital Realty lists " + kw(detail) + " kW of utility capacity for " + code + " at " + address +
          " in both the directory and the building specification. The date is the retrieval date.",
        source: { title: code + " | " + street + " | Digital Realty", publisher: "Digital Realty",
          kind: "operator_disclosure", date: day, url },
      });
    } catch (error) {
      result.failures.push(url + " — " + String(error).slice(0, 160));
    }
  }
  return result;
}
