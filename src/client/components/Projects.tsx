import { useState } from "react";
import { classifyFacilityMwSplit, hasWaterFigure, computeFleetSummary } from "@shared/fleet";
import { filterFacilityIndex } from "@shared/query";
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
  return <section className="project-history">
    <div className="project-heading">
      <h2>{noise ? "Noise and mitigation" : "What changed?"}</h2>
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
    </div>
    <p className="caution">{noise ? "Complaints describe residents’ experiences. Changes in design need follow-up measurements to establish whether sound levels fell." :
      "Selected events with sources. A sign-off on a building permit does not establish that servers began operating."}</p>
    {!rows.length && <p>No documented events match those filters.</p>}
    {rows.slice(0,limit).map((m,i) => <article key={i} className="event-row">
      <time dateTime={m.date}>{m.date}</time>
      <div><span className="eyeline">{issues[m.topic]} · {events[m.event]} · {m.kind}</span>
        <h3><a href={siteUrl(m.site)}>{names.get(m.site)} →</a></h3>
        <p>{m.text}</p><Source url={m.url}>{m.source}</Source>
      </div>
    </article>)}
    {rows.length > limit && <button className="pill" onClick={() => setLimit(n=>n+12)}>More events ({rows.length-limit})</button>}
  </section>;
}

function quantity(site: FacilityIndexItem) {
  const split = classifyFacilityMwSplit(site);
  if (split.verifiedOperationalMw != null) return number(split.verifiedOperationalMw) + " MW operating";
  if (split.verifiedPlannedMw != null) return number(split.verifiedPlannedMw) + " MW build-out";
  if (split.reportedOrProposedMw != null) return number(split.reportedOrProposedMw) + " MW reported or proposed";
  if (site.ratedMw != null) return number(site.ratedMw) + " MW rating";
  if (site.annualElectricityMwh != null) return number(site.annualElectricityMwh) + " MWh/yr";
  return "Power unknown";
}
function volume(site: FacilityIndexItem) {
  if (!hasWaterFigure(site)) return "Water unknown";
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
  const active = search || stage || era !== eras[0];
  return <section className="project-list" id="projects">
    <div className="project-heading">
      <h2>Explore the projects</h2>
      <a href={mapUrl(place)}>Map this area →</a>
    </div>
    <div className="metric-controls">
      <label>Find a site<input type="search" placeholder="Site or operator" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <label>Catalog stage<select value={stage} onChange={e=>choose({stage:e.target.value})}>
        <option value="">All stages</option>
        {LIFECYCLE_ORDER.map(s=><option value={s} key={s}>{LIFECYCLE_LABELS[s]} ({sites.filter(t => t.lifecycleStatus === s).length})</option>)}
      </select></label>
      <label>Date by<select value={basis} onChange={e=>choose({basis:e.target.value})}>
        <option value="opened">Opening</option><option value="completed">Building completion</option>
      </select></label>
      <label>Period<select value={era} onChange={e=>choose({era:e.target.value})}>
        {eras.map(s=><option key={s}>{s}</option>)}
      </select></label>
      {active && <button type="button" className="clear-projects" onClick={()=>{setSearch("");choose({stage:null, era:null})}}>Clear</button>}
    </div>
    <p className="caution">{listings(selected.length)} · Documented {basis==="opened"?"opening":"completion"} dates for {pre.filter(s=>dated.has(s.id)).length} of {number(pre.length)} before filtering by period. A campus and its buildings can appear separately. {place==="loudoun" && "A county completion record alone leaves operating status unknown. "}The filters here affect only the list.</p>
    <div className="impact-totals">
      <span>Operating capacity<b>{selected.some(s=>classifyFacilityMwSplit(s).verifiedOperationalMw != null) ? number(counts.verifiedOperationalMwTotal)+" MW" : "Unknown"}</b></span>
      <span>Build-out capacity<b>{selected.some(s=>classifyFacilityMwSplit(s).verifiedPlannedMw != null) ? number(counts.verifiedPlannedMwTotal)+" MW" : "Unknown"}</b></span>
      <span>With power figures<b>{number(counts.powerFacilityCount)}</b></span>
      <span>With water figures<b>{number(counts.disclosedWaterFacilityCount)}</b></span>
    </div>
    <p className="caution">Build-out can include operating load. Both totals exclude reported and proposed figures. Counts include ratings and forecasts. Select a site for sources and periods.</p>
    {selected.slice(0,limit).map(s=><a className="impact-site" href={siteUrl(s.id)} key={s.id}>
      <span>{s.name} ↗<small>{s.city}, {s.state} · {LIFECYCLE_LABELS[s.lifecycleStatus]} · {basis==="opened"?"Opened":"Completed"} {dated.get(s.id) ?? "—"}</small></span>
      <span>{quantity(s)}<small>{volume(s)}</small></span></a>)}
    {selected.length > limit && <button className="pill" onClick={()=>setLimit(n=>n+20)}>Show more sites</button>}
    {!selected.length && <p>No matching listings. Try another stage or date.</p>}
  </section>;
}
