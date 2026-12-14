import { useMemo, useState } from "react";
import { ArrowRight, Building2, CalendarDays, CircleAlert, Clock3, Files, Landmark, Search, Server } from "lucide-react";
import type { ActivityWindow, FacilityIndexItem, LivePulseSignal, PulseStream } from "@shared/types";
import { fetchLiveGrid, fetchLivePulse } from "../lib/api";
import { ISO_ORDER } from "../lib/constants";
import { isWithinActivityWindow } from "../lib/filters";
import { EPISTEMIC_LABELS, formatDate, formatTimestamp, PULSE_STREAM_LABELS } from "../lib/format";
import { amount, freshness, GridFacts, gridLabel, Refresh, Source, useReading } from "./Evidence";
import { Segment } from "./Segment";

interface Props {
  facilities: FacilityIndexItem[];
  onSelect: (id: string) => void;
}

function loadFilings(refresh: boolean, signal: AbortSignal) {
  return fetchLivePulse({ window: "all", refresh }, signal);
}

const streams = Object.keys(PULSE_STREAM_LABELS) as PulseStream[];
const streamIcons = { federal_register: Landmark, sec_edgar: Building2, peeringdb: Server };
const feedStatus = { live: "Updated", stale: "Stale", degraded: "Unavailable" };

function Regions() {
  const grid = useReading(fetchLiveGrid);
  const entries = ISO_ORDER.map(iso => {
    const region = grid.data?.regions[iso];
    const status = region ? freshness(region) : "Unavailable";
    const demand = status === "Unavailable" ? null : region?.demandMw ?? null;
    return {iso, region, demand, status};
  }).sort((a,b) => (b.demand ?? -1) - (a.demand ?? -1));
  const maximum = entries[0].demand ?? 0;
  const timestamp = entries[0].region?.observedAt ?? null;
  const sharedTime = timestamp && entries.every(({region,status}) =>
    region?.observedAt === timestamp && status === entries[0].status);
  return <>
    <div className="cp-row cp-grid-heading">
      <h3>Electricity demand</h3>
      <Refresh {...grid} />
    </div>
    {!grid.data ? <p role="status">{grid.loading ? "Loading grid data…" : "Grid data unavailable."}</p> :
      <>
        <div className="cp-scope cp-grid-scope">
          <span>All customers in each reporting area</span>
          {sharedTime && <span><Clock3 size={14} aria-hidden /> {entries[0].status} · {formatTimestamp(timestamp)}</span>}
        </div>
        <div className="cp-regions mb-accordion" data-shared={!!sharedTime}>
          {entries.map(({iso,region,status,demand}) => {
            if (!region) return <div key={iso} className="cp-offline">{iso}<small>Unavailable</small></div>;
            return <details key={iso} className="cp-region">
              <summary>
                <strong>{gridLabel(region)}</strong>
                <span className="cp-bar" aria-hidden>
                  {demand !== null && maximum > 0 && <span style={{width: (demand / maximum) * 100 + "%"}} />}
                </span>
                {amount(demand, "MW")}
                {!sharedTime && <small>
                  {status !== "Unavailable" && <>{status} · {formatTimestamp(region.observedAt)}</>}
                </small>}
              </summary>
              <GridFacts grid={region} />
            </details>;
          })}
        </div>
        <p className="cp-scope">SOCO covers part of SERC. NW covers part of WECC.</p>
      </>}
  </>;
}

function Filing({item, sites, onSelect}: {
  item: LivePulseSignal; sites: Map<string,string>; onSelect: Props["onSelect"];
}) {
  const Icon = streamIcons[item.stream];
  const matches = item.matchedFacilityIds?.filter(id => sites.has(id)) ?? [];
  return <details className="cp-filing">
    <summary>
      <Icon size={17} aria-hidden />
      <span>
        <small>
          <strong>{PULSE_STREAM_LABELS[item.stream]}</strong>
          {EPISTEMIC_LABELS[item.epistemic]}
          {!!matches.length && <span>{matches.length} possible {matches.length === 1 ? "match" : "matches"}</span>}
        </small>
        {item.title}
      </span>
    </summary>
    <div className="cp-document">
      <small>{item.publisher}</small>
      <p>{item.summary}</p>
      <div className="cp-links">
        <Source url={item.url}>View source</Source>
        {item.pdfUrl && <Source url={item.pdfUrl}>Original PDF</Source>}
      </div>
      {matches.map(id =>
        <button type="button" key={id} onClick={() => onSelect(id)}>
          <span>Possible match · {sites.get(id)}</span><ArrowRight size={15} aria-hidden />
        </button>
      )}
    </div>
  </details>;
}

function Filings({ facilities, onSelect }: Props) {
  const [stream, setStream] = useState<PulseStream | "all">("all");
  const [period, setPeriod] = useState<ActivityWindow>("30d");
  const [search, setSearch] = useState("");
  const feed = useReading(loadFilings);
  const byId = useMemo(() => new Map(facilities.map(f => [f.id, f.name])), [facilities]);
  const term = search.trim().toLowerCase();
  const items = (feed.data?.items ?? []).filter(item =>
    (stream === "all" || item.stream === stream) && isWithinActivityWindow(item.publishedAt, period) &&
    (!term || [item.title, item.summary, item.publisher, item.documentNumber, item.tickerOrCik,
      ...(item.matchedFacilityIds?.map(id => byId.get(id)) ?? [])].join(" ").toLowerCase().includes(term))
  );
  const days = new Map<string, LivePulseSignal[]>();
  for (const item of items) {
    const day = item.publishedAt.slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(item);
  }
  return <>
    <div className="cp-query">
      <label className="cp-search">
        <Search size={16} aria-hidden />
        <input type="search" value={search} onChange={e=>setSearch(e.target.value)}
          aria-label="Search filings" placeholder="Search filings" />
      </label>
      <label>
        <Files size={16} aria-hidden />
        <select aria-label="Filing source" value={stream} onChange={e => setStream(e.target.value as typeof stream)}>
          <option value="all">All sources</option>
          {streams.map(id => <option key={id} value={id}>{PULSE_STREAM_LABELS[id]}</option>)}
        </select>
      </label>
      <label>
        <CalendarDays size={16} aria-hidden />
        <select aria-label="Filing period" value={period} onChange={e => setPeriod(e.target.value as ActivityWindow)}>
          <option value="24h">24 hours</option>
          <option value="7d">7 days</option>
          <option value="30d">30 days</option>
          <option value="90d">90 days</option>
          <option value="all">All dates</option>
        </select>
      </label>
    </div>
    <div className="cp-row cp-feed-status">
      {!feed.data ? <p role="status">{feed.loading ? "Looking up filings…" : "Filings unavailable."}</p> :
        <details className="cp-feeds">
          <summary>
            <span>
              <strong aria-live="polite">{items.length} {items.length === 1 ? "record" : "records"}</strong>
              <small>Checked {formatTimestamp(feed.data.fetchedAt)}</small>
              {feed.data.status !== "live" && <small className="cp-warning"><CircleAlert size={14} aria-hidden /> Some sources unavailable or stale</small>}
            </span>
          </summary>
          <dl>{streams.map(id => <div key={id}>
            <dt>{PULSE_STREAM_LABELS[id]}</dt>
            <dd>{feedStatus[feed.data!.streamStatus[id]]}</dd>
          </div>)}</dl>
        </details>}
      <Refresh {...feed} />
    </div>
    {feed.data && !items.length && <div className="cp-no-results">
      <h3>No matching records</h3>
      {(period !== "all" || stream !== "all" || term) ?
        <button type="button" className="pill" onClick={()=>{setSearch(""); setStream("all"); setPeriod("all");}}>
          Show all available records
        </button> : <p>There are no records from the available sources.</p>}
    </div>}
    {[...days].map(([day,rows]) => <section key={day} className="cp-date-group">
      <h3><time dateTime={day}>{formatDate(day)}</time></h3>
      <div className="mb-accordion">{rows.map(item =>
        <Filing key={item.id} item={item} sites={byId} onSelect={onSelect} />
      )}</div>
    </section>)}
  </>;
}

const views = [{id:"filings", label:"Filings"}, {id:"grid", label:"Regional grid"}] as const;

export function LivePulseModal(props: Props) {
  const [view, setView] = useState<"filings"|"grid">("filings");
  return <div className="cp-reader cp-live">
    <Segment label="Data view" options={views} value={view} onChange={setView}/>
    <div hidden={view !== "filings"}><Filings {...props} /></div>
    {view === "grid" && <Regions />}
  </div>;
}
