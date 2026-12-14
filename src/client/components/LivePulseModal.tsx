import { useState } from "react";
import type { ActivityWindow, FacilityIndexItem, PulseStream } from "@shared/types";
import { fetchLiveGrid, fetchLivePulse } from "../lib/api";
import { ISO_ORDER } from "../lib/constants";
import { isWithinActivityWindow } from "../lib/filters";
import { EPISTEMIC_LABELS, formatDate, formatTimestamp, PULSE_STREAM_LABELS } from "../lib/format";
import { amount, freshness, GridFacts, Refresh, Source, useReading } from "./Evidence";

interface Props {
  facilities: FacilityIndexItem[];
  onSelect: (id: string) => void;
}

function loadFilings(refresh: boolean, signal: AbortSignal) {
  return fetchLivePulse({ window: "all", refresh }, signal);
}

const streams = Object.keys(PULSE_STREAM_LABELS) as PulseStream[];
const feedStatus = { live: "Updated", stale: "Stale", degraded: "Unavailable" };

function Regions() {
  const grid = useReading(fetchLiveGrid);
  return <>
    <div className="cp-row">
      <small>{grid.data ? "Demand by region" : grid.loading ? "Loading grid data…" : "Grid data unavailable"}</small>
      <Refresh {...grid} />
    </div>
    {grid.data && ISO_ORDER.map(iso => {
      const region = grid.data?.regions[iso];
      return region ? <details key={iso} className="cp-region">
        <summary>
          {iso}
          <small>{freshness(region)}</small>
          {amount(region.demandMw, "MW")}
        </summary>
        <GridFacts grid={region} />
      </details> : <p key={iso}>{iso} · Unavailable</p>;
    })}
  </>;
}

function Filings({ facilities, onSelect }: Props) {
  const [stream, setStream] = useState<PulseStream | "all">("all");
  const [period, setPeriod] = useState<ActivityWindow>("30d");
  const feed = useReading(loadFilings);
  const items = feed.data?.items.filter(item =>
    (stream === "all" || item.stream === stream) && isWithinActivityWindow(item.publishedAt, period)
  );
  const byId = new Map(facilities.map(f => [f.id, f.name]));
  return <>
    <div className="cp-row">
      <select aria-label="Filing source" value={stream} onChange={e => setStream(e.target.value as typeof stream)}>
        <option value="all">All sources</option>
        {streams.map(id => <option key={id} value={id}>{PULSE_STREAM_LABELS[id]}</option>)}
      </select>
      <select aria-label="Filing period" value={period} onChange={e => setPeriod(e.target.value as ActivityWindow)}>
        <option value="24h">24 hours</option>
        <option value="7d">7 days</option>
        <option value="30d">30 days</option>
        <option value="90d">90 days</option>
        <option value="all">All dates</option>
      </select>
      <Refresh {...feed} />
    </div>
    {!feed.data && <p role="status">{feed.loading ? "Looking up filings…" : "Filings unavailable."}</p>}
    {feed.data && <details className="cp-feeds">
      <summary>
        <small>
          {items?.length} records · {feed.data.status === "live" ? "Checked" : "Some sources unavailable or stale"} · {formatTimestamp(feed.data.fetchedAt)}
        </small>
      </summary>
      <dl>{streams.map(id => <div key={id}>
        <dt>{PULSE_STREAM_LABELS[id]}</dt>
        <dd>{feedStatus[feed.data!.streamStatus[id]]}</dd>
      </div>)}</dl>
    </details>}
    {items?.length === 0 && <p>No matching records from the available sources.</p>}
    {items?.map(item => <article key={item.id} className="cp-filing">
      <small>{PULSE_STREAM_LABELS[item.stream]} · {formatDate(item.publishedAt)} · {EPISTEMIC_LABELS[item.epistemic]}</small>
      <h3><Source url={item.url}>{item.title}</Source></h3>
      {item.matchedFacilityIds?.map(id => byId.has(id) &&
        <button type="button" key={id} onClick={() => onSelect(id)}>Possible match · {byId.get(id)}</button>
      )}
      <details>
        <summary>{item.publisher}</summary>
        <p>{item.summary}</p>
        {item.pdfUrl && <Source url={item.pdfUrl}>Original PDF</Source>}
      </details>
    </article>)}
  </>;
}

export function LivePulseModal(props: Props) {
  const [grid, setGrid] = useState(false);
  return <div className="cp-reader cp-live">
    <div className="cp-switch" role="group" aria-label="Data view">
      <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>Filings</button>
      <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>Regional grid</button>
    </div>
    {grid ? <Regions /> : <Filings {...props} />}
  </div>;
}
