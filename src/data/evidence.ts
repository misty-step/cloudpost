import { isCalendarDate, isSafeHttpUrl } from "../shared/validate.ts";
import type { EpistemicStatus, FacilityRecord, FacilitySource, RatingScope } from "../shared/types.ts";

const units = { ratedMw: "MW", annualElectricityMwh: "MWh", annualWaterMgy: "MGY", peakOrAvgWaterMgd: "MGD" };

export interface SiteEvidence {
  id: string;
  metric: keyof typeof units;
  scope?: RatingScope;
  value: number;
  epistemic: Exclude<EpistemicStatus, "undisclosed" | "estimated">;
  basis: string;
  asOf: string;
  reviewed: string;
  projection?: boolean;
  source: Omit<FacilitySource, "id">;
}

// Enrich one registry record without changing its identity, status or source links.
export function addEvidence(site: FacilityRecord, row: SiteEvidence, origin: "bundle" | "nightly" = "bundle") {
  const { id, metric, scope, value, epistemic, basis, asOf, reviewed, source } = row;
  const sourceId = (origin === "bundle" ? "evidence-" : "nightly-") + metric;
  if (id !== site.id || !Object.hasOwn(units, metric) || !Number.isFinite(value) || value < 0 ||
      !basis.trim() || !isCalendarDate(reviewed) || !isCalendarDate(source.date) ||
      !source.publisher.trim() || !source.title.trim() || !isSafeHttpUrl(source.url) ||
      site.sources.some(s => s.id === sourceId)) {
    throw new Error(`Invalid or duplicate ${metric} evidence for ${id}`);
  }
  const claim = { value, unit: units[metric], epistemic, asOf, basis, sourceId, ...(row.projection && { projection: true }) };
  if (metric === "ratedMw") {
    if (!scope || value === 0 || row.projection) throw new Error("Invalid rating for " + id);
    site.power.ratedMw = { ...claim, scope };
  } else if (metric === "annualElectricityMwh") {
    site.power.annualElectricityMwh = claim;
  } else {
    if (origin === "bundle" && site.waterAndCooling[metric].value !== null) throw new Error("Conflicting water claim for " + id);
    site.waterAndCooling[metric] = claim;
  }
  site.sources.push({ ...source, id: sourceId });
  if (site.lastVerified < reviewed) site.lastVerified = reviewed;
  if (!site.lastUpdated || site.lastUpdated < reviewed) site.lastUpdated = reviewed;
}
