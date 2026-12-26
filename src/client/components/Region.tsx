import { useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, Search } from "lucide-react";
import { communities, localArea, placeName, STATE_NAMES } from "@shared/query";
import type { FacilityIndexItem } from "@shared/types";
import { findPlaces, mapUrl, number } from "../lib/community";
import type { ResolvedTheme } from "../lib/types";
import { Locator } from "./Locator";
import { FollowButton } from "./WatchControls";
import "../styles/region.css";

export function Breadcrumbs({place, current}: {place:string; current:boolean}) {
  const area = localArea(place);
  return <div className="front-crumbs">
    <nav aria-label="Location">
      <a href="/">United States</a>
      {area && <><ChevronRight size={13} aria-hidden/><a href={"/?impact="+area.state}>{STATE_NAMES[area.state]}</a></>}
      {current && <><ChevronRight size={13} aria-hidden/><span>{area?.name ?? placeName(place)}</span></>}
    </nav>
  </div>;
}

function Counties({state, sites}: {state: string; sites: FacilityIndexItem[]}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(5);
  const counties = useMemo(() => Object.entries(communities)
    .filter(([, a]) => a.state === state && a.fips.length === 5)
    .sort(([, a],[, b]) => b.sites.length - a.sites.length || a.name.localeCompare(b.name)), [state]);
  const matches = new Set(query ? findPlaces(query) : []);
  const assigned = new Set(counties.flatMap(([, county]) => county.sites));
  const unresolved = sites.filter(s => !assigned.has(s.id));
  const rows = query ? counties.filter(([id]) => matches.has(id)) : counties;
  const top = counties[0]?.[1].sites.length || 1;
  const label = state==="LA" ? "parishes" : state==="AK" ? "boroughs and census areas" :
    state==="CT" ? "planning regions" : state==="DC" ? "the district" : "counties and equivalents";
  return <section className="state-list">
    <div>
      <h2>Sites by {state==="LA" ? "parish" : state==="AK" || state==="DC" ? "area" : state==="CT" ? "planning region" : "county"}</h2>
      {counties.length > 5 && <label>
        <Search aria-hidden size={17}/>
        <input value={query} onChange={e=>{setQuery(e.target.value);setLimit(5);}} type="search"
          aria-label={"Search "+label} placeholder={"Search "+number(counties.length)+" areas"}/>
      </label>}
    </div>
    {unresolved.length > 0 && <p className="county-gap">
      The state total includes {unresolved.length===1 ? "one listing" : number(unresolved.length)+" listings"} with
      {" "}no confirmed county. {unresolved.length===1 && <a href={"/?facility="+encodeURIComponent(unresolved[0].id)}>{unresolved[0].name}</a>}
    </p>}
    {rows.slice(0,limit).map(([id,county])=><a key={id} href={"/?impact="+id}>
      <span>{county.name}</span>
      <span className="state-measure"><i style={{width:county.sites.length*100/top+"%"}}/></span>
      <strong>{number(county.sites.length)}</strong><ArrowRight size={18} aria-hidden/>
    </a>)}
    {rows.length > limit && <button className="pill" onClick={()=>setLimit(limit+30)}>Show more ({number(rows.length-limit)} left)</button>}
    {!rows.length && <p role="status">No matches in {placeName(state)}. Try a name or Census code.</p>}
    <p>Each listing counts once. A campus can have several listings.{rows.some(([,a])=>!a.sites.length) && " A zero means no sites in our index."}</p>
  </section>;
}

export function Region({place, sites, siteStatus, theme, openPicker, changePlace}: {
  place:string; sites:FacilityIndexItem[]; siteStatus?:React.ReactNode; theme:ResolvedTheme; openPicker:()=>void; changePlace:(place:string)=>void;
}) {
  const area = localArea(place);
  return <>
    <div className="front-band">
      <div className="region-head">
        <div>
          <h1>{area?.name ?? placeName(place)}</h1>
          <div className="region-actions">
            {sites.length ? <a href={mapUrl(place)}>
              {number(sites.length)} {sites.length===1?"site":"sites"} listed <ArrowUpRight size={18} aria-hidden/>
            </a> : siteStatus || <>
              <p>No sites listed yet. Projects may still exist here.</p>
              {area && <a href={"/?impact="+area.state}>Explore {placeName(area.state)} <ArrowRight size={17} aria-hidden/></a>}
            </>}
            <FollowButton compact target={{ targetType: "place", targetId: place, label: placeName(place), placeId: place }}/>
          </div>
        </div>
        <Locator place={place} theme={theme} sites={sites} openPicker={openPicker} changePlace={changePlace}/>
      </div>
    </div>
    {!area && !siteStatus && <Counties key={place} state={place} sites={sites}/>}
  </>;
}
