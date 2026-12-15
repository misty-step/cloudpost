import { assessObservation, type Observation } from "@shared/freshness";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import type { EpistemicStatus, FacilityIndexItem, LiveIsoGridSnapshot, MetricValue } from "@shared/types";
import { isSafeHttpUrl } from "@shared/validate";
import { computeCleanSharePct, EPISTEMIC_LABELS, formatDate, formatTimestamp, LIFECYCLE_LABELS } from "../lib/format";
import "../styles/details.css";

export function Source({ url, children }: { url: string; children: ReactNode }) {
  if (!isSafeHttpUrl(url)) return <span>{children}</span>;
  return <a href={url} target="_blank" rel="noopener noreferrer">
    {children}{"\u00a0"}<ArrowUpRight aria-hidden size={13} />
  </a>;
}

export function References({links}:{links?:string[]}) {
  if(!links?.length) return null;
  return <details className="source-links">
    <summary>Related sources · {links.length}</summary>
    {links.filter(isSafeHttpUrl).map((url,i)=><div key={i}>
      <Source url={url}>{i+1}. {new URL(url).hostname.replace(/^www\./,"")}{new URL(url).hash.replace(/^#page=/," · p. ")}</Source>
    </div>)}
  </details>;
}

export function useReading<T>(load: (refresh: boolean, signal: AbortSignal) => Promise<T | null>) {
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setLoading(true);
    load(attempt > 0, signal).catch(() => null).then(result => {
      if (!signal.aborted) {
        if (result !== null) setData(result);
        setFailed(result === null);
        setLoading(false);
      }
    });
    return () => request.abort();
  }, [attempt, load]);

  return { data, loading, previous: failed && data !== null, refresh: () => retry(n => n + 1) };
}

export function Refresh({ loading, previous, refresh }: {
  loading: boolean; previous: boolean; refresh: () => void;
}) {
  return <>
    {previous && <small role="status" className="cp-warning">Refresh failed. Showing earlier results.</small>}
    <button type="button" className="cp-refresh" title={loading ? "Checking…" : "Refresh"} disabled={loading} onClick={refresh}>
      <RefreshCw size={14} aria-hidden /> {loading ? "Checking…" : "Refresh"}
    </button>
  </>;
}

export function siteStage(f: FacilityIndexItem) {
  return f.catalogTier === "registry" ? "Registry listing" : LIFECYCLE_LABELS[f.lifecycleStatus];
}

export function operator(f: FacilityIndexItem) {
  return f.operator === "Registry Colocation / Enterprise Operator" || f.operator === "Undisclosed Registry Operator"
    ? "Undisclosed" : f.operator;
}

export function asOf(date: string) {
  // Preserve month precision in the source, without implying a particular day.
  return /^\d{4}-\d{2}$/.test(date)
    ? new Date(date).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    : formatDate(date);
}

export function annualPeriod(date: string) {
  return date.endsWith("-12-31") ? date.slice(0, 4) : "year to " + asOf(date.slice(0, 7));
}

export function amount(value: number | null, unit: string, status?: EpistemicStatus, projection = false) {
  if (value === null || status === "undisclosed") {
    return <span className="cp-missing">{status ? "Undisclosed" : "Unavailable"}</span>;
  }
  return <span className="cp-quantity">
    {value.toLocaleString("en-US", {maximumFractionDigits: 4})}{unit && <span className="cp-unit"> {unit}</span>}
    {status && <small>{EPISTEMIC_LABELS[status]}{projection && " projection"}</small>}
  </span>;
}

export function metricAmount(m: MetricValue) {
  const units: Record<string, string> = { MGD: "M gal/day", MGY: "M gal/year", ratio: "", PUE: "" };
  return amount(m.value, units[m.unit] ?? m.unit, m.epistemic, m.projection);
}

export function freshness(reading: Observation) {
  return { live: "Latest", stale: "Stale", degraded: "Unavailable" }[assessObservation(reading).status];
}

export function ReadingTime({ reading }: { reading: Observation }) {
  const status = freshness(reading);
  return <small className={status === "Latest" ? "" : "cp-warning"}>
    {status}{reading.observedAt && Number.isFinite(Date.parse(reading.observedAt)) && <> · {formatTimestamp(reading.observedAt)}</>}
  </small>;
}

// The EIA feed maps two subregions to broader atlas regions. Show the actual
// respondent so readers never mistake its demand for a regional total.
export function gridLabel({isoRegion, eiaRespondent}: LiveIsoGridSnapshot) {
  return isoRegion === "SERC" || isoRegion === "WECC" ? eiaRespondent : isoRegion;
}

export function GridFacts({ grid }: { grid: LiveIsoGridSnapshot }) {
  const available = freshness(grid) !== "Unavailable";
  const mix = available ? grid.fuelMix : [];
  const share = computeCleanSharePct(mix);
  return <div className="cp-grid-facts">
    <Source url={grid.sourceUrl}>EIA · {grid.eiaRespondent}</Source>
    <ReadingTime reading={grid} />
    {available && <dl>
      <dt>Demand</dt><dd>{amount(grid.demandMw, "MW")}</dd>
      <dt>Generation</dt><dd>{amount(grid.netGenerationMw, "MW")}</dd>
      <dt>Net exchange</dt><dd>{amount(grid.interchangeMw, "MW")}</dd>
      {share !== null && <><dt>Nuclear, wind, solar and hydro</dt><dd>{share}%</dd></>}
    </dl>}
    {mix.length > 0 && <h4>Generation mix</h4>}
    {mix.map(fuel => <div className="cp-fuel" key={fuel.fuel}>
      <span>{fuel.label}</span>
      <meter min={0} max={100} value={fuel.sharePct} aria-label={fuel.label} />
      <span>{fuel.sharePct}%</span>
    </div>)}
  </div>;
}
