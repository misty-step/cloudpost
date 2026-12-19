import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, Download, Search, X } from "lucide-react";
import { placeName } from "@shared/query";
import { kinds, media, reconcileRecord, sourceArchiveNote, sourceIssuer, subjects } from "@shared/records";
import type { EvidenceBook, EvidenceEntry } from "@shared/types";
import { number } from "../lib/community";
import { References, Source } from "./Evidence";
import "../styles/records.css";

const stageLabels: Record<string, string> = {
  historical: "Past plan",
  projected: "Projected",
  contracted: "Contracted",
  progress: "Interim report",
  final: "Final determination",
};

function formatSlugFallback(value: string): string {
  if (/^track-[a-f0-9]{10,}$/i.test(value)) return "Selected project";
  return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function scopedFilterLabel(
  key: string,
  value: string,
  sample: EvidenceEntry | undefined,
  loading: boolean,
): string {
  switch (key) {
    case "deal":
      if (sample) return `Project: ${sample.project}`;
      return loading ? "Project filter" : `Project: ${formatSlugFallback(value)}`;
    case "site":
      if (sample) return `Site: ${sample.project}`;
      return loading ? "Site filter" : `Site: ${formatSlugFallback(value)}`;
    case "pilot":
      return sample ? `Award #${value}: ${sample.project}` : `Historical award #${value}`;
    case "id":
      if (sample) return `Record: ${sample.title}`;
      return loading ? "Single record filter" : "Selected record";
    case "stage":
      return `Stage: ${stageLabels[value] ?? value}`;
    case "outcome":
      return `Outcome: ${value === "met" ? "Target met" : value === "missed" ? "Target missed" : value}`;
    case "collection":
      return `Collection: ${value === "leads" ? "Research leads" : value}`;
    case "scope":
      return value === "program" ? "Scope: Program-wide" : `Scope: ${value}`;
    case "dataset":
      return `Dataset: ${value}`;
    default:
      return `${key}: ${value}`;
  }
}

function RecordItem({r: raw,solo}:{r:EvidenceEntry;solo:boolean}){
  const r = reconcileRecord(raw);
  const place="/?impact="+encodeURIComponent(r.place);
  const issuer = sourceIssuer(r.source);
  const archive = sourceArchiveNote(r.source);
  const projectHasIssuer = Boolean(issuer && r.project.toLowerCase().includes(issuer.toLowerCase()));
  const subtitle = [
    r.project !== r.title ? r.project : "",
    issuer && !projectHasIssuer ? issuer : "",
    placeName(r.place),
  ].filter(Boolean).join(" · ");
  return <details className="record-item" open={solo||undefined}>
    <summary>
      <span>{media[r.medium]}<small>{r.date}</small></span>
      <span>{r.title}<small>{subtitle}</small></span>
      <span>{kinds[r.kind]}<small>{subjects[r.topic]}</small></span>
      <ChevronDown size={18} aria-hidden/>
    </summary>
    <div>
      {r.value!=null && <strong>{r.value.toLocaleString("en-US",{maximumFractionDigits:6})} {r.unit}</strong>}
      <p>{r.text}</p><p>{r.limit}</p>
      <Source url={r.url}>{archive ? `${issuer} (archived in ${archive})` : r.source} · {r.locator}</Source>
      <References links={r.references}/>
      {r.checked && <small>Source checked {r.checked}</small>}
      <nav>
        <a href={place}>{placeName(r.place)}</a>
        {r.stage && r.deal && <a href={place+"&view=delivery&deal="+encodeURIComponent(r.deal)}>Follow this project</a>}
        <a href={place+"&view=records&id="+encodeURIComponent(r.id)}>Link to record</a>
      </nav>
    </div>
  </details>;
}

const size=15;
const filters={subject:subjects,medium:media,kind:kinds};
const labels={subject:"All topics",medium:"All sources",kind:"All evidence"};
const scopedKeys=["deal","pilot","site","id","stage","outcome","collection","scope","dataset"] as const;
export function Records({params,place,change}:{
  params:URLSearchParams;place:string;change:(values:Record<string,string|null>)=>void;
}){
  const [result,set]=useState<EvidenceBook & {total:number}|null>(null);
  const [error,fail]=useState(false);
  const [attempt,retry]=useState(0);
  const head=useRef<HTMLDivElement>(null);
  const filter=(f:Record<string,string|null>)=>change({offset:null,...f});
  const query=new URLSearchParams({place});
  for(const key of ["q","subject","medium","kind","deal","id","pilot","stage","site","outcome","dataset","collection","scope"]){
    const val=params.get(key);
    if(val) query.set(key==="subject"?"topic":key,val.slice(0,250));
  }
  const activeScoped = scopedKeys
    .map((key) => ({ key, value: params.get(key) }))
    .filter((entry): entry is { key: (typeof scopedKeys)[number]; value: string } => Boolean(entry.value));
  const offset=Math.max(0,Math.min(50000,parseInt(params.get("offset")??"",10)||0));
  const base="/api/records?"+query;
  const url=base+"&offset="+offset+"&limit="+size;
  useEffect(()=>{
    const req=new AbortController();
    fail(false);
    set(null);
    const timer=window.setTimeout(async()=>{
      try {
        const response=await fetch(url,{signal:req.signal});
        if(!response.ok) throw Error("Database unavailable");
        const data=await response.json();
        if(!req.signal.aborted) set(data);
      } catch { if(!req.signal.aborted) fail(true); }
    },180);
    return ()=>{clearTimeout(timer); req.abort();};
  },[url,attempt]);

  function page(n:number){
    change({offset:String(n)});
    head.current?.scrollIntoView();
    head.current?.focus({preventScroll:true});
  }
  const sampleRecord = result?.records[0];
  return <section className="record-room">
    <a className="room-back" href={"/?impact="+place}><ArrowLeft size={15}/> {placeName(place)} overview</a>
    <div className="room-head">
      <h1>Source records</h1>
      <div>
        <a href={base+"&format=csv"} download><Download size={16}/> Filtered CSV</a>
        <a href="/api/records.sqlite" download><Download size={16}/> Full database</a>
      </div>
    </div>
    <div className="room-query">
      <label><Search aria-hidden size={18}/><input type="search" aria-label="Search source records"
        placeholder="Place, company or keyword" maxLength={200} value={params.get("q")??""}
        onChange={e=>filter({q:e.target.value})}/></label>
      {(Object.keys(filters) as (keyof typeof filters)[]).map(k=>
        <select key={k} aria-label={labels[k]} value={params.get(k)??""} onChange={e=>filter({[k]:e.target.value})}>
          <option value="">{labels[k]}</option>
          {Object.entries(filters[k]).map(([value,label])=><option value={value} key={value}>{label}</option>)}
        </select>
      )}
    </div>
    {activeScoped.length > 0 && <div className="room-active" role="region" aria-label="Active record filters">
      {activeScoped.map(({ key, value }) => {
        const chipLabel = scopedFilterLabel(key, value, sampleRecord, !result && !error);
        return <button key={key} type="button" className="room-chip"
          aria-label={`Remove filter: ${chipLabel}`}
          onClick={() => filter({ [key]: null })}>
          <span>{chipLabel}</span>
          <X size={15} aria-hidden/>
        </button>;
      })}
    </div>}
    <div className="room-facets" tabIndex={-1} ref={head}>
      <span role="status">{result ? number(result.total)+" "+(result.total===1?"record":"records")+" · "+result.day :
        error?"Records unavailable":"Searching…"}</span>
      {query.size>1||offset ? <a href={"/?impact="+place+"&view=records"}><X size={16}/> Clear filters</a> : <>
        <button onClick={()=>filter({kind:"lead"})}>Research leads</button>
        <button onClick={()=>filter({kind:"contract"})}>Agreements</button>
        <button onClick={()=>filter({kind:"account"})}>Local accounts</button>
        <button onClick={()=>filter({medium:"social"})}>Social posts</button>
        <button onClick={()=>filter({medium:"video"})}>Video</button>
      </>}
    </div>
    {params.get("kind")==="lead" && <p className="room-credit">Unverified leads adapted from <Source url="https://datacenterfactcheck.org/data">Data Center Fact Check</Source> · Perspective Holdings, LLC · <Source url="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</Source></p>}
    {error && <button onClick={()=>retry(x=>x+1)}>Retry search</button>}
    {result && <>
      {!result.records.length && <p>No records match here. <a href="/?impact=US&view=records">Search the United States</a></p>}
      {result.records.map(r=><RecordItem key={r.id} r={r} solo={result.total===1}/>)}
      {(result.total>size || offset>0) && <div className="room-page">
        <button disabled={!offset} onClick={()=>page(Math.max(offset-size,0))}><ArrowLeft size={17}/> Previous</button>
        <span>{offset<result.total && (number(offset+1)+"–"+number(offset+result.records.length)+" of "+number(result.total))}</span>
        <button disabled={offset+size>=result.total} onClick={()=>page(offset+size)}>Next <ArrowRight size={17}/></button>
      </div>}
    </>}
    <details className="room-method">
      <summary>How to read and reuse these records</summary>
      <p>Every row points to its source. A post records what someone said. A plan describes a future goal. Check the date, location and limits before comparing numbers. Multiple records can describe the same project.</p>
      <p>The CSV contains all matches. The SQLite database includes the national archive and historical observations. The evidence and history views join each finding to its source.</p>
      <a href={base+"&format=json"} download="cloudpost.json">Filtered JSON</a>
      <p>Research leads are adapted from <Source url="https://datacenterfactcheck.org/data">Data Center Fact Check</Source> by Perspective Holdings, LLC under <Source url="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</Source>. We match places, standardize fields and summarize listings. Open the original sources to check them.</p>
      <a href="/api/coverage" download="coverage.json">State totals and target IDs</a>
    </details>
  </section>;
}
