import { useState, type KeyboardEvent } from "react";
import { ArrowDownRight, ArrowUpRight, ArrowRight, ChevronLeft, ChevronRight, Info } from "lucide-react";
import type { ImpactSeries } from "@shared/types";
import { placeName } from "@shared/query";
import { number, monthLabel, seriesName, chartComparison, siteUrl } from "../lib/community";
import { PriceSpread } from "./AreaEvidence";
import { Source } from "./Evidence";
import { Segment } from "./Segment";
import "../styles/charts.css";

type Choose = (values: Record<string, string | null>) => void;
type Point = ImpactSeries["points"][number];
export interface ExplorerProps {
  params: URLSearchParams;
  choose: Choose;
}
const kinds = {observed:"Recorded", estimate:"Estimate", projection:"Projection", tariff:"Published rate"};
const views = [{id:"chart",label:"Chart"}, {id:"table",label:"Table"}] as const;
function change(a: number | undefined, b: number) {
  if (!a) return null;
  const pct = 100 * (b / a - 1);
  return (pct > 0 ? "+" : "") + pct.toFixed(1) + "%";
}

function move(e: KeyboardEvent<HTMLButtonElement>) {
  const next = ["ArrowRight","ArrowDown"].includes(e.key);
  if (!next && !["ArrowLeft","ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  const node = next ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
  if (node instanceof HTMLButtonElement) { node.focus(); node.click(); }
}

// These are discrete benchmarks. Leave unreported years out, and keep the
// published projection and historical estimate separately selectable and cited.
function benchmarks(main: ImpactSeries, rows: ImpactSeries[]) {
  if (main.id === "us-water") return [main];
  const series = rows.filter(s => (s.id === "us-data-center-electricity" || s.id === "us-data-center-forecast")
    && s.place === "US" && s.scope === main.scope && s.unit === main.unit);
  return series.includes(main) && series.length === 2 ? series : [];
}

function Benchmarks({ series, current, choose, table }: {
  series: ImpactSeries[]; current: Point; choose: Choose; table: boolean;
}) {
  const points = series.flatMap(s=>s.points.map(p=>({s,p}))).sort((a,b)=>a.p.period.localeCompare(b.p.period));
  const top = Math.max(...points.map(({p})=>p.value));
  const select = (s: ImpactSeries, p: Point) => choose({metric:s.id,period:p.period,since:null,against:null});
  if (table) return <div className="number-table"><table>
    <thead><tr><th>Year</th><th>Evidence</th><th>{series[0].unit}</th></tr></thead>
    <tbody>{points.map(({s,p})=><tr key={s.id+p.period}>
      <th><button aria-pressed={p===current} onClick={()=>select(s,p)}>{p.period}</button></th>
      <td>{kinds[s.kind]}</td><td>{number(p.value)}</td>
    </tr>)}</tbody>
  </table></div>;
  return <div className="impact-bars benchmark-rows" role="group" aria-label="Study benchmarks by year">
    {points.map(({s,p}) => {
      const description = p.period + " · " + kinds[s.kind] + " · " + number(p.value) + " " + s.unit;
      return <button key={s.id+p.period} data-kind={s.kind} aria-pressed={current===p} aria-label={description}
        title={description} onKeyDown={move} onClick={()=>select(s,p)}>
        <span className="benchmark-date">{p.period}<em>{kinds[s.kind]}</em></span>
        <span className="benchmark-track"><i style={{width:p.value/top*100+"%"}}/></span>
        <b>{number(p.value)}</b>
      </button>;
    })}
  </div>;
}

function Bars({ main, comparison, period, choose }: {
  main: ImpactSeries; comparison?: ImpactSeries; period: string; choose: Choose;
}) {
  const points = main.points;
  const matches = new Map(comparison?.points.map(p => [p.period, p.value]));
  const max = Math.max(1, ...points.flatMap(p => [p.value, matches.get(p.period) ?? 0]));
  const step = 10 ** Math.floor(Math.log10(max / 4));
  const top = 4 * Math.ceil(max / (4*step)) * step;
  const stride = Math.ceil(points.length / 9);
  const abbreviated = main.id.startsWith("bills-");
  const activeIndex = points.findIndex(p => p.period === period);
  return <div className="impact-bars timeline-bars" role="group" aria-label={main.label + " by period"}>
    {[0, .25, .5, .75, 1].map(n => <div className="guide" key={n} style={{bottom: n*100+"%"}}>
      <span>{number(top*n)}</span></div>)}
    {points.map(({value, period: date}, i) => {
      const other = matches.get(date);
      const description = date + " · " + number(value) + " " + main.unit +
        (other == null ? "" : " vs " + number(other) + " " + main.unit);
      const edge = i === 0 || i === points.length-1;
      const isActive = period === date;
      const nearActive = activeIndex >= 0 && !isActive && Math.abs(i - activeIndex) === 1;
      const tick = isActive || (!nearActive && (edge || (i % stride === 0 && i <= points.length-1-stride)));
      const small = isActive || (!nearActive && (points.length <= 5 || edge || (i % (2 * stride) === 0 && i <= points.length-1-2*stride)));
      return <button key={date} aria-pressed={isActive} title={description} aria-label={description}
        tabIndex={isActive || (!period && i===0) ? 0 : -1}
        onClick={() => choose({period: date})} onKeyDown={move}>
        <span><i data-zero={value===0} style={{height: value / top * 100 + "%"}}/>
          {other != null && <i className="ref" style={{height: other / top * 100 + "%"}}/>}
        </span>
        {tick && <small data-compact={small} data-active={isActive}>{abbreviated ? monthLabel(date) : date.replace(/^FY /,"")}</small>}
      </button>;
    })}
  </div>;
}

function SourceLine({series, period}: {series: ImpactSeries; period: string}) {
  const p = series.points.find(point => point.period === period);
  // Keep interpretive limits in view even when the methodology is folded away.
  let limit = "";
  if (series.id === "loudoun-built") limit = "Final permits date the buildings. Servers may have started later.";
  if (series.id.startsWith("residential-")) limit = "Annual averages in nominal cents. Prices alone cannot show a data center effect.";
  if (series.id.startsWith("industry-")) limit = "This industry includes hosting and processing. Data center hires cannot be isolated. Missing and suppressed years are omitted.";
  if (series.id.startsWith("tx-water-")) limit = "One city’s water bill, excluding sewer. Other local rates may differ.";
  return <div className="source-line mb-accordion" data-reveal="reading">
    <p>{limit || series.note}</p>
    <div className="reading-links">
      <Source url={series.url}>{series.source}</Source>
      {p?.url && p.url !== series.url && <Source url={p.url}>{p.period} record</Source>}
      {series.id === "bills-amazon" && <a href={siteUrl("im3-va-amazon-iad-11")}>Open site</a>}
      {series.id === "bills-equinix" && <a href={siteUrl("im3-va-equinix-dc14")}>Open site</a>}
    </div>
    {limit && <details><summary>How to read this</summary><span className="mb-reading">{series.note}</span></details>}
  </div>;
}

function formatHeadline(raw: number, unit: string): { value: string; unit: string } {
  if (unit === "million USD") {
    if (raw >= 1000) return { value: "$" + number(Math.round(raw / 10) / 100) + "B", unit: "USD" };
    return { value: "$" + number(raw) + "M", unit: "USD" };
  }
  return { value: number(raw), unit };
}

function SingleReading({main, rows, choose}: {main: ImpactSeries; rows: ImpactSeries[]; choose: Choose}) {
  const items = rows.filter(s => s.place === main.place && s.id !== main.id);
  // Loudoun Water reports two mutually exclusive sources of daily supply.
  // Avoid combining measurements unless they still cover the same population.
  const supply = rows.filter(s => (s.id === "loudoun-water" || s.id === "loudoun-reclaimed") &&
    s.scope === main.scope && s.unit === main.unit && s.kind === "observed" &&
    s.points.length === 1 && s.points[0].period === main.points[0].period);
  const showSupply = supply.length === 2 && supply.includes(main) && supply.every(s => s.points[0].value > 0);
  return <div className="impact-single">
    {showSupply && <div className="supply" role="group" aria-label="Daily water supply to data centers">
      {supply.map(s=><button key={s.id} aria-pressed={main === s}
        onClick={()=>choose({metric:s.id, period:null, since:null})}>
        <span>{s.id==="loudoun-water"?"Drinking water":"Reclaimed water"}</span>
        <b>{number(s.points[0].value)} {s.unit}</b>
        <i aria-hidden style={{width:s.points[0].value / Math.max(...supply.map(r=>r.points[0].value))*100+"%"}}/>
      </button>)}
    </div>}
    <SourceLine series={main} period={main.points[0].period}/>
    {items.filter(s=>!showSupply || !supply.includes(s)).map(s => {
      const latest = s.points.at(-1)!;
      const formatted = formatHeadline(latest.value, s.unit);
      return <button key={s.id} onClick={() => choose({metric:s.id, period:null, since:null})}>
        <span>{s.label}<small>{kinds[s.kind]} · {latest.period}</small></span>
        <b>{formatted.value}{formatted.unit === "USD" ? "" : " " + formatted.unit}</b>
      </button>;
    })}
  </div>;
}

export function ImpactChart({rows, all, place, choose, params}: ExplorerProps & {
  rows: ImpactSeries[]; all: ImpactSeries[]; place: string;
}) {
  const [view, setView] = useState<"chart"|"table">("chart");
  const main = rows.find(s => s.id === params.get("metric")) ?? rows[0];
  if (!main) return <div className="impact-empty">We haven’t found a comparable series here. <a href="/?impact=loudoun&topic=tax">Explore Loudoun’s tax records →</a></div>;
  const options = chartComparison(all, main, params.get("against"));
  const ref = params.get("against") === "off" ? undefined : options.find(s => s.id === params.get("against")) ??
    options.find(s => s.place === main.place) ?? options.find(s => s.place === "US");
  const points = main.points;
  const first = points.findIndex(p => p.period === params.get("since"));
  const from = first >= 0 && first < points.length-1 ? first : Math.max(0,points.length - (main.topic === "buildings" ? 40 : 12));
  const data = points.slice(from);
  const selection = data.find(p => p.period === params.get("period"));
  const current = selection ?? data.at(-1)!;
  const index = data.indexOf(current);
  const other = ref?.points.find(p => p.period === current.period);
  const otherStart = ref?.points.find(p => p.period === data[0].period);
  const buildings = main.topic === "buildings";
  const total = buildings && !selection;
  const rawValue = total ? data.reduce((sum,p)=>sum+p.value,0) : current.value;
  const formatted = formatHeadline(rawValue, main.unit);
  const value = formatted.value;
  const displayUnit = formatted.unit;
  const delta = !buildings && main.kind !== "projection" && current !== data[0] && change(data[0].value, current.value);
  const Trend = current.value < data[0].value ? ArrowDownRight : current.value > data[0].value ? ArrowUpRight : ArrowRight;
  const studies = benchmarks(main,rows);
  const single = data.length === 1 && !studies.length;
  const bills = main.id.startsWith("bills-");
  const local = main.place === place;
  const control = rows.length > 1 && rows.length !== studies.length;
  const hasRange = !single && !bills && points.length > 2;
  const table = view === "table";
  return <>
    {(control || options.length > 0 || hasRange) && <div className="metric-controls" data-annual={buildings}>
      {control && <label>{main.topic === "electricity-price" ? "Provider or region" : "Measure"}<select value={main.id}
        onChange={e => choose({metric:e.target.value, since:null, period:null, against:null})}>
        {rows.map(s => <option key={s.id} value={s.id}>{main.topic === "electricity-price" && s.id === "residential-"+s.place ? placeName(s.place) : (s.place === place ? s.label : seriesName(s)).replace(" residential price","").replace(" used by data centers","")}</option>)}
      </select></label>}
      {!!options.length && <label>Compare with<select value={ref?.id ?? "off"}
        onChange={e => choose({against:e.target.value})}>
        <option value="off">No comparison</option>
        {options.map(s => <option key={s.id} value={s.id}>{s.id === "residential-"+s.place ? placeName(s.place) : s.label.replace(" residential price","")}</option>)}
      </select></label>}
      {hasRange && <label>From<select value={points[from].period}
        onChange={e => choose({since:e.target.value,period:null})}>
        {points.slice(0,-1).map(p => <option key={p.period}>{p.period}</option>)}
      </select></label>}
    </div>}
    {!local && <p className="broader"><Info size={16} aria-hidden/><span><strong>{placeName(main.place)} context</strong> · This series covers a wider area than {placeName(place)}.</span></p>}
    <div className="impact-spread" data-forecast={main.kind==="projection"}>
      <div className="big-reading" aria-live="polite" aria-atomic="true">
        <div className="reading-figure" data-compact={main.unit==="TWh" && value.length<=4}>
          <strong data-long={value.length > 6}>{value}</strong>
          <span className="reading-meta">
            <span className="units">{displayUnit}</span>
            <span className="reading-year" aria-label={`Selected period ${total ? data[0].period + " to " + current.period : current.period}`}>
              {total ? data[0].period+"–"+current.period : current.period}
            </span>
          </span>
        </div>
        <h3>{total ? "Dated completions" : main.label}</h3>
        <div className="reading-period">{kinds[main.kind]} · {total ? data[0].period+"–"+current.period : current.period}{buildings && current.period === "2026" ? " · partial 2026" : ""}</div>
        <p>{main.scope}</p>
        {buildings && (total ? <div className="change">Select a year to inspect it</div> : <button className="change" onClick={()=>choose({period:null})}>Show period total</button>)}
        {delta && <div className="change"><Trend aria-hidden size={17}/><b>{delta}</b> since {data[0].period}</div>}
      </div>
      {single ? <SingleReading main={main} rows={rows} choose={choose}/> :
        <div className="plot-area">
          <div className="plot-label">
            <span className="plot-unit">{main.unit === "TWh" ? "Terawatt-hours" : main.unit}</span>
            <Segment className="chart-switch" label="Display" value={view} onChange={setView} options={views}/>
          </div>
          {studies.length ? <Benchmarks series={studies} current={current} choose={choose} table={table}/> :
            table ? <div className="number-table"><table>
              <thead><tr><th>Period</th><th>{main.label}</th>{ref && <th>{ref.scope}</th>}</tr></thead>
              <tbody>{data.map(p => <tr key={p.period}><th><button aria-pressed={!total && current === p} onClick={() => choose({period:p.period})}>{p.period}</button></th>
                <td>{number(p.value)}</td>{ref && <td>{ref.points.find(row => row.period === p.period)?.value ?? "—"}</td>}</tr>)}</tbody>
            </table></div> :
            <Bars main={{...main, points:data}} comparison={ref} period={total ? "" : current.period} choose={choose}/>}
          {!studies.length && <div className="plot-foot">
            <div className="plot-key">
              <span><i/>{buildings ? "Annual completions" : main.scope} <b>{total ? "" : number(current.value)}</b></span>
              {ref && <span><i/>{ref.scope} <b>{other ? number(other.value) : "No value"}</b>
                {other && otherStart && current !== data[0] && <> ({change(otherStart.value,other.value)})</>}</span>}
            </div>
            {!table && data.length > 4 && <div className="period-controls">
              <button aria-label="Previous period" disabled={!total && !index} onClick={()=>choose({period:data[total ? data.length-1 : index-1].period})}><ChevronLeft size={17} aria-hidden/></button>
              <button aria-label="Next period" disabled={!total && index===data.length-1} onClick={()=>choose({period:data[total ? 0 : index+1].period})}><ChevronRight size={17} aria-hidden/></button>
            </div>}
          </div>}
        </div>}
    </div>
    {!single && <div className="chart-notes" data-same={ref?.note === main.note}>
      <SourceLine key={main.id} series={main} period={current.period}/>
      {ref && (ref.note === main.note ? (ref.url !== main.url || ref.source !== main.source) && <div className="same-source"><Source url={ref.url}>{ref.source}</Source></div> : <SourceLine series={ref} period={current.period}/> )}
    </div>}
    {main.topic === "electricity-price" && <PriceSpread series={all} period={current.period}/>}
  </>;
}
