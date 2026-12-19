import { useState } from "react";
import { ChevronDown, ChevronRight, Map as MapIcon, SlidersHorizontal } from "lucide-react";
import { classifyFacilityMwSplit, hasWaterFigure, computeFleetSummary } from "@shared/fleet";
import { filterFacilityIndex, placeName } from "@shared/query";
import type { FacilityIndexItem, ProjectMilestone } from "@shared/types";
import { LIFECYCLE_ORDER } from "../lib/constants";
import { LIFECYCLE_LABELS } from "../lib/format";
import { listings, mapUrl, siteUrl, number, projectDates } from "../lib/community";
import { Source } from "./Evidence";
import type { ExplorerProps } from "./ImpactChart";

const events = {proposed:"Proposal", permitted:"Permit", construction:"Construction", opened:"Opening", expanded:"Expansion", completed:"Completion", update:"Update"};
const issues = {development:"Development", noise:"Noise", jobs:"Jobs", tax:"Taxes", water:"Water", electricity:"Electricity"};
const eras = ["Any date", "Before 2020", "2020–2023", "2024 onward", "No date"];
function inEra(date: string | undefined, era: string) {
  if (era === "Any date") return true;
  if (!date) return era === "No date";
  const year = Number(date.slice(0,4));
  return era === "Before 2020" ? year < 2020 : era === "2020–2023" ? year >= 2020 && year < 2024 : era === "2024 onward" && year >= 2024;
}

export function ProjectHistory({ records, sites, noise = false }: {
  records: ProjectMilestone[]; sites: FacilityIndexItem[]; noise?: boolean;
}) {
  const [topic, setTopic] = useState("");
  const [event, setEvent] = useState("");
  const [when, setWhen] = useState(eras[0]);
  const [limit, setLimit] = useState(6);
  const names = new Map(sites.map(s => [s.id, s.name]));
  const items = records.filter(m => names.has(m.site) && (!noise || m.topic === "noise"));
  const rows = items.filter(m => (!topic || m.topic === topic) && (!event || m.event === event) && inEra(m.date,when))
    .sort((a,b) => b.date.localeCompare(a.date));
  if (!items.length) return null;
  const content = <>
    {!noise && <div className="metric-controls">
        <label>Issue<select value={topic} onChange={e => setTopic(e.target.value)}>
          <option value="">All issues</option>
          {Object.entries(issues).map(([k,v]) => items.some(m=>m.topic===k) && <option key={k} value={k}>{v}</option>)}
        </select></label>
        <label>Milestone<select value={event} onChange={e => setEvent(e.target.value)}>
          <option value="">All events</option>
          {Object.entries(events).map(([k,v]) => items.some(m=>m.event===k) && <option key={k} value={k}>{v}</option>)}
        </select></label>
        <label>Event date<select value={when} onChange={e => setWhen(e.target.value)}>
          {eras.slice(0,4).map(s => <option key={s}>{s}</option>)}
        </select></label>
      </div>}
    <p className="caution">{noise ? "Complaints describe what residents heard. Only follow-up measurements can show whether mitigation reduced noise." :
      "Selected milestones. A building sign-off alone cannot establish when servers started running."}</p>
    {!rows.length && <p>No documented events match those filters.</p>}
    {rows.slice(0,limit).map((m,i) => <article key={i} data-kind={m.kind} className="event-row">
      <time dateTime={m.date}>{m.date}</time>
      <div>
        <h3><a href={siteUrl(m.site)}>{names.get(m.site)}</a></h3>
        <span className="event-kind">{m.kind}</span><span className="event-meta">{issues[m.topic]} · {events[m.event]}</span>
        <p>{m.text}</p><Source url={m.url}>{m.source}</Source>
      </div>
    </article>)}
    {rows.length > limit && <button className="pill" onClick={() => setLimit(n=>n+12)}>More events ({rows.length-limit})</button>}
  </>;
  if (noise) return <section className="project-history">
    <h2>Noise and mitigation</h2>{content}
  </section>;
  return <details className="project-history">
    <summary>Project history<small>{number(items.length)} {items.length===1?"event":"events"}</small><ChevronDown aria-hidden/></summary>
    {content}
  </details>;
}

function quantity(site: FacilityIndexItem) {
  const split = classifyFacilityMwSplit(site);
  if (split.verifiedOperationalMw != null) return number(split.verifiedOperationalMw) + " MW operating";
  if (split.verifiedPlannedMw != null) return number(split.verifiedPlannedMw) + " MW build-out";
  if (split.reportedOrProposedMw != null) return number(split.reportedOrProposedMw) + " MW reported or proposed";
  if (site.ratedMw != null) return number(site.ratedMw) + " MW rating";
  if (site.annualElectricityMwh != null) return number(site.annualElectricityMwh) + " MWh/yr";
  return null;
}
function volume(site: FacilityIndexItem) {
  if (!hasWaterFigure(site)) return null;
  if (site.annualWaterMgy != null) return number(site.annualWaterMgy) + "M gal/yr" + (site.annualWaterProjection ? " projected" : "");
  return number(site.peakOrAvgWaterMgd!) + "M gal/day" + (site.waterProjection ? " projected" : "");
}

export function Projects({sites, records, place, params, choose}: ExplorerProps & {
  sites: FacilityIndexItem[]; records: ProjectMilestone[]; place: string;
}) {
  const [limit,setLimit] = useState(6);
  const [search,setSearch] = useState("");
  const stage = params.get("stage") ?? "";
  const era = params.get("era") ?? eras[0];
  const {basis, dated} = projectDates(records, sites, params.get("basis"));
  const pre = filterFacilityIndex(sites, new URLSearchParams({q:search, status:stage})).items;
  const selected = pre.filter(s => inEra(dated.get(s.id), era)).sort((a,b) =>
    (dated.get(b.id) ?? "").localeCompare(dated.get(a.id) ?? "") || Number(hasWaterFigure(b)) - Number(hasWaterFigure(a)));
  const counts = computeFleetSummary(selected);
  const datedCount = pre.filter(s=>dated.has(s.id)).length;
  const active = search || stage || era !== eras[0];
  const secondaryCount = Number(Boolean(stage)) + Number(era !== eras[0]) + Number(params.has("basis"));
  const [open, setOpen] = useState(() => !!active || params.has("basis"));
  const [filtersOpen, setFiltersOpen] = useState(() => secondaryCount > 0);
  return <details className="project-list" id="projects" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Explore the projects<small>{listings(selected.length)}</small><ChevronDown aria-hidden/></summary>
    <div className="project-controls" data-filters-open={filtersOpen}>
      <div className="metric-controls">
        <label className="project-search-field">Find a site<input type="search" placeholder="Site or operator" value={search} onChange={e => setSearch(e.target.value)}/></label>
        <button type="button" className="project-filter-toggle" aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((v) => !v)}>
          <SlidersHorizontal size={15} aria-hidden/>
          <span>Filters{secondaryCount ? ` (${secondaryCount})` : ""}</span>
        </button>
        <label className="project-secondary">Catalog stage<select value={stage} onChange={e=>choose({stage:e.target.value})}>
          <option value="">All stages</option>
          {LIFECYCLE_ORDER.map(s=><option value={s} key={s}>{LIFECYCLE_LABELS[s]} ({sites.filter(t => t.lifecycleStatus === s).length})</option>)}
        </select></label>
        <label className="project-secondary">Date by<select value={basis} onChange={e=>choose({basis:e.target.value})}>
          <option value="opened">Opening</option><option value="completed">Completion</option>
        </select></label>
        <label className="project-secondary">Period<select value={era} onChange={e=>choose({era:e.target.value})}>
          {eras.map(s=><option key={s}>{s}</option>)}
        </select></label>
        {active && <button type="button" className="clear-projects" onClick={()=>{setSearch("");choose({stage:null, era:null})}}>Clear</button>}
      </div>
    </div>
    <p className="caution">{number(datedCount)} of {listings(pre.length)} have {basis==="opened"?"opening":"completion"} dates{era!==eras[0]?" before filtering by period":""}. {basis==="completed" && "Completion alone cannot establish operation."}</p>
    <div className="impact-totals">
      <span>Operating capacity<b>{selected.some(s=>classifyFacilityMwSplit(s).verifiedOperationalMw != null) ? number(counts.verifiedOperationalMwTotal)+" MW" : "Unknown"}</b></span>
      <span>Build-out capacity<b>{selected.some(s=>classifyFacilityMwSplit(s).verifiedPlannedMw != null) ? number(counts.verifiedPlannedMwTotal)+" MW" : "Unknown"}</b></span>
      <span>With power figures<b>{number(counts.powerFacilityCount)}</b>
        {!!selected.length && <i aria-hidden><i style={{width:counts.powerFacilityCount/selected.length*100+"%"}}/></i>}
      </span>
      <span>With water figures<b>{number(counts.disclosedWaterFacilityCount)}</b>
        {!!selected.length && <i aria-hidden><i style={{width:counts.disclosedWaterFacilityCount/selected.length*100+"%"}}/></i>}
      </span>
    </div>
    <p className="caution">Capacities can overlap and exclude proposals and reported figures. Counts include ratings and forecasts.</p>
    {!!selected.length && <div className="project-head" aria-hidden>
      <span>{listings(selected.length)}</span><span>{basis==="opened"?"Opened":"Completed"}</span><span>Power</span><span>Water</span>
    </div>}
    {selected.slice(0,limit).map(s=><a className="impact-site" href={siteUrl(s.id)} key={s.id}>
      <span>{s.name}<small>{s.city}, {s.state} · {s.lifecycleStatus==="unknown"?"Stage unknown":LIFECYCLE_LABELS[s.lifecycleStatus]}</small></span>
      <span><em>{basis==="opened"?"Opened":"Completed"}</em>{dated.get(s.id) ?? <i>Unknown</i>}</span>
      <span><em>Power</em>{quantity(s) ?? <i>Unknown</i>}</span>
      <span><em>Water</em>{volume(s) ?? <i>Unknown</i>}</span>
      <ChevronRight size={17} aria-hidden/>
    </a>)}
    {selected.length > limit && <button className="pill" onClick={()=>setLimit(n=>n+20)}>Show more sites</button>}
    {!selected.length && <p>No matching listings. Try another stage or date.</p>}
    <a className="project-map" href={mapUrl(place)}><MapIcon size={17} aria-hidden/> Map all listings in {placeName(place)}</a>
  </details>;
}
