import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Search, X } from "lucide-react";
import { communities, filterFacilityIndex, localArea, placeName, placeParams, STATE_NAMES } from "@shared/query";
import { hasPowerFigure, hasWaterFigure } from "@shared/fleet";
import type { FacilityIndexItem, ImpactTopic } from "@shared/types";
import { communityId, defaultTopic, features, listings, mapUrl, number, readCommunity, relevantSeries, topics } from "../lib/community";
import shapes from "../lib/locators.json";
import { useReading, Source } from "./Evidence";
import { Stages, LocalFigures } from "./AreaEvidence";
import { ImpactChart } from "./ImpactChart";
import { Projects, ProjectHistory } from "./Projects";
import "../styles/community.css";

const places = [...features, ...Object.keys(STATE_NAMES), ...Object.keys(communities)
  .filter(id=>!features.includes(id)).sort((a,b)=>placeName(a).localeCompare(placeName(b)))];

function PlacePicker({place, onPick}: {place: string; onPick: (id: string) => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text,setText] = useState("");
  const query = text.toLowerCase().replaceAll(",", "").trim();
  const matches = query ? places.filter(k => {
    const state = localArea(k)?.state;
    return (placeName(k) + " " + (state ? STATE_NAMES[state] : k)).toLowerCase().replaceAll(",", "").includes(query);
  }) : places;
  const choose = (key:string) => { dialog.current?.close(); onPick(key); };
  const open = () => {
      setText(""); dialog.current?.showModal(); dialog.current?.querySelector("input")?.focus();
  };
  return <>
    <h1><button aria-label={"Change place, " + placeName(place)} onClick={open}>{localArea(place)?.name ?? placeName(place)} <ChevronDown aria-hidden/></button></h1>
    <button className="find-place" onClick={open}><Search size={15}/> Find a place</button>
    <dialog className="place-picker" ref={dialog} aria-label="Choose a community" onClick={e=>{ if(e.target === dialog.current) dialog.current.close(); }}>
      <div>
        <div><Search size={18}/><input type="search" aria-label="Find county, state or US" placeholder="Find a county, state or the US"
          value={text} onChange={e=>setText(e.target.value)}
          onKeyDown={e=>{if(e.key==="Enter" && matches.length) { e.preventDefault(); choose(matches[0]); }}}/>
          <button className="icon" onClick={()=>dialog.current?.close()} aria-label="Close"><X size={19}/></button></div>
        <div className="choices">
          {matches.map((k,i)=><div key={k}>
            {!query && (i===0 || i===features.length || i===features.length+51) &&
              <div className="eyeline">{i===0?"Featured places":i===features.length?"States and DC":"Counties and equivalents"}</div>}
            <button onClick={()=>choose(k)} aria-pressed={k===place}>{placeName(k)}</button>
          </div>)}
          {!matches.length && <p>No match in the atlas. Try a county name or state.</p>}
        </div>
      </div>
    </dialog>
  </>;
}

function Locator({place}: {place: string}) {
  const shape = localArea(place) && shapes[place as keyof typeof shapes];
  if (!shape) return null;
  const [outline, dots] = shape as [string,string[]];
  return <a className="locator" aria-label={"Map of " + placeName(place)} href={mapUrl(place)}>
    <svg viewBox="0 0 210 115" aria-hidden>
      <path d={outline}/>
      {dots.map((xy,i)=><circle key={i} cx={xy.split(" ")[0]} cy={xy.split(" ")[1]} r={dots.length > 30 ? 1.45 : 2.7}/>)}
    </svg>
    <span>Site map <ArrowUpRight size={14}/></span>
  </a>;
}

const titles: Record<ImpactTopic, string> = {
  buildings:"When were data centers built?", water:"How much water do they use?", electricity:"How much power do they use?",
  "electricity-price":"What do households pay for electricity?", "water-price":"What do households pay for water?",
  jobs:"What do we know about jobs?", tax:"What do the tax records show?",
};

export function Community({ catalog, header }: { catalog: FacilityIndexItem[]; header: (place: string) => React.ReactNode }) {
  const [params, setParams] = useState(()=>new URLSearchParams(location.search));
  const input = params.get("impact") ?? "";
  const place = communityId(input);
  const area = localArea(place);
  const state = area?.state;
  const requested = params.get("topic") ?? "";
  const regionUrl = (impact: string) => "/?" + new URLSearchParams({impact, ...(requested ? {topic:requested} : {})});
  const noise = requested === "noise";
  const topic = Object.hasOwn(topics,requested) ? requested as ImpactTopic : defaultTopic(place);
  const list = filterFacilityIndex(catalog, placeParams(place)).items;
  const {data, loading, refresh} = useReading(readCommunity);
  const pane = useRef<HTMLElement>(null);
  const rows = relevantSeries(data?.series ?? [], place, topic);
  const choose = (values: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key,value] of Object.entries(values)) {
      if (value) next.set(key,value); else next.delete(key);
    }
    setParams(next);
  };
  const changePlace = (key:string) => {
    setParams(new URLSearchParams({impact:key, ...(requested ? {topic:requested} : {})}));
    pane.current?.scrollTo(0,0);
  };
  useEffect(()=>{
    const next = new URLSearchParams(params);
    next.set("impact",place);
    window.history.replaceState(null,"","/?" + next);
    document.title = placeName(place) + " · Cloudpost";
  },[params,place]);
  const localNoise = data?.milestones.some(m=>m.topic==="noise" && list.some(s=>s.id===m.site));
  return <>
    {header(place)}
    <main className="community" ref={pane}>
      <div className="folio">
        <section className="area-heading">
          <div>
            <div className="eyeline"><a href={regionUrl("US")}>United States</a>
              {state && <> / <a href={regionUrl(state)}>{STATE_NAMES[state]}</a></>}
              {" / Data centers"}</div>
            <PlacePicker place={place} onPick={changePlace}/>
            <div className="local-counts"><a href={mapUrl(place)}>{listings(list.length)} ↗</a>
              <span>{number(list.filter(hasPowerFigure).length)} with power figures</span>
              <span>{number(list.filter(hasWaterFigure).length)} with water figures</span></div>
          </div>
          <Locator place={place}/>
        </section>
        <nav className="topic-strip" aria-label="Explore impacts">
          {Object.entries({...topics,noise:"Noise"}).map(([key,title])=>
            <button key={key} aria-pressed={noise ? key==="noise" : key === topic} onClick={()=>choose({
              topic:key,metric:null,period:null,since:null,against:null
            })}>{title}</button>)}
        </nav>
        {data ? <>
          {noise ? (localNoise ? <ProjectHistory records={data.milestones} sites={list} noise/> :
            <p className="impact-empty">No documented noise case here yet. Silence in public records tells us little about sound levels. <a href="/?impact=loudoun&topic=noise">See a Loudoun case →</a></p>) :
          <section key={place + topic} className="impact-main">
            <h2>{topic==="buildings" && !rows.length ? "What stage are projects in?" : titles[topic]}</h2>
            {rows.length ? <ImpactChart rows={rows} all={data.series} place={place} params={params} choose={choose}/> :
              topic === "buildings" ? <Stages sites={list} place={place}/> :
              <p className="impact-empty">We haven’t verified a local tax series here. <a href="/?impact=prince-william&topic=tax">Explore Prince William County’s tax history →</a></p>}
            {(topic === "electricity" || topic === "water") && <LocalFigures sites={list} place={place} water={topic==="water"}/>}
          </section>}
          <nav className="related" aria-label="Field notes">
            <strong>Field notes</strong>
            <a href="/?impact=loudoun&topic=electricity-price&since=2023&period=2024&metric=residential-loudoun-19876&against=residential-loudoun-13640">Two utilities, opposite trends ↗</a>
            <a href="/?impact=prince-william&topic=water&period=2025-06">The summer water bill ↗</a>
            <a href="/?impact=richland&topic=jobs">A changing jobs forecast ↗</a>
            <a href="/?impact=19153&topic=electricity">Power at one campus ↗</a>
          </nav>
          <Projects key={place} sites={list} records={data.milestones} place={place} params={params} choose={choose}/>
          {!noise && <ProjectHistory key={"events-"+place} records={data.milestones} sites={list}/>}
          <footer>
            <h2>How we know</h2>
            <p>Cloudpost counts listings. We match their coordinates to <Source url="https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html">2025 Census boundaries</Source>.
              A single campus may have several listings. Utility territories, tax districts and local boundaries differ. Each chart names the group it measures.</p>
            <p>Nearby prices and jobs have many drivers. Changes over the same period cannot establish cause. A projection records an expectation. Unknown quantities stay unknown.</p>
            <p>Annual electricity price and industry employment tables · {data.refreshed ? "checked "+data.refreshed : "using the reviewed release, nightly check unavailable"}. Other series carry their own dates. <a href="/api/impact" download="cloudpost-impact.json">Download all evidence (JSON) ↓</a></p>
          </footer>
        </> : <p role="status" className="impact-empty">{!loading ? <>Community evidence unavailable. <button onClick={refresh}>Retry</button></> : "Loading sources…"}</p>}
      </div>
    </main>
  </>;
}
