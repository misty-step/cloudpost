import { waterRates } from "../shared/waterRates.ts";
import { nationalContext, billSeries, payrollSeries, validPayrolls } from "../shared/context.ts";
import { decodeImpactPrices, impactPrices } from "../shared/impactPrices.ts";
import { milestones, buildingImpact, campusImpact } from "../shared/milestones.ts";
import { localImpact } from "../shared/localImpact.ts";
import type { ImpactResponse } from "../shared/types.ts";
import { isCalendarDate } from "../shared/validate.ts";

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
