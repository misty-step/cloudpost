import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowLeft, Check, Download, Layers, Plus, X } from "lucide-react";
import type { FacilitiesIndexApiResponse } from "@shared/types";
import { areaOf, filterFacilityIndex } from "@shared/query";
import { fetchFacilitiesIndex } from "../lib/api";
import { CopyLink, useAppearance } from "../lib/appearance";
import { BASEMAP_OPTIONS, DEFAULT_FILTERS, LENS_OPTIONS } from "../lib/constants";
import { buildFacilityExportUrl, filterFacilities, filterParams, hasActiveFilters, sortSites } from "../lib/filters";
import type { AnalyticalLens, BasemapMode, SortKey } from "../lib/types";
import type { ParsedUrlState } from "../lib/urlState";
import { writeUrlState } from "../lib/urlState";
import { Coverage, DirectoryRail, Filters } from "./DirectoryRail";
import { FacilityDrawer } from "./FacilityDrawer";
import { FeedbackButton } from "./Feedback";
import { Segment } from "./Segment";
import { ThemeControl } from "./ThemeControl";

const loadMap = () => import("./MapCanvas").then(m => ({ default: m.MapCanvas }));
const MapCanvas = lazy(loadMap);
const ComparisonModal = lazy(() => import("./ComparisonModal").then(m => ({ default: m.ComparisonModal })));
const LivePulseModal = lazy(() => import("./LivePulseModal").then(m => ({ default: m.LivePulseModal })));

const titles = {
  coverage: "Data coverage", filters: "Filter sites", compare: "Compare sites",
  updates: "Filings and grid", exports: "Download sites",
};
type Panel = keyof typeof titles;
const lensSort: Record<AnalyticalLens, SortKey> = {
  capacity: "planned_mw", water: "water_mgd", grid: "grid", activity: "updated",
};

function Dialog({ panel, children, close }: { panel: Panel; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="panel-title" data-panel={panel}
    onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="panel">
      <div className="panel-bar">
        <h2 id="panel-title">{titles[panel]}</h2>
        {panel === "compare" && <CopyLink/>}
        <button className="icon" aria-label="Close" onClick={close}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function Atlas({ initial }: { initial: ParsedUrlState }) {
  const [data, setData] = useState<FacilitiesIndexApiResponse>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    document.title = "Site map · Cloudpost";
    // Start the map chunk alongside the index. React.lazy handles import errors.
    void loadMap().catch(() => {});
    const controller = new AbortController();
    fetchFacilitiesIndex(controller.signal).then(setData).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  if (!data) {
    return <main className="loading" role="status">
      <img width="32" alt="" src="/mark.svg"/>Cloudpost
      {failed
        ? <><p>Couldn’t load the site index.</p><button className="pill primary" onClick={() => location.reload()}>Try again</button><FeedbackButton/></>
        : <p>Loading the atlas…</p>}
    </main>;
  }

  return <AtlasWorkspace data={data} initial={initial} />;
}

function AtlasWorkspace({ data, initial }: { data: FacilitiesIndexApiResponse; initial: ParsedUrlState }) {
  const [mode, setMode] = useState(initial.theme);
  const theme = useAppearance(mode);
  const [view, setView] = useState(initial.view);
  const [lens, setLens] = useState(initial.lens);
  const [basemap, setBasemap] = useState(initial.basemap);
  const [filters, setFilters] = useState(() => {
    const linked = data.facilities.find(site => site.id === initial.facilityId);
    return linked && !filterFacilities([linked], initial.filters).length ? DEFAULT_FILTERS : initial.filters;
  });
  const [selectedId, setSelectedId] = useState(initial.facilityId);
  const [pins, setPins] = useState(() => [...new Set(initial.compareIds)].filter(id => data.facilities.some(s => s.id === id)));
  const [panel, setPanel] = useState<Panel | null>(initial.comparing && pins.length > 1 ? "compare" : null);
  const query = filterParams(filters).toString();
  const matches = useMemo(() => filterFacilityIndex(data.facilities, new URLSearchParams(query)).items, [query, data]);
  const results = useMemo(() => sortSites(matches, filters.sort), [matches, filters.sort]);
  const selected = data.facilities.find(s => s.id === selectedId) ?? null;
  const compare = pins.map(id => data.facilities.find(s => s.id === id)!);
  const pinned = selected && pins.includes(selected.id);
  const [expanded, setExpanded] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  function select(id: string) {
    if (!selected && !panel) previousFocus.current = document.activeElement as HTMLElement | null;
    setPanel(null);
    if (!results.some(s => s.id === id)) setFilters(DEFAULT_FILTERS);
    setSelectedId(id);
  }
  function togglePin(id: string) {
    setPins(ids => ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id].slice(0, 3));
  }
  useEffect(() => {
    if (selected) back.current?.focus({ preventScroll: true });
    else previousFocus.current?.focus({ preventScroll: true });
  }, [selected]);
  useEffect(() => {
    writeUrlState({ facilityId: selected?.id ?? null, view, lens, basemap, filters, compareIds: pins, comparing: panel === "compare" });
  }, [selected, view, lens, basemap, filters, pins, panel]);
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (panel || document.querySelector("dialog[open]") || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (selected) setSelectedId(null);
        else if (expanded) setExpanded(false);
        return;
      }
      if (e.key === "/" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setSelectedId(null);
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.search input')?.focus());
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [panel, selected, expanded]);

  return <>
    <header className="mast">
      <a className="wordmark" href="/" title="Cloudpost home">
        <img alt="" src={theme === "light" ? "/mark.svg" : "/mark-dark.svg"} width="44" height="37" />Cloudpost
      </a>
      <nav className="page-links"><a href={"/?impact="+encodeURIComponent(selected ? areaOf(selected) : filters.area ?? (filters.states.length === 1 ? filters.states[0] : "US"))}>Community impact</a><a aria-current="page" href="/?map=1">Site map</a></nav>
      <div className="utilities">
        <button className="pill" aria-label="Filings and grid" onClick={() => setPanel("updates")}><Activity size={17}/>Filings<span> and grid</span></button>
        <FeedbackButton compact/>
        <button className="icon" title="Download sites" aria-label="Download sites" onClick={() => setPanel("exports")}><Download size={18}/></button>
        <ThemeControl mode={mode} resolved={theme} onChange={setMode}/>
      </div>
    </header>
    <main className="workspace" data-expanded={expanded} data-reading={!!selected}>
      <section className="cartography" aria-label="Map of US data centers">
        <Suspense fallback={<div className="atlas-map atlas-unavailable" role="status">Loading map…</div>}>
          <MapCanvas facilities={matches} area={filters.area} filtered={hasActiveFilters(filters)} selected={selected} theme={theme} lens={lens} basemap={basemap}
            isoRegions={data.isoRegions} initialView={initial.hasExplicitCoords ? initial.view : undefined} onSelect={select} onMove={setView}/>
        </Suspense>
        <Segment className="lenses" label="Map highlights" options={LENS_OPTIONS} value={lens}
          onChange={id => { setLens(id); setFilters({ ...filters, sort: lensSort[id] }); }}/>
        <label className="layers icon" title="Change base map">
          <Layers size={18}/>
          <select aria-label="Base map" value={basemap} onChange={e => setBasemap(e.target.value as BasemapMode)}>
            {BASEMAP_OPTIONS.map(({id,label}) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </section>
      <section className="directory" aria-label="Sites">
        <button className="expand" aria-label={expanded ? "Show map" : "Expand list"} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><span/></button>
        <div className="index" hidden={!!selected}>
          <DirectoryRail sites={results} filters={filters} onFilter={setFilters} onFilters={() => setPanel("filters")}
            onCoverage={() => setPanel("coverage")} onSelect={select} pins={pins} onPin={togglePin}/>
        </div>
        {selected && <>
          <div className="record-bar">
            <button ref={back} onClick={() => setSelectedId(null)}><ArrowLeft size={17}/>All results</button>
            <CopyLink key={selected.id} site/>
            <button className="pill" aria-pressed={!!pinned} disabled={!pinned && pins.length === 3} onClick={() => togglePin(selected.id)}>
              {pinned ? <Check size={15}/> : <Plus size={15}/>}Compare
            </button>
          </div>
          <div key={selected.id} className="record-scroll"><FacilityDrawer facility={selected}/></div>
        </>}
        {pins.length > 0 && <div className="tray">
          <button title="Clear comparison" aria-label="Clear comparison" className="icon" onClick={() => setPins([])}><X size={18}/></button>
          <span>{pins.length} of 3 selected</span>
          <button className="pill primary" disabled={pins.length < 2} onClick={() => setPanel("compare")}>
            {pins.length === 1 ? "Select one more" : "Compare sites"}
          </button>
        </div>}
      </section>
    </main>
    {panel && <Dialog panel={panel} close={() => setPanel(null)}>
      {panel === "filters" && <Filters initial={filters} sites={data.facilities} onApply={next => { setFilters(next); setPanel(null); }}/>}
      {panel === "coverage" && <Coverage onSelect={select} sites={results} date={data.summary.censusGeneratedAt}/>}
      {panel === "compare" && <Suspense fallback={<p role="status">Loading comparison…</p>}>
        <ComparisonModal facilities={compare} onSelect={select} onRemove={id => {
          togglePin(id);
          if (pins.length === 2) setPanel(null);
        }}/>
      </Suspense>}
      {panel === "updates" && <Suspense fallback={<p role="status">Loading live feeds…</p>}>
        <LivePulseModal facilities={data.facilities} onSelect={select}/>
      </Suspense>}
      {panel === "exports" && <div className="exports">
        <p>{results.length.toLocaleString("en-US")} sites matching your search</p>
        <a className="pill primary" href={buildFacilityExportUrl("csv", filters)} download>CSV <Download size={16}/></a>
        <a className="pill" href={buildFacilityExportUrl("geojson", filters)} download>GeoJSON <Download size={16}/></a>
      </div>}
    </Dialog>}
  </>;
}
