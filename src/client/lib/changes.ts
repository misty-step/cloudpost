import { snapshot, type Topic, type Visit, type Checksums } from "@shared/visit";
import type { FacilityIndexItem, ImpactResponse } from "@shared/types";

export type VisitHistory = Map<string, Visit | null>;

function readVisit(raw: string | null): Visit | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    const valid = (obj: unknown) => !!obj && typeof obj === "object" && !Array.isArray(obj) &&
      Object.values(obj).every(Number.isInteger);
    return valid(value?.report) && (!value.local || valid(value.local)) ? value : null;
  } catch {
    return null;
  }
}

export function changesSinceVisit(store: Pick<Storage, "getItem" | "setItem">, history: VisitHistory,
  place: string, data: ImpactResponse, sites: FacilityIndexItem[]): Topic[] {
  const key = "cloudpost:visit:v1:" + place;
  // Keep the first comparison alive through StrictMode, place changes and
  // opening a topic and returning to the same landing page.
  const latest = readVisit(store.getItem(key));
  if (!history.has(place)) history.set(place, latest);
  const then = history.get(place);
  const now = data.visit ?? snapshot(place, data, sites);
  // An unavailable local edition says nothing about the state of its records.
  store.setItem(key, JSON.stringify({...now, local:now.local ?? latest?.local}));
  if (!then) return [];
  const changes = new Set<Topic>();
  function compare(before: Checksums, after: Checksums) {
    for (const key of Object.keys(after) as Topic[]) {
      if (after[key] !== before[key]) changes.add(key);
    }
  }
  compare(then.report, now.report);
  if (then.local && now.local) compare(then.local, now.local);
  return [...changes];
}
