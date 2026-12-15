import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Activity, ArrowUpRight, BriefcaseBusiness, Building2, Check, ChevronDown, ChevronRight, Droplet, Globe2, Landmark, MapPinned, Search, UtilityPole, Waves, X, Zap } from "lucide-react";
import { filterFacilityIndex, localArea, placeName, placeParams, STATE_NAMES } from "@shared/query";
import { hasPowerFigure, hasWaterFigure } from "@shared/fleet";
import type { EvidenceBook, FacilityIndexItem, ImpactTopic, StoryEdition } from "@shared/types";
import { communityId, defaultTopic, features, findPlaces, listings, mapUrl, number, readCommunity, relevantSeries, topics } from "../lib/community";
import type { ResolvedTheme } from "../lib/types";
import { About, Front, Shelf, featured } from "./Front";
import { Breadcrumbs, Region } from "./Region";
import { LocalLead } from "./LocalLead";
import { StoryReader } from "./VisualStory";
import { FieldStory } from "./FieldStory";
import { Questions } from "./Questions";
import { Records } from "./Records";
import { Commitments } from "./Commitments";
import { SinceVisit } from "./SinceVisit";
import { Horizon } from "./Horizon";
import { Segment } from "./Segment";
import { Locator } from "./Locator";
import { LocalRecords, hasLocalRecords } from "./LocalRecords";
import { useReading, Source } from "./Evidence";
import { Stages, LocalFigures } from "./AreaEvidence";
import { ImpactChart } from "./ImpactChart";
import { Projects, ProjectHistory } from "./Projects";
import "../styles/community.css";
import "../styles/overview.css";

async function readBook(_: boolean,signal: AbortSignal):Promise<EvidenceBook> {
  const response=await fetch("/api/records?view=book",{signal});
  if (!response.ok) throw Error("Database unavailable");
  return response.json();
}

async function readStories(_: boolean, signal: AbortSignal): Promise<StoryEdition> {
  const response = await fetch("/api/stories",{signal});
  if (!response.ok) throw new Error("Stories unavailable");
  return response.json();
}

const icons = { buildings: Building2, water: Droplet, electricity: Zap, "electricity-price": UtilityPole,
  "water-price": Waves, jobs: BriefcaseBusiness, tax: Landmark, noise: Activity };
const sections = {...topics,noise:"Noise"};
const subjects = (Object.keys(sections) as (keyof typeof sections)[]).map(id=>{
  const Icon = icons[id];
  return {id, label:sections[id], icon:<Icon size={18} aria-hidden/>};
});

function PlacePicker({place, onPick, dialog}: {
  place: string; onPick: (id: string) => void; dialog: RefObject<HTMLDialogElement | null>;
}) {
  const [text,setText] = useState("");
  const [limit,setLimit] = useState(80);
  const [cursor,setCursor] = useState(0);
  const matches = useMemo(() => findPlaces(text), [text]);
  const choices = useRef<HTMLDivElement>(null);
  function search(next: string) {
    setText(next);
    setCursor(0);
    setLimit(80);
    choices.current?.scrollTo(0, 0);
  }
  const choose = (key:string) => { dialog.current?.close(); onPick(key); };
  return <dialog className="place-picker" ref={dialog} aria-label="Choose a community"
    onClose={()=>search("")} onClick={e=>{ if(e.target === dialog.current) dialog.current.close(); }}>
    <div>
      <div><Search size={18}/><input type="search" aria-label="Find county, state or US" placeholder="County, state or FIPS code"
        value={text} onChange={e=>search(e.target.value)}
        role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="places" aria-activedescendant={matches.length?"place-"+cursor:undefined}
        onKeyDown={e=>{
          if (!matches.length) return;
          if(e.key==="Enter") { e.preventDefault(); choose(matches[cursor]); }
          if (e.key==="ArrowDown" || e.key==="ArrowUp") {
            e.preventDefault();
            const n = Math.min(matches.length-1, Math.max(0, cursor + (e.key==="ArrowDown" ? 1 : -1)));
            if (n>=limit) setLimit(limit+100);
            setCursor(n);
            requestAnimationFrame(()=>document.getElementById("place-"+n)?.scrollIntoView({block:"nearest"}));
          }
        }}/>
        <button className="icon" onClick={()=>dialog.current?.close()} aria-label="Close"><X size={19}/></button></div>
      <div className="choices" id="places" ref={choices} role="listbox" aria-label="Places">
        {text && <div className="eyeline" role="status">{number(matches.length)} {matches.length===1?"match":"matches"}</div>}
        {matches.slice(0,limit).map((k,i)=><div key={k}>
          {!text && (i===0 || i===features.length || i===features.length+Object.keys(STATE_NAMES).length) &&
            <div className="eyeline">{i===0?"Featured places":i===features.length?"States and DC":"Counties and equivalents"}</div>}
          <button tabIndex={-1} role="option" id={"place-"+i} data-cursor={i===cursor} aria-selected={k===place} onClick={()=>choose(k)}>
            {k==="US" ? <Globe2 size={17}/> : <MapPinned size={17}/>}
            {placeName(k)}
            <span>{localArea(k) && listings(localArea(k)!.sites.length)}</span>
            {k===place?<Check size={17}/>:<ChevronRight size={15}/>}
          </button>
        </div>)}
        {matches.length>limit && <button onClick={()=>setLimit(n=>n+100)}>Show more places ({number(matches.length-limit)})</button>}
        {!matches.length && <p>Try a county name or state.</p>}
      </div>
    </div>
  </dialog>;
}

const titles: Record<ImpactTopic, string> = {
  buildings:"When were data centers built?", water:"How much water do data centers use?", electricity:"How much power do data centers use?",
  "electricity-price":"What do households pay for electricity?", "water-price":"What do households pay for water?",
  jobs:"What do we know about jobs?", tax:"What do the tax records show?",
};

export function Community({ catalog, header, theme }: {
  catalog: FacilityIndexItem[]; theme: ResolvedTheme; header: (place: string, open: () => void, about: () => void, home: boolean) => React.ReactNode;
}) {
  const about = useRef<HTMLDialogElement>(null);
  const openAbout = () => about.current?.showModal();
  const dialog = useRef<HTMLDialogElement>(null);
  function openPicker() {
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }
  const [params, setParams] = useState(()=>new URLSearchParams(location.search));
  const input = params.get("impact") ?? "";
  const place = communityId(input);
  const area = localArea(place);
  const state = area?.state;
  const archive=params.get("view")==="records";
  const requested = params.get("topic") ?? "";
  const exploring = requested === "noise" || Object.hasOwn(topics, requested) ||
    ["period","metric","since","against","stage","era","basis"].some(k=>params.has(k));
  const regionUrl = (impact: string) => "/?" + new URLSearchParams({impact, ...(requested ? {topic:requested} : {})});
  const noise = requested === "noise";
  const topic = Object.hasOwn(topics,requested) ? requested as ImpactTopic : defaultTopic(place);
  const list = useMemo(() => filterFacilityIndex(catalog, placeParams(place)).items, [catalog,place]);
  const {data, loading, refresh} = useReading(readCommunity);
  const {data:edition,loading:publishing,refresh:reloadStories} = useReading(readStories);
  const {data:book,loading:checking,refresh:retryBook} = useReading(readBook);
  const stories = edition?.stories.filter(s=>s.place===place) ?? [];
  const selected = params.get("story");
  const guide = featured(place) && (!selected || (!publishing && !stories.some(s=>s.id===selected)));
  const selectedState=params.get("jurisdiction")??"";
  const tracking=place==="US" && ["delivery","promises"].includes(params.get("view")??"") &&
    Object.hasOwn(STATE_NAMES,selectedState) ? selectedState : place;
  const entries = edition?.commitments.filter(c=>tracking==="US" || c.place===tracking || localArea(c.place)?.state===tracking) ?? [];
  const pane = useRef<HTMLElement>(null);
  const moving = useRef(false);
  const focusView=useRef(params.has("view")||params.has("case"));
  const rows = relevantSeries(data?.series ?? [], place, topic);
  const navigate = (next: URLSearchParams, push = true) => {
    if (push) {
      moving.current = true;
      focusView.current=next.has("view")||next.has("case");
      window.history.replaceState({scroll:pane.current?.scrollTop}, "");
      window.history.pushState(null, "", next.size ? "/?" + next : "/");
    } else window.history.replaceState(null, "", "/?" + next);
    setParams(next);
  };
  const change = (values: Record<string, string | null>, push=false) => {
    const next = new URLSearchParams(params);
    next.set("impact",place);
    for (const [key,value] of Object.entries(values)) {
      if (value) next.set(key,value); else next.delete(key);
    }
    navigate(next, push);
  };
  const choose = (values:Record<string,string|null>)=>change(values,!exploring);
  const changePlace = (key:string) => {
    if (key !== place) {
      const view=params.get("view");
      navigate(new URLSearchParams({impact:key, ...(requested ? {topic:requested} : {}),...(view ? {view} : {})}));
    }
  };
  useEffect(()=>{
    const back = () => { moving.current = true; setParams(new URLSearchParams(location.search)); };
    window.addEventListener("popstate",back);
    return () => window.removeEventListener("popstate",back);
  },[]);
  useLayoutEffect(()=>{
    document.title = placeName(place) + " · Cloudpost";
    if (!moving.current) return;
    moving.current = false;
    pane.current?.focus({preventScroll:true});
    pane.current?.scrollTo(0,window.history.state?.scroll ?? 0);
  },[place,params]);
  useEffect(()=>{
    if (!focusView.current || !data || checking) return;
    focusView.current=false;
    if (!archive && !exploring) pane.current?.querySelector(".questions")?.scrollIntoView({block:"start"});
  },[data,checking,archive,exploring,params]);
  const activeTopic = noise ? "noise" : topic;
  const records = data && hasLocalRecords(data,place,activeTopic);
  const localNoise = noise && data?.milestones.some(m=>m.topic==="noise" && list.some(s=>s.id===m.site));
  const primary = records && !localNoise && (noise || (topic!=="buildings" && !rows.some(r=>r.place===place)));
  const viewTopic = (key:string, metric?:string) => choose({topic:key,metric:metric ?? null,period:null,since:null,against:null,
    find:null,subject:null,library:null,view:null,deal:null,case:null,baseline:null});
  const power = list.filter(hasPowerFigure).length;
  const water = list.filter(hasWaterFigure).length;
  const questions=data && <Questions place={place} key={"questions-"+place} data={data} book={book} params={params} change={change}
    checking={checking} retry={retryBook} openTopic={viewTopic}
    openRecords={()=>navigate(new URLSearchParams({impact:tracking,view:"records"}))}>
    {entries.length>0 && !params.get("status") && <Commitments sites={list} place={tracking} entries={entries} checked={edition?.run ? edition.day : null}/>}
  </Questions>;
  return <>
    {header(place, openPicker, openAbout, !archive && !exploring && place==="US")}
    <About dialog={about} data={data} edition={edition}/>
    <PlacePicker place={place} onPick={changePlace} dialog={dialog}/>
    <main className="community" tabIndex={-1} ref={pane} onClick={e=>{
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/?impact="],a[href="/"]');
      if (!link || link.target || link.hasAttribute("download")) return;
      e.preventDefault();
      navigate(new URLSearchParams(link.search));
    }}>
      {archive ? <Records key={place} place={place} params={params} change={change}/> : !exploring ? <>
        {data && <SinceVisit data={data} place={place} sites={list} openTopic={viewTopic}/>}
        {place==="US" ?
          <>
            <Front sites={list} theme={theme} changePlace={changePlace} openPicker={openPicker}/>
            {questions}
            <Shelf data={data} edition={edition} params={params} update={change}/>
          </> : <>
            <Breadcrumbs place={place} current={guide}/>
            {guide && (loading || data) ?
              data && <FieldStory key={place} place={place} data={data} openTopic={viewTopic}/> :
              <Region key={place} place={place} sites={list} theme={theme} changePlace={changePlace} openPicker={openPicker}/>}
          </>}
        {place!=="US" && !selected && questions}
        {area && !guide && <>
          {data && !publishing && !stories.some(s=>s.kind!=="context" && s.kind!=="inventory") &&
            <LocalLead key={place} data={data} sites={list} place={place} openTopic={viewTopic}/>}
          {featured(place) && <a className="guide-link" href={"/?impact="+place}>Read the featured story <ArrowUpRight size={16}/></a>}
        </>}
        {area && stories.length>0 && <StoryReader key={place} stories={stories} selected={selected}
          onSelect={guide ? undefined : id=>change({story:id})} openTopic={viewTopic}/>}
        {place!=="US" && selected && questions}
        {!publishing && !edition && <p className="local-unavailable">Story collection unavailable. <button onClick={reloadStories}>Retry</button></p>}
        {data && !data.local && <p className="local-unavailable">The latest local release is unavailable. Other sources are still visible. <button onClick={refresh}>Retry</button></p>}
        {!data && <div className="folio"><p role="status" className="impact-empty">{loading ? "Loading sources…" :
          <>Community evidence unavailable. <button onClick={refresh}>Retry</button></>}</p></div>}
        <section className="front-topics">
          <h2>{place==="US" ? "Explore the national data" : "Explore "+placeName(place)}</h2>
          <nav aria-label="Explore impacts">
            {subjects.map(s=><a key={s.id} href={"/?impact="+place+"&topic="+s.id}>{s.icon}{s.label}</a>)}
          </nav>
        </section>

      </> : <>
      <div className="explorer-return"><a href={place==="US"?"/":"/?impact="+place+(selected?"&story="+encodeURIComponent(selected):"")}>← {placeName(place)} overview</a></div>
      <div className="atlas-band">
        <section className="area-heading" data-national={place==="US"}>
          <div className="place-title">
            <div className="eyeline">
              {place==="US" ? <>Data center atlas</> : <>
                <a href={regionUrl("US")}>United States</a><ChevronRight size={13}/>
                {state && <><a href={regionUrl(state)}>{STATE_NAMES[state]}</a><ChevronRight size={13}/></>}
                {area ? (area.fips.length===5 ? "Local area":"City") : "Data centers"}
              </>}
            </div>
            <h1><button aria-label={"Change place, " + placeName(place)} onClick={openPicker}>
              {area?.name ?? placeName(place)} <ChevronDown aria-hidden/>
            </button></h1>
            <div className="local-counts">{list.length ? <>
              <a href={mapUrl(place)} title="Open site map">
                <strong>{number(list.length)}<ArrowUpRight size={18}/></strong>{list.length===1?"Site listed":"Sites listed"}
              </a>
              <button onClick={()=>viewTopic("electricity")}><strong>{number(power)}</strong>With power data</button>
              <button onClick={()=>viewTopic("water")}><strong>{number(water)}</strong>With water data</button>
            </> : <div className="no-sites">
              No listings in the atlas yet
              {state && <a href={mapUrl(state)}>See {placeName(state)} sites <ArrowUpRight size={15}/></a>}
            </div>}</div>
          </div>
          <Locator openPicker={openPicker} place={place} sites={list} theme={theme} changePlace={changePlace} topic={requested}/>
        </section>
      </div>
      <div className="subjects">
        <Segment className="topic-strip" variant="tabs" label="Explore impacts" options={subjects}
          value={activeTopic} onChange={viewTopic}/>
      </div>
      <div className="folio">
        {data ? <>
          {primary && <LocalRecords key={"records-"+place+"-"+activeTopic} data={data} place={place} topic={activeTopic} primary/>}
          {noise ? (localNoise ? <ProjectHistory key={place} records={data.milestones} sites={list} noise/> :
            !records && <p className="impact-empty">No documented cases here yet. Sound levels remain unknown. <a href="/?impact=loudoun&topic=noise">See a Loudoun case</a></p>) :
          (rows.length > 0 || !records || (topic==="buildings" && list.length>0)) &&
          <section key={place + topic} className="impact-main">
            <h2>{topic==="buildings" && !rows.length ? "What stage are projects in?" : titles[topic]}</h2>
            {rows.length ? <ImpactChart rows={rows} all={data.series} place={place} params={params} choose={choose}/> :
              topic === "buildings" ? <Stages sites={list} place={place}/> :
              <p className="impact-empty">Local tax receipts are unknown. <a href="/?impact=prince-william&topic=tax">See Prince William County’s tax history</a></p>}
            {(topic === "electricity" || topic === "water") && <LocalFigures sites={list} place={place} water={topic==="water"}/>}
          </section>}
          {!primary && <LocalRecords key={"records-"+place+"-"+activeTopic} data={data} place={place} topic={activeTopic}/>}
          <div className="disclosures mb-accordion" data-reveal="dither">
            {list.length>0 && <Projects key={place} sites={list} records={data.milestones} place={place} params={params} choose={choose}/>}
            {!noise && <ProjectHistory key={"events-"+place} records={data.milestones} sites={list}/>}
            <details className="notes">
              <summary>Field notes<ChevronDown aria-hidden/></summary>
              <nav className="related" aria-label="Field notes">
                <a href="/?impact=loudoun&topic=electricity-price&since=2023&period=2024&metric=residential-loudoun-19876&against=residential-loudoun-13640">Two utilities, opposite trends</a>
                <a href="/?impact=prince-william&topic=water&period=2025-06">The summer water bill</a>
                <a href="/?impact=richland&topic=jobs">A changing jobs forecast</a>
                <a href="/?impact=19153&topic=electricity">Power at one campus</a>
              </nav>
            </details>
            <details className="methods">
              <summary>How we know<ChevronDown aria-hidden/></summary>
              <p>Listings follow <Source url="https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html">2025 Census boundaries</Source>.
                A campus can have several listings. Utilities and tax districts can cross county lines.</p>
              <p>Many factors influence prices and jobs. Shared timing alone cannot show cause. Projections can change.</p>
              <p>Annual electricity prices and industry jobs · {data.refreshed ? "checked "+data.refreshed : "nightly check unavailable, showing the last release"}. {data.local ? "Local publication "+data.local.day+". Each record shows when it was last checked." : "Local publication unavailable."}</p>
              <a href="/api/impact" download="cloudpost-impact.json">Download evidence (JSON)</a>
              <a href="/api/local-evidence" download="cloudpost-local-evidence.json">Download local coverage (JSON)</a>
            </details>
          </div>
        </> : <p role="status" className="impact-empty">{!loading ? <>Community evidence unavailable. <button onClick={refresh}>Retry</button></> : "Loading sources…"}</p>}
      </div>
      </>}
      <Horizon theme={theme} openPicker={openPicker} about={openAbout}/>
    </main>
  </>;
}
