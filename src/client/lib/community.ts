import { communities, localArea, placeName, placeParams, STATE_NAMES } from "@shared/query";
import type { ImpactTopic, ImpactSeries, ImpactResponse, ProjectMilestone } from "@shared/types";

export const topics = {
  buildings: "Buildings", water: "Water use", electricity: "Power use",
  "electricity-price": "Electricity prices", "water-price": "Water prices", jobs: "Jobs", tax: "Taxes",
} satisfies Record<ImpactTopic, string>;

export const features = ["US", "loudoun", "prince-william", "west-des-moines", "coweta", "richland"];
const aliases = new Map(features.map(id => [localArea(id)?.fips, id]));
function plain(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[.'’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bsaint\b/g, "st").replace(/^usa$/, "us");
}
const placeIndex = [...features, ...Object.keys(STATE_NAMES), ...Object.keys(communities)
  .filter(id=>!features.includes(id)).sort((a,b)=>placeName(a).localeCompare(placeName(b)))].map(id => {
    const area = localArea(id);
    const name = plain(placeName(id));
    const key = plain(area?.fips ?? id);
    const state = area && plain(STATE_NAMES[area.state]);
    const terms = [name, key, state].filter(Boolean).join(" ").split(" ");
    return {id,name,key,terms,state,abbr:area?.state.toLowerCase()};
  });
export function findPlaces(query: string) {
  const text = plain(query);
  if (!text) return placeIndex.map(p=>p.id);
  const words = text.split(" ");
  const matches = placeIndex.filter(p=>words.every(q => p.terms.some(t => t.startsWith(q))));
  function rank(p: typeof placeIndex[number]) {
    if (p.key === text || p.name === text) return 0;
    if (p.name.startsWith(text)) return 1;
    if (p.abbr && (words.at(-1)===p.abbr || text.endsWith(" " + p.state))) return 2;
    return 3;
  }
  return matches.sort((a,b)=>rank(a)-rank(b)).map(p=>p.id);
}
export const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
export const listings = (n: number) => number(n) + (n === 1 ? " listing" : " listings");
export function communityId(input: string) {
  const key = input.trim();
  if (!key) return "loudoun";
  const id = key.length === 2 ? key.toUpperCase() : key.toLowerCase();
  return aliases.get(id) ?? (placeName(id) ? id : "US");
}
export const mapUrl = (place: string) => place === "US" ? "/?map=1" : "/?" + placeParams(place);
export const siteUrl = (id: string) => "/?facility=" + encodeURIComponent(id);
export const monthLabel = (p: string) => /^\d{4}-\d{2}$/.test(p)
  ? new Date(p + "-01").toLocaleString("en-US", { month:"short", timeZone:"UTC" }) : p;

export function relevantSeries(series: ImpactSeries[], place: string, topic: ImpactTopic) {
  const state = localArea(place)?.state;
  const levels = [...new Set([place, state, "US"].filter(Boolean))];
  return levels.flatMap(id => series.filter(s => s.place === id && s.topic === topic));
}
export function chartComparison(series: ImpactSeries[], primary: ImpactSeries, requested: string | null) {
  if (primary.topic !== "electricity-price") return [];
  return series.filter(s => s.topic === primary.topic && s.id !== primary.id &&
    (s.id === requested || s.place === primary.place || !localArea(s.place)));
}
export function seriesName(s: ImpactSeries) {
  return placeName(s.place) + " · " + s.label;
}

export function projectDates(records: ProjectMilestone[], sites: {id: string}[], requested: string | null) {
  const ids = new Set(sites.map(site => site.id));
  const dates = {opened: new Map<string, string>(), completed: new Map<string, string>()};
  for (const {event, site, date, kind} of records) {
    if ((event !== "opened" && event !== "completed") || kind === "plan" || !ids.has(site)) continue;
    const previous = dates[event].get(site);
    if (!previous || date < previous) dates[event].set(site, date);
  }
  const basis = requested === "completed" || requested === "opened" ? requested :
    dates.completed.size > dates.opened.size ? "completed" : "opened";
  return {basis, dated: dates[basis]};
}

export function defaultTopic(place: string): ImpactTopic {
  switch (place) {
    case "loudoun": return "buildings";
    case "prince-william": case "west-des-moines": return "water";
    case "coweta": return "tax";
    case "richland": return "jobs";
    case "US": return "electricity";
    default: return "electricity-price";
  }
}

export async function readCommunity(_: boolean, signal: AbortSignal): Promise<ImpactResponse> {
  const response = await fetch("/api/impact", {signal});
  if (!response.ok) throw new Error("Community evidence unavailable");
  return response.json();
}
