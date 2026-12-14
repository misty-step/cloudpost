import { useState } from "react";
import type { ImpactSeries } from "@shared/types";
import { placeName } from "@shared/query";
import { number, monthLabel, seriesName, chartComparison, siteUrl } from "../lib/community";
import { PriceSpread } from "./AreaEvidence";
import { Source } from "./Evidence";

type Choose = (values: Record<string, string | null>) => void;
export interface ExplorerProps {
  params: URLSearchParams;
  choose: Choose;
}
const kinds = {observed:"Recorded", estimate:"Estimate", projection:"Projection", tariff:"Published rate"};
function change(a: number | undefined, b: number) {
  if (a == null || !a) return null;
  const pct = 100 * (b / a - 1);
  return (pct > 0 ? "+" : "") + pct.toFixed(1) + "%";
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
  return <div className="impact-bars" role="group" aria-label={main.label + " by period"}>
    {[0, .25, .5, .75, 1].map(n => <div className="guide" key={n} style={{bottom: n*100+"%"}}>
      <span>{number(top*n)}</span></div>)}
    {points.map(({value, period: date}, i) => {
      const other = matches.get(date);
      const description = date + " · " + number(value) + " " + main.unit +
        (other == null ? "" : " vs " + number(other) + " " + main.unit);
      const tick = i === 0 || i === points.length-1 || (i % stride === 0 && i <= points.length-1-stride);
      return <button key={date} aria-pressed={period === date} title={description} aria-label={description}
        onClick={() => choose({period: date})}
        onKeyDown={e => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const node = e.key === "ArrowRight" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
          if (node instanceof HTMLButtonElement) { node.focus(); node.click(); }
        }}>
        <span><i style={{height: value / top * 100 + "%"}}/>
          {other != null && <i className="ref" style={{height: other / top * 100 + "%"}}/>}
        </span>
        {tick && <small>{main.id.startsWith("bills-") ? monthLabel(date) : date}</small>}
      </button>;
    })}
  </div>;
}

function SourceLine({series, period}: {series: ImpactSeries; period: string}) {
  const p = series.points.find(point => point.period === period);
  // Keep interpretive limits in view even when the methodology is folded away.
  let limit = "";
  if (series.id === "loudoun-built") limit = "Completion dates come from final permits. They cannot tell us when servers went online.";
  if (series.id.startsWith("residential-")) limit = "Annual averages in nominal cents. Prices alone cannot show a data center effect.";
  if (series.id.startsWith("industry-")) limit = "Includes hosting and processing jobs. Data center hires cannot be isolated. Suppressed and missing years are omitted.";
  if (series.id.startsWith("tx-water-")) limit = "One city’s water bill, excluding sewer. Other local rates may differ.";
  return <div className="source-line mb-accordion" data-reveal="reading">
    <p>{limit || series.note}</p>
    <Source url={series.url}>{series.source}</Source>
    {p?.url && p.url !== series.url && <> · <Source url={p.url}>{p.period} record</Source></>}
    {series.id === "bills-amazon" && <> · <a href={siteUrl("im3-va-amazon-iad-11")}>Open site</a></>}
    {series.id === "bills-equinix" && <> · <a href={siteUrl("im3-va-equinix-dc14")}>Open site</a></>}
    {limit && <details><summary>How to read this</summary><span className="mb-reading">{series.note}</span></details>}
  </div>;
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
    {items.filter(s=>!showSupply || !supply.includes(s)).map(s => <button key={s.id} onClick={() => choose({metric:s.id, period:null, since:null})}>
      <span>{s.label}<small>{kinds[s.kind]} · {s.points.at(-1)!.period}</small></span>
      <b>{number(s.points.at(-1)!.value)} {s.unit}</b>
    </button>)}
  </div>;
}

export function ImpactChart({rows, all, place, choose, params}: ExplorerProps & {
  rows: ImpactSeries[]; all: ImpactSeries[]; place: string;
}) {
  const [table, setTable] = useState(false);
  const main = rows.find(s => s.id === params.get("metric")) ?? rows[0];
  if (!main) return <div className="impact-empty">We haven’t found a comparable series here. <a href="/?impact=loudoun&topic=tax">Explore Loudoun’s tax records →</a></div>;
  const options = chartComparison(all, main, params.get("against"));
  const ref = params.get("against") === "off" ? undefined : options.find(s => s.id === params.get("against")) ??
    options.find(s => s.place === main.place) ?? options.find(s => s.place === "US");
  const points = main.points;
  const first = points.findIndex(p => p.period === params.get("since"));
  const from = first >= 0 && first < points.length-1 ? first : Math.max(0,points.length - (main.topic === "buildings" ? 40 : 12));
  const data = points.slice(from);
  const current = data.find(p => p.period === params.get("period")) ?? data.at(-1)!;
  const other = ref?.points.find(p => p.period === current.period);
  const otherStart = ref?.points.find(p => p.period === data[0].period);
  const buildings = main.topic === "buildings";
  const total = buildings && !params.has("period");
  const delta = !buildings && main.kind !== "projection" && current !== data[0] && change(data[0].value, current.value);
  const single = data.length === 1;
  const bills = main.id.startsWith("bills-");
  const local = main.place === place;
  return <>
    <div className="metric-controls" data-annual={buildings}>
      {rows.length > 1 && <label>{main.topic === "electricity-price" ? "Provider or region" : "Measure"}<select value={main.id}
        onChange={e => choose({metric:e.target.value, since:null, period:null, against:null})}>
        {rows.map(s => <option key={s.id} value={s.id}>{(s.place === place ? s.label : seriesName(s)).replace(" residential price","")}</option>)}
      </select></label>}
      {!!options.length && <label>Compare with<select value={ref?.id ?? "off"}
        onChange={e => choose({against:e.target.value})}>
        <option value="off">No comparison</option>
        {options.map(s => <option key={s.id} value={s.id}>{s.id === "residential-"+s.place ? placeName(s.place) : s.label.replace(" residential price","")}</option>)}
      </select></label>}
      {!single && !bills && points.length > 2 && <label>From<select value={points[from].period}
        onChange={e => choose({since:e.target.value,period:null})}>
        {points.slice(0,-1).map(p => <option key={p.period}>{p.period}</option>)}
      </select></label>}
    </div>
    {!local && <p className="broader"><strong>{placeName(main.place)} context</strong> · This series covers a wider area than {placeName(place)}.</p>}
    <div className="impact-spread">
      <div className="big-reading" aria-live="polite">
        <div className="eyeline">{kinds[main.kind]} · {total ? data[0].period+"–"+current.period : current.period}{buildings && current.period === "2026" ? " · partial 2026" : ""}</div>
        <strong data-long={number(current.value).length > 6}>{number(total ? data.reduce((sum,p)=>sum+p.value,0) : current.value)}</strong>
        <div className="units">{main.unit}</div>
        <h3>{total ? "Dated completions" : main.label}</h3>
        <p>{main.scope}</p>
        {buildings && (total ? <div className="change">Select a year to inspect it</div> : <button className="change" onClick={()=>choose({period:null})}>Show period total</button>)}
        {delta && <div className="change">{delta} since {data[0].period}</div>}
      </div>
      {single ? <SingleReading main={main} rows={rows} choose={choose}/> :
        <div className="plot-area">
          <div className="plot-label"><span className="eyeline">{main.unit}</span>
            <button onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button></div>
          {table ? <div className="number-table"><table>
            <thead><tr><th>Period</th><th>{main.label}</th>{ref && <th>{ref.scope}</th>}</tr></thead>
            <tbody>{data.map(p => <tr key={p.period}><th><button aria-pressed={current === p} onClick={() => choose({period:p.period})}>{p.period}</button></th>
              <td>{number(p.value)}</td>{ref && <td>{ref.points.find(row => row.period === p.period)?.value ?? "—"}</td>}</tr>)}</tbody>
          </table></div> :
          <Bars main={{...main, points:data}} comparison={ref} period={total ? "" : current.period} choose={choose}/>}
          <div className="plot-key">
            <span><i/>{buildings ? "Annual completions" : main.scope} <b>{total ? "" : number(current.value)}</b></span>
            {ref && <span><i/>{ref.scope} <b>{other ? number(other.value) : "No value"}</b>
              {other && otherStart && current !== data[0] && <> ({change(otherStart.value,other.value)})</>}</span>}
          </div>
        </div>}
    </div>
    {!single && <div className="chart-notes" data-same={ref?.note === main.note}>
      <SourceLine key={main.id} series={main} period={current.period}/>
      {ref && (ref.note === main.note ? <div className="same-source"><Source url={ref.url}>{ref.source}</Source></div> : <SourceLine series={ref} period={current.period}/> )}
    </div>}
    {main.topic === "electricity-price" && <PriceSpread series={all} period={current.period}/>}
  </>;
}
