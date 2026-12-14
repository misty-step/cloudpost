import { useState } from "react";
import { ChevronDown, ChevronRight, Map as MapIcon } from "lucide-react";
import { classifyFacilityMwSplit, hasWaterFigure, hasPowerFigure } from "@shared/fleet";
import { localArea, placeName } from "@shared/query";
import type { ImpactSeries, FacilityIndexItem } from "@shared/types";
import { listings, mapUrl, number, siteUrl } from "../lib/community";
import { LIFECYCLE_ORDER } from "../lib/constants";
import { LIFECYCLE_LABELS } from "../lib/format";
import { annualPeriod, Source } from "./Evidence";

type Area = { place: string; sites: FacilityIndexItem[] };

export function Stages({place, sites}: Area) {
  if (!sites.length) return <p className="impact-empty">
    No sites listed here yet. Undocumented projects may exist. <a href="/?impact=loudoun&topic=buildings">Explore Loudoun’s building history</a>
  </p>;
  const stages = LIFECYCLE_ORDER.map(status => ({status, n:sites.filter(s=>s.lifecycleStatus===status).length}))
    .filter(s=>s.n).sort((a,b)=>b.n-a.n);
  return <div className="breakdown">
    <p>{listings(sites.length)} · Select a stage to see its sites on the map.</p>
    {stages.map(({status,n})=><a key={status} data-stage={status} href={mapUrl(place)+"&status="+status}>
      <span>{LIFECYCLE_LABELS[status]}</span>
      <span className="meter" aria-hidden><i style={{width:n/sites.length*100+"%"}}/></span>
      <b>{number(n)}</b>
      <small>{n/sites.length < .001 ? "<0.1" : number(Math.round(n/sites.length*1000)/10)}%</small>
      <ChevronRight size={16} aria-hidden/></a>)}
    <p>A registry listing alone cannot establish an opening date. <a href="/?impact=loudoun&topic=buildings">Explore Loudoun’s building history</a></p>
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
    <summary>
      <span>{placeName(place)} · {listings(matched.length)} with {water ? "water" : "power"} figures</span>
      <ChevronDown size={18} aria-hidden/>
    </summary>
    <p>{water ? "Water figures can be billed supply, withdrawals, consumption or projections." :
      "MW describes capacity. MWh describes electricity over a period."} Open a site to check its source, units and scope.</p>
    {matched.slice(0,6).map(s=><a key={s.id} href={siteUrl(s.id)}>
      <span>{s.name}<small>{s.city}, {s.state}</small></span>
      <b>{facts(s,water)}</b><ChevronRight size={17} aria-hidden/>
    </a>)}
    <a className="all-on-map" href={mapUrl(place)+(water ? "&hasWater=1" : "&hasPower=1")}><MapIcon size={16} aria-hidden/> See all on the map</a>
  </details>;
}

export function PriceSpread({series, period}: {series: ImpactSeries[]; period:string}) {
  const [direction,setDirection] = useState("fall");
  const [query,setQuery] = useState("");
  const [limit,setLimit] = useState(10);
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
  const flat = pairs.size-lower-higher;
  return <details className="site-facts provider-spread">
    <summary><span>US household electricity prices · {before}–{period}</span><ChevronDown size={18} aria-hidden/></summary>
    <div className="price-balance">
      <div aria-hidden><i style={{width:lower/pairs.size*100+"%"}}/><i style={{width:flat/pairs.size*100+"%"}}/><i style={{width:higher/pairs.size*100+"%"}}/></div>
      <span>{lower} fell</span><span>{flat} unchanged</span><span>{higher} rose</span>
    </div>
    <p>Bundled household service in places with atlas listings. Each provider counts once per state, regardless of size. Price changes alone cannot show a data center effect. <Source url="https://www.eia.gov/electricity/data/eia861/">EIA Form 861</Source></p>
    <div className="metric-controls">
      <label>Price movement<select value={direction} onChange={e=>{setDirection(e.target.value);setLimit(10)}}>
        <option value="fall">Fell ({lower})</option><option value="rise">Rose ({higher})</option><option value="flat">Unchanged ({flat})</option>
      </select></label>
      <label>Filter providers<input type="search" placeholder="Name or state" value={query} onChange={e=>{setQuery(e.target.value);setLimit(10)}}/></label>
    </div>
    <p>{Math.min(selected.length,limit)} of {selected.length} results by percentage change. Choose a provider to see one service area.</p>
    {selected.slice(0,limit).map(({s,first,last,state})=><a key={s.id} href={"/?impact="+s.place+"&topic=electricity-price&metric="+s.id+"&since="+before+"&period="+period}>
      <span>{s.label.replace(" residential price","")}, {state}</span>
      <b>{first.toFixed(2)} → {last.toFixed(2)} ¢/kWh <strong>{last>first?"+":""}{((last/first-1)*100).toFixed(1)}%</strong></b>
      <ChevronRight size={17} aria-hidden/></a>)}
    {selected.length>limit && <button type="button" className="pill" onClick={()=>setLimit(n=>n+25)}>Show more providers</button>}
  </details>;
}
