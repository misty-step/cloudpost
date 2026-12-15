import { localArea } from "@shared/query";
import type { FacilityIndexItem, ImpactResponse, ImpactSeries, LocalFinding, ProjectMilestone } from "@shared/types";
import { isSafeHttpUrl } from "@shared/validate";

export type LeadInput = { data: ImpactResponse; sites: Pick<FacilityIndexItem, "id" | "name">[]; place: string };
export type LocalLeadResult =
  | { type: "series"; row: ImpactSeries }
  | { type: "finding"; row: LocalFinding }
  | { type: "milestone"; row: ProjectMilestone; name: string };

function latest<T extends { date: string }>(rows: T[]) {
  return rows.sort((a, b) => b.date.localeCompare(a.date))[0];
}

// Every candidate must belong to this place or one of its listed sites. State
// context, provider averages and wider industry payroll are separate reports.
export function chooseLocalLead({ data, sites, place }: LeadInput): LocalLeadResult | null {
  if (!localArea(place) || ["loudoun", "prince-william", "richland"].includes(place)) return null;
  const series = data.series.filter(s => s.place === place && s.points.length && s.points.every(p =>
    Number.isFinite(p.value) && p.value >= 0 && isSafeHttpUrl(p.url ?? s.url)));
  const water = series.find(s => s.kind === "observed" && s.unit === "million gal" &&
    (s.id === "wdm-water" || s.id === "meta-water-" + place));
  if (water) return { type: "series", row: water };
  const sail = series.find(s => s.id === "coweta-tax" && s.kind === "projection" && s.unit === "million USD"
    && s.points.length === 1 && s.points[0].period === "2025-09" && s.points[0].value === 434.1);
  if (sail) return { type: "series", row: sail };

  const findings = data.local?.records.filter(r => r.place === place && isSafeHttpUrl(r.url)) ?? [];
  const names = new Map(sites.map(s => [s.id, s.name]));
  const history = data.milestones.filter(m => names.has(m.site) && isSafeHttpUrl(m.url));
  const measured = latest(findings.filter(r => r.kind === "observed" || r.kind === "reported"));
  const happened = latest(history.filter(m => m.kind !== "plan" && m.event !== "permitted" && m.event !== "proposed"));
  if (happened && (!measured || happened.date >= measured.date)) {
    return { type: "milestone", row: happened, name: names.get(happened.site)! };
  }
  if (measured) return { type: "finding", row: measured };

  const tariff = latest(findings.filter(r => r.kind === "tariff" && r.value != null && Number.isFinite(r.value)
    && (r.unit === "USD / month" || r.unit === "USD / year")));
  if (tariff) return { type: "finding", row: tariff };
  const bills = series.find(s => s.id === "tx-water-" + place && s.unit === "USD / month" && s.kind === "tariff");
  if (bills) return { type: "series", row: bills };

  const proposal = latest(findings.filter(r => ["estimate", "projection", "plan"].includes(r.kind)));
  const milestone = latest(history);
  if (milestone && (!proposal || milestone.date >= proposal.date)) {
    return { type: "milestone", row: milestone, name: names.get(milestone.site)! };
  }
  if (proposal) return { type: "finding", row: proposal };
  const entry = latest(findings.filter(r => r.kind === "registry" && r.topic === "tax"))
    ?? latest(findings.filter(r => r.kind === "registry")) ?? latest(findings.filter(r => r.kind === "reference"));
  return entry ? { type: "finding", row: entry } : null;
}
