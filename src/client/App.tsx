import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowLeft, Check, CircleDashed, Download, Layers, Link, Moon, Plus, Search, Sun, X } from "lucide-react";
import type { FacilitiesIndexApiResponse } from "@shared/types";
import { Community } from "./components/Community";
import { mapUrl } from "./lib/community";
import { ComparisonModal } from "./components/ComparisonModal";
import { Coverage, DirectoryRail, Filters } from "./components/DirectoryRail";
import { FacilityDrawer } from "./components/FacilityDrawer";
import { LivePulseModal } from "./components/LivePulseModal";
import { MapCanvas } from "./components/MapCanvas";
import { fetchFacilitiesIndex } from "./lib/api";
import { BASEMAP_OPTIONS, DEFAULT_FILTERS, LENS_OPTIONS } from "./lib/constants";
import { areaOf, filterFacilityIndex } from "@shared/query";
import { buildFacilityExportUrl, filterFacilities, filterParams, hasActiveFilters, sortSites } from "./lib/filters";
import type { AnalyticalLens, BasemapMode, ResolvedTheme, SortKey, ThemeMode } from "./lib/types";
import { readInitialUrlState, writeUrlState } from "./lib/urlState";

const titles = {
  coverage: "Data coverage", filters: "Filter sites", compare: "Compare sites",
  updates: "Filings and grid", exports: "Download sites",
};
type Panel = keyof typeof titles;
const highlight: Record<AnalyticalLens, string> = {
  capacity: "Power figures", water: "Water figures", grid: "Pending connection", activity: "Updated in 30 days",
};
const lensSort: Record<AnalyticalLens, SortKey> = {
  capacity: "planned_mw", water: "water_mgd", grid: "grid", activity: "updated",
};
const modes = { system: "light", light: "dark", dark: "system" } as const;
const initial = readInitialUrlState();
const page = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
const communityPage = page.has("impact") || [...page.keys()].every(k => k === "theme" || k.startsWith("utm_"));

function CopyLink({ site = false }: { site?: boolean }) {
  const [status, setStatus] = useState<"Copied" | "Copy failed" | null>(null);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  return <button className="copy" aria-label="Copy link" title="Copy link" onClick={async () => {
    const url = new URL(location.href);
    // Fit the site to the recipient’s screen even if the camera is still moving.
    if (site) for (const key of ["lat", "lng", "z", "pitch"]) url.searchParams.delete(key);
    try { await navigator.clipboard.writeText(url.href); setStatus("Copied"); }
    catch { setStatus("Copy failed"); }
  }}>{status ?? <Link size={16}/>}</button>;
}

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

function useAppearance(mode: ThemeMode) {
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const theme: ResolvedTheme = mode === "system" ? (dark ? "dark" : "light") : mode;
  useLayoutEffect(() => {
    document.documentElement.dataset.mbTheme = theme;
    try { localStorage.setItem("cloudpost:theme", mode); } catch { /* Private browsing */ }
  }, [mode, theme]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => setDark(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return theme;
}

export function App() {
  const [data, setData] = useState<FacilitiesIndexApiResponse>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchFacilitiesIndex(controller.signal).then(setData).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);
  if (!data) return <main className="loading" role="status">
    <img width="32" alt="" src="/mark.svg"/>Cloudpost
    {failed ? <><p>Couldn’t load the site index.</p><button className="pill primary" onClick={() => location.reload()}>Try again</button></> : <p>Loading the atlas…</p>}
  </main>;
  return communityPage ? <Overview sites={data.facilities}/> : <Atlas data={data}/>;
}

function Overview({sites}: {sites: FacilitiesIndexApiResponse["facilities"]}) {
  const [mode, setMode] = useState(initial.theme);
  const theme = useAppearance(mode);
  const Icon = mode === "system" ? CircleDashed : mode === "light" ? Sun : Moon;
  return <Community catalog={sites} theme={theme} header={(place, open) => <header className="mast overview">
    <a className="wordmark" href="/" title="Cloudpost">
      <img alt="" src={theme === "light" ? "/mark.svg" : "/mark-dark.svg"} width="30" height="30" />Cloudpost
    </a>
    <nav className="page-links"><a aria-current="page" href={"/?impact="+place}>Community impact</a><a href={mapUrl(place)}>Site map</a></nav>
    <div className="utilities"><button className="find-place pill primary" aria-label="Find a place" onClick={open}>
      <Search aria-hidden size={16}/><span>Find a place</span>
    </button><CopyLink/><button className="icon" aria-label={"Theme: "+mode+". Use "+modes[mode]+" theme"} onClick={()=>setMode(modes[mode])}><Icon size={19}/></button></div>
  </header>}/>;
}

function Atlas({data}: {data: FacilitiesIndexApiResponse}) {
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
  const ThemeIcon = mode === "system" ? CircleDashed : mode === "light" ? Sun : Moon;
  const themeLabel = `Theme: ${mode}. Use ${modes[mode]} theme`;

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
      if (panel || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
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
      <a className="wordmark" href="/?map=1" title="Reset atlas">
        <img alt="" src={theme === "light" ? "/mark.svg" : "/mark-dark.svg"} width="30" height="30" />Cloudpost
      </a>
      <nav className="page-links"><a href={"/?impact="+encodeURIComponent(selected ? areaOf(selected) : filters.area ?? (filters.states.length === 1 ? filters.states[0] : "US"))}>Community impact</a><a aria-current="page" href="/?map=1">Site map</a></nav>
      <div className="utilities">
        <button className="pill" onClick={() => setPanel("updates")}><Activity size={17}/>Filings<span> and grid</span></button>
        <button className="icon" title="Download sites" aria-label="Download sites" onClick={() => setPanel("exports")}><Download size={18}/></button>
        <button className="icon" aria-label={themeLabel} title={themeLabel} onClick={() => setMode(modes[mode])}><ThemeIcon size={19}/></button>
      </div>
    </header>
    <main className="workspace" data-expanded={expanded} data-reading={!!selected}>
      <section className="cartography" aria-label="Map of US data centers">
        <MapCanvas facilities={matches} area={filters.area} filtered={hasActiveFilters(filters)} selected={selected} theme={theme} lens={lens} basemap={basemap}
          isoRegions={data.isoRegions} initialView={initial.hasExplicitCoords ? initial.view : undefined} onSelect={select} onMove={setView}/>
        <div className="lenses" role="group" aria-label="Map highlights">
          {LENS_OPTIONS.map(({id,label}) => <button key={id} aria-pressed={lens === id} onClick={() => { setLens(id); setFilters({ ...filters, sort: lensSort[id] }); }}>{label}</button>)}
        </div>
        <label className="layers icon" title="Change base map">
          <Layers size={18}/>
          <select aria-label="Base map" value={basemap} onChange={e => setBasemap(e.target.value as BasemapMode)}>
            {BASEMAP_OPTIONS.map(({id,label}) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="legend"><strong>Site count</strong><span>{highlight[lens]}</span><span>Other sites</span></div>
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
      {panel === "compare" && <ComparisonModal facilities={compare} onSelect={select} onRemove={id => {
        togglePin(id);
        if (pins.length === 2) setPanel(null);
      }}/>}
      {panel === "updates" && <LivePulseModal facilities={data.facilities} onSelect={select}/>}
      {panel === "exports" && <div className="exports">
        <p>{results.length.toLocaleString("en-US")} sites matching your search</p>
        <a className="pill primary" href={buildFacilityExportUrl("csv", filters)} download>CSV <Download size={16}/></a>
        <a className="pill" href={buildFacilityExportUrl("geojson", filters)} download>GeoJSON <Download size={16}/></a>
      </div>}
    </Dialog>}
  </>;
}
