import { useState } from "react";
import { ChevronDown, FileText, MapPin } from "lucide-react";
import type { ImpactResponse, LocalFinding } from "@shared/types";
import { localArea, placeName } from "@shared/query";
import { number, siteUrl } from "../lib/community";
import { Source } from "./Evidence";
import "../styles/localRecords.css";

const kinds: Record<LocalFinding["kind"], string> = {
  plan:"Plan", reported:"Reported", observed:"Recorded", projection:"Forecast", estimate:"Estimate",
  reference:"Guidance", registry:"Directory entry", tariff:"Bill example"
};
const titles: Record<string, string> = {
  jobs:"What do projects report?", tax:"What do local records show?", noise:"Where has noise come up?",
  "water-price":"What do local systems charge?", buildings:"What changed locally?"
};
function titleFor(row: LocalFinding) {
  if (row.kind !== "tariff") return row.title;
  return row.title.replace(/^(.+), CITY OF · /, "City of $1 · ").replace("6 HCF","600 cubic feet")
    .replace(/\b[A-Z]{5,}\b/g, s=>s[0]+s.slice(1).toLowerCase());
}
function matches(r: LocalFinding, place: string, topic: string) {
  return r.topic === topic && (place === "US" || place === r.place || place === localArea(r.place)?.state);
}
export function hasLocalRecords(data: ImpactResponse, place: string, topic: string) {
  return !!data.local?.records.some(r=>matches(r,place,topic));
}

function formatLocalAmount(value: number, unit: string | undefined, kind: LocalFinding["kind"]) {
  if (kind === "tariff") {
    return { main: value.toLocaleString("en-US", { style: "currency", currency: "USD" }), unit: unit ?? "" };
  }
  if (unit === "million USD") {
    if (value >= 1000) {
      return { main: "$" + number(Math.round(value / 10) / 100) + "B", unit: "USD" };
    }
    return { main: "$" + number(value) + "M", unit: "USD" };
  }
  if (unit === "USD / year") {
    return { main: "$" + number(value), unit: "per year" };
  }
  return { main: number(value), unit: unit ?? "" };
}

export function LocalRecords({data, place, topic, primary = false}: {
  data: ImpactResponse; place: string; topic: string; primary?: boolean;
}) {
  const [limit, setLimit] = useState(4);
  const [kind, setKind] = useState("");
  const [term, setTerm] = useState("");
  const local = data.local;
  if (!local) return null;
  const rows = local.records.filter(r=>matches(r,place,topic));
  if (!rows.length) return null;
  const broad = !localArea(place);
  const label = (k: LocalFinding["kind"]) => k==="registry" && topic==="tax" ? "Tax filing" : kinds[k];
  const options = [...new Set(rows.map(r=>r.kind))];
  const selected = rows.filter(r=>(!kind || kind === r.kind) &&
    [r.title, r.source, r.date, r.text, placeName(r.place)].join(" ").toLowerCase().includes(term.toLowerCase().trim()))
    .sort((a,b)=>Number(a.kind==="registry")-Number(b.kind==="registry"));
  const visible = selected.slice(0,limit);
  const jurisdictions = new Set(rows.map(r=>r.place)).size;
  const body = <>
    {primary && broad && <div className="record-context"><MapPin size={16} aria-hidden/>
      {number(rows.length)} {rows.length===1?"record":"records"} · {number(jurisdictions)} {jurisdictions===1?"place":"places"}
    </div>}
    {rows.length > 4 && <div className="metric-controls">
      <label>Search records<input type="search" value={term} onChange={e=>{setLimit(4); setTerm(e.target.value);}}
        placeholder={broad?"Place or site":"Site or source"}/></label>
      {options.length>1 && <label>Evidence<select value={kind} onChange={e=>{setLimit(4); setKind(e.target.value);}}>
        <option value="">All types</option>{options.map(k=><option key={k} value={k}>{label(k)}</option>)}
      </select></label>}
    </div>}
    {topic==="water-price" && <p className="caution">Selected systems only. Volumes, billing dates and fees can differ.</p>}
    {topic==="tax" && <p className="caution">Forecasts and tax filings cannot establish actual receipts.</p>}
    {topic==="jobs" && <p className="caution">Plans describe expected jobs. Construction and ongoing roles can overlap across reports.</p>}
    {topic==="noise" && <p className="caution">A concern or rule alone cannot establish sound levels.</p>}
    {topic==="buildings" && visible.some(r=>r.kind==="registry") &&
      <p className="caution">Directory dates mark the creation of a listing. A site could have opened earlier or later.</p>}
    {visible.map(r=>{
      const heading = titleFor(r);
      const showDate = !heading.includes(r.date);
      const formatted = r.value != null ? formatLocalAmount(r.value, r.unit, r.kind) : null;
      return <details className="local-entry" key={[r.url,r.place,r.title,r.date,r.topic,r.source].join("|")} data-kind={r.kind}>
        <summary>
          <span className="local-name">
            <span className="local-title">{heading}</span>
            <small className="local-meta">
              <span className="local-kind">{label(r.kind)}</span>
              {showDate && <> · <time dateTime={r.date}>{r.kind==="reference"?"Checked ":""}{r.date}</time></>}
              {" · "}{broad ? placeName(r.place) : r.source}
            </small>
          </span>
          {formatted && <span className="local-amount">{formatted.main}{formatted.unit && <small>{formatted.unit}</small>}</span>}
          <ChevronDown aria-hidden size={17}/>
        </summary>
        <div>
          <p>{r.text}</p>
          <div className="reading-links"><Source url={r.url}>{r.source}</Source>
          {r.source.startsWith("M. J. Bommarito") && <Source url="https://creativecommons.org/licenses/by/4.0/">Adapted from the survey</Source>}
          {r.site && <a href={siteUrl(r.site)}>Open listing</a>}
          {broad && <a href={"/?impact="+r.place+"&topic="+topic}>{placeName(r.place)}</a>}</div>
          <small>Last checked {r.checked}</small>
        </div>
      </details>;
    })}
    {!selected.length && <p>No matches. <button className="reset-records" onClick={()=>{setTerm("");setKind("");}}>Clear filters</button></p>}
    {selected.length > limit && <button className="pill" onClick={()=>setLimit(limit+12)}>Show more ({number(selected.length-limit)})</button>}
  </>;
  if (primary) return <section className="local-publications mb-accordion"><h2>{titles[topic]}</h2>{body}</section>;
  return <details className="local-publications local-more mb-accordion">
    <summary><FileText aria-hidden size={18}/>{broad?"Explore local records":"Local records"}<span>{number(rows.length)}</span><ChevronDown aria-hidden size={18}/></summary>
    {body}
  </details>;
}
