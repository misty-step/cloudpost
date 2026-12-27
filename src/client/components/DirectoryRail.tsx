import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowDownWideNarrow, Check, ChevronRight, Droplet, Plus, Search, Zap, SlidersHorizontal, X } from "lucide-react";
import { hasPowerFigure, isProposalFacilityItem, classifyFacilityMwSplit, computeFleetSummary } from "@shared/fleet";
import { localArea, placeName, STATE_NAMES } from "@shared/query";
import type { FacilityIndexItem } from "@shared/types";
import { ACTIVITY_WINDOW_OPTIONS, COOLING_ORDER, DEFAULT_FILTERS, ISO_ORDER, LIFECYCLE_ORDER, SORT_OPTIONS } from "../lib/constants";
import { awaitingConnection, filterFacilities, filterParams, hasActiveFilters, isUndisclosedWater } from "../lib/filters";
import { COOLING_LABELS, EPISTEMIC_LABELS, formatDate, formatMw, RATING_LABEL, LIFECYCLE_LABELS } from "../lib/format";
import type { FilterState, SortKey } from "../lib/types";
import { getResearch } from "../lib/api";
import { annualPeriod, siteStage, Source, useReading } from "./Evidence";
import "../styles/directory.css";

interface DirectoryProps {
  sites: FacilityIndexItem[];
  filters: FilterState;
  onFilter: (filters: FilterState) => void;
  onFilters: () => void;
  onCoverage: () => void;
  onSelect: (id: string) => void;
  pins: string[];
  onPin: (id: string) => void;
}

export function DirectoryRail({ sites, filters, onFilter, onFilters, onCoverage, onSelect, pins, onPin }: DirectoryProps) {
  const [limit, setLimit] = useState(() => Math.max(50, history.state?.rows ?? 0));
  const list = useRef<HTMLDivElement>(null);
  // A new search starts at the top. Changing the lens or sort keeps the
  // same results, including any extra pages the reader has opened.
  const query = filterParams(filters).toString();
  const previous = useRef(query);
  useLayoutEffect(() => {
    const changed = query !== previous.current;
    previous.current = query;
    if (changed) setLimit(50);
    list.current?.scrollTo(0, changed ? 0 : history.state?.scroll ?? 0);
  }, [query]);
  const power = sites.filter(hasPowerFigure).length;
  const water = sites.filter(s => !isUndisclosedWater(s)).length;
  const active = hasActiveFilters({ ...filters, q: "" });
  const area = filters.area && localArea(filters.area);
  return <>
    <div className="search-tools">
      <label className="search">
        <Search size={18} />
        <input type="search" aria-label="Search sites" placeholder="Search data centers" value={filters.q}
          onChange={e => onFilter({ ...filters, q: e.target.value })} />
        {!filters.q && <kbd>/</kbd>}
      </label>
      <button className="pill" aria-pressed={active} onClick={onFilters}><SlidersHorizontal size={16} />Filters</button>
    </div>
    {filters.area && area && <a href={"/?impact="+filters.area} className="area-return">{placeName(filters.area)} <ChevronRight size={14}/></a>}
    <div className="results-bar">
      <h1 aria-live="polite">{sites.length.toLocaleString("en-US")} {sites.length === 1 ? "site" : "sites"}</h1>
      {active && <button className="clear" onClick={() => onFilter(DEFAULT_FILTERS)}>Reset <X size={13}/></button>}
      <label className="sort">
        <ArrowDownWideNarrow size={15}/>
        {SORT_OPTIONS.find(item => item.id === filters.sort)?.label}
        <select aria-label="Sort sites" value={filters.sort} onChange={e => onFilter({ ...filters, sort: e.target.value as SortKey })}>
          {SORT_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
    </div>
    <button className="coverage" onClick={onCoverage} aria-label="Data coverage and totals">
      <span><Zap size={15} aria-hidden/>Power {power.toLocaleString("en-US")}</span>
      <span><Droplet size={15} aria-hidden/>Water {water.toLocaleString("en-US")}</span>
      <span>Coverage <ChevronRight size={14}/></span>
    </button>
    <div ref={list} className="results" data-sort={filters.sort}>
      {area && !area.sites.length ? <div className="empty">
        <p>We haven’t cataloged sites in {placeName(filters.area!)} yet. Undocumented projects may exist.</p>
        <button className="pill primary" onClick={()=>onFilter({...DEFAULT_FILTERS, states:[area.state]})}>
          See sites in {STATE_NAMES[area.state]}
        </button>
      </div> : sites.length === 0 && <div className="empty">
        <p>No sites match this search.</p>
        <button className="pill primary" onClick={() => onFilter(DEFAULT_FILTERS)}>Clear search and filters</button>
      </div>}
      {sites.slice(0, limit).map(site => {
        const pinned = pins.includes(site.id);
        return <div className="site-row" data-pinned={pinned} key={site.id}>
          <button className="site-link" onClick={() => onSelect(site.id)}>
            <span className="site-ident">
              <strong>{site.name}</strong>
              <small>{site.city}, {site.state}</small>
              <small className="site-stage" data-status={site.catalogTier==="registry" ? "registry" : site.lifecycleStatus}>{siteStage(site)}</small>
            </span>
            <ResultFigure site={site} sort={filters.sort} />
          </button>
          <button className="pin" title={pinned ? "Remove from comparison" : pins.length === 3 ? "Comparison full" : "Add to comparison"}
            aria-label={`${pinned ? "Remove" : "Compare"} ${site.name}`} aria-pressed={pinned}
            disabled={!pinned && pins.length === 3} onClick={() => onPin(site.id)}>
            {pinned ? <Check size={16}/> : <Plus size={16}/>}
          </button>
        </div>;
      })}
      {sites.length > limit && <button className="pill more" onClick={() => setLimit(limit + 50)}>Show more sites</button>}
    </div>
  </>;
}

function ResultFigure({site, sort}: {site: FacilityIndexItem; sort: SortKey}) {
  if (sort === "grid") return <span className="figure">{site.isoRegion}
    <small>{awaitingConnection(site) ? "Pending" : site.interconnectionStatus === "energized" ? "Connected" : "Unknown"}</small>
  </span>;
  if (sort === "updated") return <span className="figure">{formatDate(site.lastUpdated)}</span>;
  if (sort === "water_mgd") {
    const { peakOrAvgWaterMgd: day, annualWaterMgy: year } = site;
    const quantity = day ?? year;
    const period = day == null && site.annualWaterAsOf && !site.waterProjection ? " · " + annualPeriod(site.annualWaterAsOf) : "";
    return <span className="figure">{quantity == null ? "—" :
      quantity.toLocaleString("en-US", { maximumFractionDigits: 4 }) + (day == null ? " M gal/yr" : " M gal/day")}
      <small>{site.waterProjection ? "Projection" : EPISTEMIC_LABELS[site.waterEpistemic]}{period}</small></span>;
  }
  const operational = sort === "operational_mw" || site.totalPlannedMw === null;
  const value = operational ? site.operationalMw : site.totalPlannedMw;
  if (sort !== "operational_mw" && value === null) {
    if (site.ratedMw != null && site.ratingScope) return <span className="figure">
      {formatMw(site.ratedMw)}<small>{RATING_LABEL[site.ratingScope]}</small>
    </span>;
    if (site.annualElectricityMwh != null) return <span className="figure">
      {site.annualElectricityMwh.toLocaleString("en-US")} MWh<small>Electricity · {site.electricityAsOf?.slice(0, 4)}</small>
    </span>;
  }
  const evidence = operational ? site.operationalMwEpistemic : site.totalPlannedMwEpistemic;
  const proposal = isProposalFacilityItem(site);
  const label = value === null ? "Undisclosed" : proposal && evidence !== "reported" ? "Proposed" :
    operational && evidence === "measured" ? "Operating" : EPISTEMIC_LABELS[evidence];
  return <span className="figure" title={operational ? "Operating capacity" : "Full build-out"} data-reported={proposal || evidence === "reported"}>
    {value === null ? "—" : formatMw(value)}<small>{label}</small>
  </span>;
}

export function Coverage({ sites, date, onSelect }: { sites: FacilityIndexItem[]; date: string; onSelect: (id: string) => void }) {
  const [showLog,setShowLog] = useState(false);
  const totals = computeFleetSummary(sites, date);
  const capacity = sites.map(classifyFacilityMwSplit);
  const zeroOnly = sites.filter(s => s.operationalMw === 0 && s.totalPlannedMw === null &&
    s.ratedMw == null && s.annualElectricityMwh == null).length;
  const projections = sites.filter(s => s.waterProjection || s.annualWaterProjection).length;
  const figures = [
    ["Operating", totals.verifiedOperationalMwTotal, "verifiedOperationalMw"],
    ["Full build-out", totals.verifiedPlannedMwTotal, "verifiedPlannedMw"],
    ["Reported or proposed", totals.reportedOrProposedMwTotal, "reportedOrProposedMw"],
  ] as const;
  return <section className="coverage-detail">
    <section className="coverage-bars">
      <h3>Of {sites.length.toLocaleString("en-US")} {sites.length===1 ? "site" : "sites"} in view</h3>
      {([["Power", totals.powerFacilityCount],["Water", totals.disclosedWaterFacilityCount],
        ["Both",totals.bothFacilityCount]] as const).map(([name,count])=>
        <label key={name}>{name}<meter aria-label={name+" figures"} value={count} max={sites.length||1}/>
          <b>{count.toLocaleString("en-US")}</b>
        </label>)}
      {zeroOnly > 0 && <small>{zeroOnly} {zeroOnly === 1 ? "site lists" : "sites list"} only 0 MW operating.</small>}
      {projections > 0 && <small>{projections} {projections === 1 ? "site has a water projection." : "sites have water projections."}</small>}
    </section>
    <details className="research-summary" onToggle={e=>{if (e.currentTarget.open) setShowLog(true);}}>
      <summary>National research log</summary>
      {showLog && <ResearchLog onSelect={onSelect}/>}
    </details>
    <h3>Power capacity</h3>
    {figures.map(([label, total, field]) => {
      const count = capacity.filter(row => row[field] !== null).length;
      return <div key={label}>
      <span>{label}<small>{count} {count === 1 ? "site" : "sites"}</small></span>
      <strong>{count ? formatMw(total) : "Unknown"}</strong>
    </div>;
    })}
    <p>Full build-out can include operating capacity. Adding them would double-count some projects.</p>
    <details className="reading-key"><summary>What the figures include</summary>
    <p>Both totals include estimates. MW totals exclude published ratings and annual electricity use.</p>
    <p>A water permit can set a ceiling well above actual use. Open any figure in a site record to see its basis.</p>
    </details>
    <small>National inventory · {formatDate(date)}<br/>Some buildings share a campus. Check each figure for the reporting period.</small>
  </section>;
}

function ResearchLog({onSelect}: {onSelect:(id: string) => void}) {
  const {data:report, loading, refresh} = useReading(useCallback((_: boolean, signal: AbortSignal) => getResearch(signal), []));
  if (!report) return <small role="status">{loading ? "Checking the log…" :
    <>Research log unavailable. <button className="cp-refresh" onClick={refresh}>Try again</button></>}</small>;
  return <>
      <small><Source url={report.run}>Nightly research · {formatDate(report.day)}</Source>
        {report.status === "stale" ? " · Overdue" : report.status === "partial" ? " · Some sources unavailable" : ""}
        {report.counts.addedWater != null && <><br/>Added this run · Water {report.counts.addedWater} · Electricity {report.counts.addedPower}
          {!!report.counts.addedWaterProjections && <> · Includes {report.counts.addedWaterProjections} water projections</>}</>}
        {report.counts.bulkChecked != null && <><br/>Checked {report.counts.bulkChecked.toLocaleString("en-US")} of {report.counts.bulkTargets.toLocaleString("en-US")} sites missing water figures across {report.counts.bulkSources} sources.
          {!!report.counts.bulkRechecked && <> Rechecked {report.counts.bulkRechecked} earlier matches.</>}</>}
        {!!report.counts.individualTargets && <><br/>Individual searches reached {report.counts.individualSearched.toLocaleString("en-US")} sites.
          {" "}Read original documents for {report.counts.individualRead.toLocaleString("en-US")}.</>}
      </small>
      {!!report.findings?.length && <details className="published">
        <summary>Published findings and sources ({report.findings.length})</summary>
        {report.findings.slice().reverse().sort((a,b) => b.reviewed.localeCompare(a.reviewed)).map(f =>
          <article key={f.id + f.metric}>
            <button onClick={() => onSelect(f.id)}>{f.name}
              {f.name === f.source.publisher && f.county && <> · {f.county}, {f.state}</>}
            </button>
            <small>{f.metric === "annualWaterMgy" && !f.projection
              ? f.value.toLocaleString("en-US", {maximumFractionDigits: 6}) + " M gal · " + annualPeriod(f.asOf)
              : (f.metric.includes("Water") ? "Water" : "Electricity") + (f.projection ? " projection" : "")}
              {" · "}<Source url={f.source.url}>{f.source.publisher}</Source></small>
          </article>)}
      </details>}
      <small>{report.counts.searched} searches · {report.counts.matched} operator ratings checked
      {!!report.counts.benchmarks && <> · {report.counts.benchmarks} annual figures checked</>}
      {!!report.counts.review && <> · {report.counts.review} cases awaiting review</>}
      </small>
  </>;
}

export function Filters({ initial, onApply, sites }: { initial: FilterState; onApply: (f: FilterState) => void; sites: FacilityIndexItem[] }) {
  const [draft, setDraft] = useState(initial);
  const update = (patch: Partial<FilterState>) => setDraft({ ...draft, ...patch });
  return <form className="filters" onSubmit={e => { e.preventDefault(); onApply(draft); }}>
    {draft.area && <fieldset><button type="button" aria-pressed="true" onClick={() => update({ area: undefined })}>
      {placeName(draft.area)} <X size={14}/> </button></fieldset>}
    <label>State<select value={draft.states.join(",")} onChange={e => update({ area: undefined, states: e.target.value ? e.target.value.split(",") : [] })}>
      <option value="">All states</option>
      {draft.states.length > 1 && <option>{draft.states.join(",")}</option>}
      {Object.entries(STATE_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select></label>
    <label>Grid region<select value={draft.isos.join(",")} onChange={e => update({ isos: e.target.value ? e.target.value.split(",") as FilterState["isos"] : [] })}>
      <option value="">All regions</option>
      {draft.isos.length > 1 && <option>{draft.isos.join(",")}</option>}
      {ISO_ORDER.map(iso => <option key={iso}>{iso}</option>)}
    </select></label>
    <fieldset><legend>Project stage</legend>
      {LIFECYCLE_ORDER.map(stage => <button type="button" key={stage} aria-pressed={draft.statuses.includes(stage)}
        onClick={() => update({ statuses: draft.statuses.includes(stage) ? draft.statuses.filter(s => s !== stage) : [...draft.statuses, stage] })}>
        {LIFECYCLE_LABELS[stage]}</button>)}
    </fieldset>
    <label>Minimum MW<input type="number" min="0" step="any" placeholder="Any" value={draft.minMw ?? ""}
      onChange={e => update({minMw: e.target.value ? Number(e.target.value) : null})}/></label>
    <label>Updated within<select value={draft.window} onChange={e => update({ window: e.target.value as FilterState["window"] })}>
      {ACTIVITY_WINDOW_OPTIONS.map(w => <option key={w.id} value={w.id}>{w.id === "all" ? "All dates" : w.label}</option>)}
    </select></label>
    <label>Cooling<select value={draft.coolings.join(",")} onChange={e => update({ coolings: e.target.value ? e.target.value.split(",") as FilterState["coolings"] : [] })}>
      <option value="">Any method</option>
      {draft.coolings.length > 1 && <option>{draft.coolings.join(",")}</option>}
      {COOLING_ORDER.map(c => <option key={c} value={c}>{COOLING_LABELS[c]}</option>)}
    </select></label>
    <label>Water figures<select value={draft.hasWater ? "yes" : draft.undisclosedWaterOnly ? "no" : ""}
      onChange={e => update({hasWater: e.target.value === "yes", undisclosedWaterOnly: e.target.value === "no"})}>
      <option value="">Any</option><option value="yes">Available</option><option value="no">Undisclosed</option>
    </select></label>
    <fieldset className="checks">
      <label><input type="checkbox" checked={draft.hasPower} onChange={e => update({hasPower: e.target.checked})}/>Power figures available</label>
      <label><input type="checkbox" checked={draft.contestedOnly} onChange={e => update({contestedOnly: e.target.checked})}/>Disputes or moratoriums</label>
      <label><input type="checkbox" checked={draft.verifiedOnly} onChange={e => update({verifiedOnly: e.target.checked, proposalsOnly: false})}/>Exclude unknown stages, proposals and press figures</label>
    </fieldset>
    <div className="apply">
      <button type="button" onClick={() => setDraft({ ...DEFAULT_FILTERS, q: initial.q, sort: initial.sort })}>Clear filters</button>
      <button className="pill primary">Show {filterFacilities(sites, draft).length.toLocaleString("en-US")} sites</button>
    </div>
  </form>;
}
