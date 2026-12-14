import { useCallback, type ReactNode } from "react";
import { ArrowUpRight, Building2, CloudSun, Droplets, X, Zap } from "lucide-react";
import type { FacilityDetailApiResponse, FacilityIndexItem } from "@shared/types";
import { isProposalFacilityItem } from "@shared/fleet";
import { fetchFacilityDetail } from "../lib/api";
import { RATING_LABEL, COOLING_LABELS, formatDischargeCfs, formatTempPair, INTERCONNECTION_LABELS, WATERSHED_STRESS_LABELS } from "../lib/format";
import { amount, asOf, freshness, gridLabel, metricAmount, operator, ReadingTime, Refresh, siteStage, useReading } from "./Evidence";

interface Props {
  facilities: FacilityIndexItem[];
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
}

type Row = [string, (site: FacilityIndexItem, data?: FacilityDetailApiResponse) => ReactNode];

export function ComparisonModal({ facilities, onSelect, onRemove }: Props) {
  const ids = facilities.map(f => f.id).join(",");
  const load = useCallback((refresh: boolean, signal: AbortSignal) => Promise.all(
    ids.split(",").map(id => fetchFacilityDetail(id, refresh, signal).catch(() => null))
  ), [ids]);
  const reading = useReading(load);
  const missing = reading.loading ? "Loading…" : "Unavailable";
  const groups: {label: string; icon: typeof Zap; rows: Row[]}[] = [
    {label:"Power", icon:Zap, rows:[
      ["Operating", f => amount(f.operationalMw, "MW", f.operationalMwEpistemic)],
      ["Full build-out", f => <span className={isProposalFacilityItem(f) ? "cp-warning" : undefined}>
        {amount(f.totalPlannedMw, "MW", f.totalPlannedMwEpistemic)}
        {isProposalFacilityItem(f) && <small className="cp-warning">Proposed</small>}
      </span>],
      ["Capacity rating", f => f.ratingScope ? <>{amount(f.ratedMw ?? null, "MW", f.ratingEpistemic)}<small>{RATING_LABEL[f.ratingScope]}</small></> : "Undisclosed"],
      ["Annual electricity", f => <>{amount(f.annualElectricityMwh ?? null, "MWh", f.electricityEpistemic ?? "undisclosed")}
        {f.electricityAsOf && <small>Year ending {asOf(f.electricityAsOf)}</small>}</>],
    ]},
    {label:"Water and cooling", icon:Droplets, rows:[
      ["Daily water", f => amount(f.peakOrAvgWaterMgd, "M gal/day", f.waterEpistemic, f.waterProjection)],
      ["Annual water", (f, d) => d ? <>{metricAmount(d.facility.waterAndCooling.annualWaterMgy)}
        {f.annualWaterAsOf && <small>As of {asOf(f.annualWaterAsOf)}</small>}</> : missing],
      ["Cooling", f => COOLING_LABELS[f.coolingArchitecture]],
      ["Water stress", f => f.catalogTier === "registry" ? "Unknown" : WATERSHED_STRESS_LABELS[f.watershedStress]],
    ]},
    {label:"Site and permits", icon:Building2, rows:[
      ["Operator", operator],
      ["Connection", f => INTERCONNECTION_LABELS[f.interconnectionStatus]],
      ["Permits", (f, d) => f.catalogTier === "registry" ? "Check registry" : d?.facility.regulatory.permittingStage ?? missing],
      ["Record reviewed", f => asOf(f.lastVerified)],
    ]},
    {label:"Nearby conditions", icon:CloudSun, rows:[
      ["Wet-bulb estimate", (_, d) => {
        if (!d) return missing;
        const w = d.telemetry.weather;
        return <>{formatTempPair(w.wetBulbF, w.wetBulbC)}<ReadingTime reading={w} /></>;
      }],
      ["River flow", (_, d) => {
        if (!d) return missing;
        const h = d.telemetry.hydrology;
        return <>{formatDischargeCfs(h.dischargeCfs)}<ReadingTime reading={h} /></>;
      }],
      ["Regional demand", (_, d) => {
        const g = d?.gridSnapshot;
        return g ? <>{gridLabel(g)} · {amount(freshness(g) === "Unavailable" ? null : g.demandMw, "MW")}<ReadingTime reading={g} /></> : missing;
      }],
    ]},
  ];
  return <div className="cp-reader cp-compare">
    <p className="cp-scope">Full build-out can include operating power. Water figures use millions of gallons.</p>
    <table aria-label="Site comparison">
      <thead><tr>
        <th scope="col">Site</th>
        {facilities.map(f => <th key={f.id} scope="col">
          <button type="button" className="cp-open" onClick={() => onSelect(f.id)}>{f.name} <ArrowUpRight size={14} aria-hidden /></button>
          <small>{f.city}, {f.state}</small>
          <small>{siteStage(f)}</small>
          <button className="cp-remove" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.id)}><X size={13} aria-hidden />Remove</button>
        </th>)}
      </tr></thead>
      {groups.map(({label: group,icon:Icon,rows}) => <tbody key={group}>
        <tr className={Icon === Droplets ? "cp-band cp-water" : "cp-band"}><th scope="rowgroup" colSpan={facilities.length + 1}><Icon size={15} aria-hidden />{group}</th></tr>
        {rows.map(([label, render]) => <tr key={label}>
          <th scope="row">{label}</th>
          {facilities.map(f => <td key={f.id}>{render(f, reading.data?.find(d => d?.facility.id === f.id) ?? undefined)}</td>)}
        </tr>)}
      </tbody>)}
    </table>
    <div className="cp-row">
      <small>Select a site name to check sources.</small>
      <Refresh {...reading} />
    </div>
  </div>;
}
