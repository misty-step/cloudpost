import { hasPowerFigure, hasWaterFigure } from "./fleet.ts";
import { localArea } from "./query.ts";
import type { FacilityIndexItem, ImpactResponse, ImpactTopic } from "./types.ts";

export type Topic = ImpactTopic | "noise";
export type Checksums = Partial<Record<Topic, number>>;
export type Visit = { report: Checksums; local?: Checksums };

// One compact checksum per topic. Order and freshness stamps can change every
// night even when the underlying figures and events are identical.
function collection() {
  const rows = new Map<Topic, string[]>();
  function add(topic: Topic, ...values: unknown[]) {
    if (!rows.has(topic)) rows.set(topic, []);
    rows.get(topic)!.push(JSON.stringify(values));
  }
  function digest() {
    const result: Checksums = {};
    for (const [topic, entries] of rows) {
      let hash = 2166136261;
      for (const row of entries.sort()) {
        for (let i = 0; i < row.length; i++) hash = Math.imul(hash ^ row.charCodeAt(i), 16777619);
      }
      result[topic] = hash;
    }
    return result;
  }
  return {add, digest};
}

export function snapshot(place: string, data: ImpactResponse, sites: FacilityIndexItem[]): Visit {
  const report = collection();
  const ids = new Set(sites.map(s=>s.id));
  for (const s of sites) {
    report.add("buildings", s.id, s.lifecycleStatus);
    if (hasPowerFigure(s)) report.add("electricity", s.id, s.operationalMw, s.operationalMwEpistemic,
      s.totalPlannedMw, s.totalPlannedMwEpistemic, s.ratedMw, s.ratingEpistemic, s.ratingScope,
      s.annualElectricityMwh, s.electricityEpistemic);
    if (hasWaterFigure(s)) report.add("water", s.id, s.peakOrAvgWaterMgd, s.waterEpistemic,
      s.waterProjection, s.annualWaterMgy, s.annualWaterEpistemic, s.annualWaterProjection);
  }
  for (const m of data.milestones) {
    if (ids.has(m.site)) report.add(m.topic === "development" ? "buildings" : m.topic,
      m.site, m.date, m.event, m.kind, m.text);
  }
  for (const s of data.series) {
    if (s.place !== place) continue;
    for (const p of s.points) report.add(s.topic, s.id, s.unit, s.kind, p.period, p.value);
  }
  const result: Visit = {report:report.digest()};
  if (data.local) {
    const local = collection();
    for (const r of data.local.records) {
      if (place !== "US" && place !== r.place && place !== localArea(r.place)?.state) continue;
      local.add(r.topic, r.place, r.site, r.kind, r.kind === "reference" ? null : r.date,
        r.title, r.text, r.value, r.unit);
    }
    result.local = local.digest();
  }
  return result;
}
