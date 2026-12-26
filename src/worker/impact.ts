import { waterRates } from "../shared/waterRates.ts";
import { nationalContext, billSeries, payrollSeries, validPayrolls } from "../shared/context.ts";
import { decodeImpactPrices, impactPrices } from "../shared/impactPrices.ts";
import { milestones, buildingImpact, campusImpact } from "../shared/milestones.ts";
import { localImpact } from "../shared/localImpact.ts";
import { localArea, STATE_NAMES } from "../shared/query.ts";
import type { ImpactResponse } from "../shared/types.ts";
import { isCalendarDate } from "../shared/validate.ts";

const HOME_PREVIEW_SERIES_IDS = new Set([
  "loudoun-equipment",
  "bills-linked",
  "richland-jobs",
  "richland-construction",
]);

export function communityReport(raw?: unknown): ImpactResponse {
  const release = raw as {day?: string; prices?: unknown; jobs?: unknown} | undefined;
  const prices = decodeImpactPrices(release?.prices);
  const current = prices && release?.day && isCalendarDate(release.day) && Date.parse(release.day) <= Date.now() &&
    validPayrolls(release.jobs) ? { day: release.day, prices, jobs: release.jobs } : null;
  return {
    refreshed: current?.day ?? null,
    series: [...buildingImpact, ...billSeries, ...localImpact, ...campusImpact, ...waterRates, ...nationalContext,
      ...(current?.prices ?? impactPrices), ...payrollSeries(current?.jobs)],
    milestones,
  };
}

export function normalizeImpactPlace(raw: string): string | null {
  const key = raw.trim();
  if (!key) return null;
  const id = key.length === 2 ? key.toUpperCase() : key.toLowerCase();
  if (id === "US" || Object.hasOwn(STATE_NAMES, id) || localArea(id)) return id;
  return null;
}

export function scopeImpactResponse(
  report: ImpactResponse,
  place: string,
  scope: "home" | "place",
  stateSiteIds?: Set<string>,
  against?: string | null,
): ImpactResponse {
  if (scope === "home") {
    return {
      refreshed: report.refreshed,
      series: report.series.filter(s => s.place === "US" || HOME_PREVIEW_SERIES_IDS.has(s.id)),
      milestones: [],
      local: report.local ? { day: report.local.day, records: [] } : undefined,
      scope,
    };
  }

  const area = localArea(place);
  const siteIds = area ? new Set(area.sites) : stateSiteIds;
  const local = report.local;
  return {
    refreshed: report.refreshed,
    // Include national and state baselines, and any explicitly linked utility.
    series: report.series.filter(s => s.place === place || s.place === area?.state || s.place === "US" ||
      (s.topic === "electricity-price" && (!localArea(s.place) || s.id === against))),
    milestones: siteIds ? report.milestones.filter(m => siteIds.has(m.site)) : report.milestones,
    local: local && place !== "US" ? {
      day: local.day,
      records: local.records.filter(r => r.place === place || localArea(r.place)?.state === place),
    } : local,
    scope,
  };
}

let last: { at: number; report: ImpactResponse } | undefined;
export async function liveCommunity() {
  if (last && Date.now() - last.at < 15 * 60_000) return last.report;
  const url = "https://raw.githubusercontent.com/misty-step/cloudpost/codex/community-evidence/latest.json";
  let report: ImpactResponse | undefined;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: "manual" });
    if (res.ok) report = communityReport(await res.json());
  } catch { /* Keep the last validated publication with its original date. */ }
  if (!report?.refreshed) report = last?.report ?? communityReport();
  last = { at: Date.now(), report };
  return report;
}
