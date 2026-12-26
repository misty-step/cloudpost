import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowUpRight, BriefcaseBusiness, Building2, ChevronDown, Droplet, Landmark, UtilityPole, Waves, Zap } from "lucide-react";
import { localArea, placeName, placeParams, STATE_NAMES } from "@shared/query";
import { hasPowerFigure, hasWaterFigure } from "@shared/fleet";
import type { EvidenceBook, FacilitiesIndexApiResponse, FacilitiesSummaryApiResponse, ImpactResponse, ImpactTopic, StoryEdition } from "@shared/types";
import { getJson } from "../lib/api";
import { communityId, defaultTopic, mapUrl, number, relevantSeries, topics } from "../lib/community";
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
import { Locator, type LocatorSite } from "./Locator";
import { PlaceSearch } from "./PlaceSearch";
import { FollowButton } from "./WatchControls";
import { LocalRecords, hasLocalRecords } from "./LocalRecords";
import { Source } from "./Evidence";
import { Stages, LocalFigures } from "./AreaEvidence";
import { ImpactChart } from "./ImpactChart";
import { Projects, ProjectHistory } from "./Projects";
import "../styles/community.css";
import "../styles/overview.css";

// Navigation keeps completed readings for this page only. Never display a
// previous place's response while a new request is in flight or unavailable.
function useReadingAt<T>(url: string | null) {
  const [cache, setCache] = useState(() => new Map<string, T>());
  const [failed, setFailed] = useState<string | null>(null);
  const data = url ? cache.get(url) : undefined;
  useEffect(() => {
    if (!url || data !== undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(null);
    getJson<T>(url, signal).then(result => {
      if (!signal.aborted) setCache(previous => new Map(previous).set(url, result));
    }).catch(() => {
      if (!signal.aborted) setFailed(url);
    });
    return () => controller.abort();
  }, [url, data, cache]);
  const refresh = () => {
    if (!url) return;
    setFailed(null);
    setCache(previous => {
      const next = new Map(previous);
      next.delete(url);
      return next;
    });
  };
  return { data: data ?? null, loading: !!url && data === undefined && failed !== url, refresh };
}

const emptySites: FacilitiesIndexApiResponse["facilities"] = [];

const icons = { buildings: Building2, water: Droplet, electricity: Zap, "electricity-price": UtilityPole,
  "water-price": Waves, jobs: BriefcaseBusiness, tax: Landmark, noise: Activity };
const sections = {...topics,noise:"Noise"};
const subjects = (Object.keys(sections) as (keyof typeof sections)[]).map(id=>{
  const Icon = icons[id];
  return {id, label:sections[id], icon:<Icon size={18} aria-hidden/>};
});

const titles: Record<ImpactTopic, string> = {
  buildings:"When were data centers built?", water:"How much water do data centers use?", electricity:"How much power do data centers use?",
  "electricity-price":"What do households pay for electricity?", "water-price":"What do households pay for water?",
  jobs:"What do we know about jobs?", tax:"What do the tax records show?",
};

export function Community({ header, theme }: {
  theme: ResolvedTheme; header: (place: string, open: () => void, about: () => void, home: boolean) => React.ReactNode;
}) {
  const about = useRef<HTMLDialogElement>(null);
  const openAbout = () => about.current?.showModal();
  const heroSearch = useRef<HTMLInputElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [params, setParams] = useState(()=>new URLSearchParams(location.search));
  const input = params.get("impact") ?? "";
  const place = communityId(input);
  const area = localArea(place);
  const state = area?.state;
  const archive = params.get("view") === "records";
  const requested = params.get("topic") ?? "";
  const exploring = requested === "noise" || Object.hasOwn(topics, requested) ||
    ["period","metric","since","against","stage","era","basis"].some(k=>params.has(k));
  const isHome = !archive && !exploring && place === "US";
  const wantsLibrary = params.has("library");
  const needsBook = ["promises", "delivery"].includes(params.get("view") ?? "") ||
    params.has("case") || params.has("pilot");

  function openPicker() {
    if (isHome && heroSearch.current) {
      heroSearch.current.scrollIntoView({ behavior: "smooth", block: "center" });
      heroSearch.current.focus();
      heroSearch.current.click();
      return;
    }
    setPickerOpen(true);
  }
  const regionUrl = (impact: string) => "/?" + new URLSearchParams({impact, ...(requested ? {topic:requested} : {})});
  const noise = requested === "noise";
  const topic = Object.hasOwn(topics,requested) ? requested as ImpactTopic : defaultTopic(place);

  const summary = useReadingAt<FacilitiesSummaryApiResponse>(isHome ? "/api/facilities?view=summary" : null);
  const summaryPins = useMemo(() => summary.data?.pins.map<LocatorSite>(
    ([state, lng, lat]) => ({state, coordinates:[lng, lat]}),
  ), [summary.data]);
  const siteParams = placeParams(place);
  siteParams.set("view", "index");
  siteParams.set("omit", "regions");
  const needsSites = !isHome && !archive;
  const sites = useReadingAt<FacilitiesIndexApiResponse>(needsSites ? "/api/facilities?" + siteParams : null);
  const list = sites.data?.facilities ?? emptySites;
  const sitesUnavailable = needsSites && !sites.data;
  const siteStatus = sitesUnavailable && <p role="status" className="local-unavailable">
    {sites.loading ? "Loading sites…" : <>Site listings unavailable. <button onClick={sites.refresh}>Retry</button></>}
  </p>;

  const impactParams = new URLSearchParams({place:archive ? "US" : place});
  if (isHome || archive) impactParams.set("scope", "home");
  const against = params.get("against");
  if (exploring && against && against !== "off") impactParams.set("against", against);
  const {data, loading, refresh} = useReadingAt<ImpactResponse>("/api/impact?" + impactParams);
  const library = isHome && wantsLibrary;
  const storyUrl = library ? "/api/stories" : place === "US"
    ? "/api/stories?scope=home" : "/api/stories?place=" + encodeURIComponent(place);
  const {data:edition, loading:publishing, refresh:reloadStories} = useReadingAt<StoryEdition>(storyUrl);
  const {data:book, loading:checking, refresh:retryBook} = useReadingAt<EvidenceBook>(
    needsBook && !archive && !exploring ? "/api/records?view=book" : null,
  );

  const stories = edition?.stories.filter(s=>s.place===place) ?? [];
  const selected = params.get("story");
  const guide = featured(place) && (!selected || (!publishing && !stories.some(s=>s.id===selected)));
  const selectedState = params.get("jurisdiction") ?? "";
  const tracking = place==="US" && ["delivery","promises"].includes(params.get("view")??"") &&
    Object.hasOwn(STATE_NAMES,selectedState) ? selectedState : place;
  const entries = edition?.commitments.filter(c=>tracking==="US" || c.place===tracking || localArea(c.place)?.state===tracking) ?? [];
  const pane = useRef<HTMLElement>(null);
  const moving = useRef(false);
  const focusView = useRef(params.has("view")||params.has("case"));
  const rows = relevantSeries(data?.series ?? [], place, topic);
  const navigate = (next: URLSearchParams, push = true) => {
    if (push) {
      moving.current = true;
      focusView.current = next.has("view")||next.has("case");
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
      const view = params.get("view");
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
  const questions = data && <Questions place={place} key={"questions-"+place} data={data} book={book} params={params} change={change}
    checking={checking} retry={retryBook} openTopic={viewTopic}
    openRecords={()=>navigate(new URLSearchParams({impact:tracking,view:"records"}))}>
    {entries.length>0 && !params.get("status") && <Commitments sites={list} place={tracking} entries={entries} checked={edition?.run ? edition.day : null}/>}
  </Questions>;
  return <>
    {header(place, openPicker, openAbout, isHome)}
    <About dialog={about} data={data} edition={edition}/>
    <PlaceSearch variant="popover" open={pickerOpen} onClose={() => setPickerOpen(false)} place={place} onPick={changePlace}/>
    <main className="community" tabIndex={-1} ref={pane} onClick={e=>{
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/?impact="],a[href="/"]');
      if (!link || link.target || link.hasAttribute("download")) return;
      e.preventDefault();
      navigate(new URLSearchParams(link.search));
    }}>
      {archive ? <Records key={place} place={place} params={params} change={change}/> : !exploring ? <>
        {data && !sitesUnavailable && (!isHome || data.visit) && <SinceVisit data={data} place={place} sites={list} openTopic={viewTopic}/>}
        {place==="US" ?
          <>
            <Front sites={summaryPins ?? emptySites} pinsStatus={summaryPins ? undefined : summary.loading ? "Loading sites…" : "Site listings unavailable"} theme={theme} changePlace={changePlace} openPicker={openPicker} searchRef={heroSearch}/>
            {!summary.loading && !summary.data && <p className="local-unavailable">Site listings unavailable. <button onClick={summary.refresh}>Retry</button></p>}
            {questions}
            <Shelf data={data} edition={edition} params={params} update={change} loadingLibrary={library && publishing}/>
          </> : <>
            <Breadcrumbs place={place} current={guide}/>
            {guide && data && siteStatus}
            {guide && (loading || data) ?
              data && <FieldStory key={place} place={place} data={data} openTopic={viewTopic}/> :
              <Region key={place} place={place} sites={list} siteStatus={siteStatus} theme={theme} changePlace={changePlace} openPicker={openPicker}/>}
          </>}
        {place!=="US" && !selected && questions}
        {area && !guide && <>
          {data && !sitesUnavailable && !publishing && !stories.some(s=>s.kind!=="context" && s.kind!=="inventory") &&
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
      <div className="explorer-return"><nav aria-label="Related places"><a href={place==="US"?"/":"/?impact="+place+(selected?"&story="+encodeURIComponent(selected):"")}>← {placeName(place)} overview</a>{state && <> · <a href={regionUrl(state)}>{STATE_NAMES[state]}</a></>}{place!=="US" && <> · <a href={regionUrl("US")}>United States</a></>}</nav></div>
      <div className="atlas-band">
        <section className="area-heading" data-national={place==="US"}>
          <div className="place-title">
            <h1><button aria-label={"Change place, " + placeName(place)} onClick={openPicker}>
              {area?.name ?? placeName(place)} <ChevronDown aria-hidden/>
            </button></h1>
            <div className="local-counts">{list.length ? <>
              <a href={mapUrl(place)} title="Open site map">
                <strong>{number(list.length)}<ArrowUpRight size={18}/></strong>{list.length===1?"Site listed":"Sites listed"}
              </a>
              <button onClick={()=>viewTopic("electricity")}><strong>{number(power)}</strong>With power data</button>
              <button onClick={()=>viewTopic("water")}><strong>{number(water)}</strong>With water data</button>
            </> : sitesUnavailable ? siteStatus : <div className="no-sites">
              No listings in the atlas yet
              {state && <a href={mapUrl(state)}>See {placeName(state)} sites <ArrowUpRight size={15}/></a>}
            </div>}</div>
            {place !== "US" && <div className="place-follow-row">
              <FollowButton compact target={{ targetType: "place", targetId: place, label: placeName(place), placeId: place }}/>
            </div>}
          </div>
          <Locator openPicker={openPicker} place={place} sites={list} theme={theme} changePlace={changePlace} pinsStatus={sitesUnavailable ? sites.loading ? "Loading sites…" : "Site listings unavailable" : undefined} topic={requested}/>
        </section>
      </div>
      <div className="subjects">
        <Segment className="topic-strip" variant="tabs" label="Explore impacts" options={subjects}
          value={activeTopic} onChange={viewTopic}/>
      </div>
      <div className="folio">
        {sitesUnavailable ? null : data ? <>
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
