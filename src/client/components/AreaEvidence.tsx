import { useState } from "react";
import { classifyFacilityMwSplit, hasWaterFigure, hasPowerFigure } from "@shared/fleet";
import { localArea, placeName } from "@shared/query";
import type { ImpactSeries, FacilityIndexItem } from "@shared/types";
import { listings, mapUrl, number, siteUrl } from "../lib/community";
import { LIFECYCLE_ORDER } from "../lib/constants";
import { LIFECYCLE_LABELS } from "../lib/format";
import { annualPeriod, Source } from "./Evidence";

type Area = { place: string; sites: FacilityIndexItem[] };

export function Stages({place, sites}: Area) {
  const stages = LIFECYCLE_ORDER.map(status => ({status, n:sites.filter(s=>s.lifecycleStatus===status).length}))
    .filter(s=>s.n).sort((a,b)=>b.n-a.n);
  return <div className="breakdown">
    <p>We have a snapshot of project stages here. A full construction history is unavailable. Choose a stage to inspect its records on the map.</p>
    {stages.map(({status,n})=><a key={status} href={mapUrl(place)+"&status="+status}>
      <span>{LIFECYCLE_LABELS[status]}</span>
      <span className="meter"><i style={{width:n/sites.length*100+"%"}}/></span>
      <b>{number(n)} ↗</b></a>)}
    <p>Counts refer to catalog listings. A registry listing alone cannot establish an opening date. <a href="/?impact=loudoun&topic=buildings">See a dated building inventory →</a></p>
  </div>;
}

function facts(site: FacilityIndexItem, water: boolean) {
  if (water) {
    if (site.annualWaterMgy != null && site.annualWaterAsOf) return number(site.annualWaterMgy)+"M gal · "+
      (site.annualWaterProjection ? "projection" : annualPeriod(site.annualWaterAsOf));
    return number(site.peakOrAvgWaterMgd!)+"M gal/day"+(site.waterProjection ? " projected" : "");
  }
  if (site.annualElectricityMwh != null && site.electricityAsOf) return number(site.annualElectricityMwh)+" MWh · "+annualPeriod(site.electricityAsOf);
  const split = classifyFacilityMwSplit(site);
  if (split.verifiedOperationalMw != null) return number(split.verifiedOperationalMw)+" MW operating";
  if (split.verifiedPlannedMw != null) return number(split.verifiedPlannedMw)+" MW at build-out";
  if (split.reportedOrProposedMw != null) return number(split.reportedOrProposedMw)+" MW reported or proposed";
  return number(site.ratedMw!)+" MW rating";
}

export function LocalFigures({sites, place, water}: Area & {water: boolean}) {
  const matched = sites.filter(water ? hasWaterFigure : hasPowerFigure);
  if (!matched.length) return null;
  return <details className="site-facts">
    <summary>{placeName(place)} · {listings(matched.length)} with {water ? "water" : "power"} figures</summary>
    <p>{water ? "Water figures can be billed supply, withdrawals, consumption or projections." :
      "MW describes capacity. MWh describes electricity over a period."} Open a site to check its source, units and scope.</p>
    {matched.slice(0,6).map(s=><a key={s.id} href={siteUrl(s.id)}><span>{s.name}</span><b>{facts(s,water)} ↗</b></a>)}
    <a href={mapUrl(place)+(water ? "&hasWater=1" : "&hasPower=1")}>See all on the map →</a>
  </details>;
}

export function PriceSpread({series, period}: {series: ImpactSeries[]; period:string}) {
  const [direction,setDirection] = useState("fall");
  const [query,setQuery] = useState("");
  const before = String(Number(period)-1);
  const pairs = new Map<string, {s:ImpactSeries; first:number; last:number; state:string}>();
  for (const s of series) {
    if (s.topic !== "electricity-price") continue;
    const area = localArea(s.place);
    if (!area) continue;
    const id = area.state + "-" + s.id.split("-").at(-1);
    if (pairs.has(id)) continue;
    const first = s.points.find(p=>p.period === before)?.value;
    const last = s.points.find(p=>p.period === period)?.value;
    if (first != null && last != null) pairs.set(id,{s,first,last,state:area.state});
  }
  if (!pairs.size) return null;
  const rows = [...pairs.values()];
  const lower = rows.filter(p=>p.last<p.first).length;
  const higher = rows.filter(p=>p.last>p.first).length;
  const selected = rows.filter(p=>direction==="fall" ? p.last<p.first : direction==="rise" ? p.last>p.first : p.last===p.first)
    .filter(p=>(p.s.label+" "+p.state+" "+placeName(p.state)).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Math.abs(b.last/b.first-1)-Math.abs(a.last/a.first-1));
  return <details className="site-facts">
    <summary>Across the US · {lower} of {pairs.size} provider prices fell from {before} to {period}</summary>
    <p>Each provider counts once per state. This sample covers bundled residential service in areas with atlas listings. It gives a small cooperative and a large utility the same weight. Price changes alone cannot establish a data center effect. <Source url="https://www.eia.gov/electricity/data/eia861/">EIA Form 861</Source></p>
    <div className="metric-controls">
      <label>Price movement<select value={direction} onChange={e=>setDirection(e.target.value)}>
        <option value="fall">Fell ({lower})</option><option value="rise">Rose ({higher})</option><option value="flat">Unchanged ({pairs.size-lower-higher})</option>
      </select></label>
      <label>Filter providers<input type="search" placeholder="Name or state" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    <p>{Math.min(selected.length,10)} of {selected.length} results by largest percentage change. Select a provider to open one of its service areas.</p>
    {selected.slice(0,10).map(({s,first,last,state})=><a key={s.id} href={"/?impact="+s.place+"&topic=electricity-price&metric="+s.id+"&since="+before+"&period="+period}>
      <span>{s.label.replace(" residential price","")}, {state}</span>
      <b>{first.toFixed(2)} → {last.toFixed(2)} ¢/kWh</b></a>)}
  </details>;
}
