import type { VisualStory } from "@shared/storyEngine";
import { StoryPrint } from "./VisualStory";
import { Segment } from "./Segment";
import { number, topics } from "../lib/community";
import { ArrowRight, ArrowUpRight, BookOpen, ChevronDown, Search, X } from "lucide-react";
import { useMemo, useState, type RefObject } from "react";
import { localArea, placeName, STATE_NAMES } from "@shared/query";
import type { FacilityIndexItem, ImpactResponse, StoryEdition } from "@shared/types";
import type { ResolvedTheme } from "../lib/types";
import { billingSample, fundShares, richlandPlans } from "../lib/fieldStory";
import { Locator } from "./Locator";
import { Film } from "./Film";
import { Source } from "./Evidence";
import "../styles/front.css";

const stories = [
  { place: "loudoun", topic:"tax", question: "How much do data centers pay in taxes?", credit: "County accounts · FY 2025" },
  { place: "prince-william", topic:"water", question: "How much more water did sites buy in June?", credit: "Sample of bills · 2025" },
  { place: "richland", topic:"jobs", question: "How many jobs could last after construction?", credit: "Company forecast · July 2026" },
];
export const featured = (place: string) => stories.some(s => s.place === place);

function Preview({ place, data }: { place: string; data: ImpactResponse }) {
  if (place === "loudoun") {
    const actual = fundShares(data.series).find(r => r.year === 2025);
    return actual && <svg viewBox="0 0 80 60" aria-hidden>
      {Array.from({length: 100}, (_, i) => <rect key={i} x={i%10*6} y={Math.floor(i/10)*6}
        width="4.6" height="4.6" opacity={i < Math.round(actual.share) ? 1 : 0.18}/>)}
    </svg>;
  }
  if (place === "prince-william") {
    const sample = billingSample(data.series);
    if (!sample) return null;
    const max = Math.max(...sample.volumes);
    return <svg viewBox="0 0 82 60" aria-hidden>
      {sample.volumes.map((v,i) => <rect key={i} x={i*7} y={57-v/max*54}
        width="5" height={v/max*54} opacity={i===5 ? 1 : .64}/>)}
    </svg>;
  }
  const plan = richlandPlans(data.series).find(p => p.period === "2026-07");
  return plan && <svg viewBox="0 0 82 60" aria-hidden>
    <defs><pattern id="preview-stripes" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
      <rect width="2" height="4"/>
    </pattern></defs>
    <g fill="url(#preview-stripes)">
      <rect y="12" width="82" height="14"/>
      <rect y="34" width={82*plan.jobs/plan.peak} height="14"/>
    </g>
  </svg>;
}

export function Front({ sites, theme, openPicker, changePlace }: {
  sites: FacilityIndexItem[]; theme: ResolvedTheme;
  openPicker: () => void; changePlace: (key: string) => void;
}) {
  return <>
    <section className="front-band">
      <div className="front">
        <div className="front-copy">
          <h1>What do data centers bring to <em>your community?</em></h1>
          <button className="front-find" onClick={openPicker} aria-haspopup="dialog">
            <Search size={19} aria-hidden/>Find your county or state
            <span><ArrowRight size={21} aria-hidden/></span>
          </button>
          <Film openPicker={openPicker}/>
        </div>
        <Locator place="US" theme={theme} sites={sites} changePlace={changePlace} openPicker={openPicker} overview/>
      </div>
    </section>
  </>;
}

type Card = {
  id:string; place:string; question:string; credit:string; topic:string;
  detail?: VisualStory; context?: boolean;
};

const labels = {...topics, noise:"Noise"};
const bases = {trend:"Local records", tariff:"Water rates", reported:"Reported", plan:"Forecast",
  context:"Wider context", inventory:"Site index", timeline:"Project history"};

function cards(edition: StoryEdition | null): Card[] {
  const other: Card[] = (edition?.stories ?? []).filter(s=>s.kind!=="inventory").map(s=>({
    id:s.id, place:s.place, question:s.title, topic:s.topic, context:s.kind==="context", detail:s,
    credit:bases[s.kind]+" · "+s.period
  }));
  const guides = stories.map(s=>({...s,id:s.place}));
  if (!edition) return guides;
  // Show a small, varied sample from the day's actual records. Prefer
  // a time series or comparison to three different views of a single bill.
  const day = Math.floor(Date.parse(edition.day)/86400000);
  const local = other.filter(c=>!c.context);
  const start = day % (local.length || 1);
  const rotated = [...local.slice(start),...local.slice(0,start)];
  const picks: Card[] = [guides[day%guides.length]];
  for (const c of [...rotated.filter(c=>c.detail!.points.length>1),...rotated,...guides]) {
    if (picks.length===3) break;
    if (!picks.some(p=>p.place===c.place || p.topic===c.topic)) picks.push(c);
  }
  return [...picks,...guides.filter(c=>!picks.includes(c)),...other.filter(c=>!picks.includes(c))
    .sort((a,b)=>placeName(a.place).localeCompare(placeName(b.place)))];
}

export function Shelf({data, edition, params, update}: {
  data:ImpactResponse|null; edition:StoryEdition|null; params:URLSearchParams;
  update:(values:Record<string,string|null>)=>void;
}) {
  const all = useMemo(()=>cards(edition),[edition]);
  const query=params.get("find") ?? "";
  const expanded=params.has("library");
  const context=params.get("library")==="context";
  const topic=params.get("subject") ?? "";
  const current=all.filter(c=>!!c.context===context);
  const terms=query.trim().toLowerCase().split(/\s+/);
  const [limit,setLimit]=useState(9);
  const matches=current.filter(c=>{
    if (topic && topic!==c.topic) return false;
    const name=[placeName(c.place),localArea(c.place)?.fips,STATE_NAMES[localArea(c.place)?.state ?? ""],
      labels[c.topic as keyof typeof labels],c.question,c.detail?.scope,c.detail?.summary].join(" ").toLowerCase();
    return terms.every(t=>name.includes(t));
  });
  const visible=expanded?matches.slice(0,limit):all.slice(0,3);
  const filter = (change:Record<string,string|null>)=>{setLimit(9);update(change);};
  return <section className="front-stories" data-open={expanded} aria-labelledby="shelf-title">
    <header>
      <h2 id="shelf-title">Local stories</h2>
      {edition && <button aria-expanded={expanded} className="shelf-browse"
        onClick={()=>filter({library:expanded?null:"local",subject:null,find:null})}>
        {expanded ? <><X size={17}/>Close collection</> :
          <><BookOpen size={18}/>Browse {number(all.filter(c=>!c.context).length)} stories <ChevronDown size={15}/></>}
      </button>}
    </header>
    {expanded && <>
      <aside className="shelf-filters">
        <Segment label="Story scope" value={context?"context":"local"} options={[
          {id:"local",label:"Local stories"}, {id:"context",label:"Wider trends"}]}
          onChange={scope=>filter({library:scope,subject:null})}/>
        <label><Search size={17}/><input type="search" aria-label="Search stories" placeholder="Place or keyword" value={query}
          onChange={e=>filter({find:e.target.value||null})}/></label>
        <select aria-label="Story topic" value={topic} onChange={e=>filter({subject:e.target.value||null})}>
          <option value="">All topics</option>
          {Object.entries(labels).filter(([key])=>current.some(c=>c.topic===key)).map(([key,label])=>
            <option key={key} value={key}>{label}</option>)}
        </select>
      </aside>
      <p className="shelf-count" role="status">{number(matches.length)} {matches.length===1?"match":"matches"}
        {context ? " · Payroll and utility trends cover more than data centers." : ""}
        {edition?.run ? " · Updated "+edition.day : " · Saved records"}</p>
    </>}
    <div>{visible.map(c=><a key={c.id}
      href={"/?impact="+c.place+(c.detail?"&story="+encodeURIComponent(c.id):"")}>
      <div className="front-question">
        {c.detail ? <StoryPrint story={c.detail}/> : data && <Preview data={data} place={c.place}/>}
        <h3>{c.question}</h3>
      </div>
      <span className="story-place">{placeName(c.place)} <ArrowRight size={20} aria-hidden/></span>
      <small>{c.credit}</small>
    </a>)}</div>
    {expanded && (matches.length>limit ? <button className="pill shelf-more" onClick={()=>setLimit(n=>n+9)}>Show more stories <ChevronDown size={16}/></button> :
      !matches.length && <button className="pill" onClick={()=>filter({find:null,subject:null})}>Clear filters</button>)}
  </section>;
}

export function About({ dialog, data, edition }: {
  dialog: RefObject<HTMLDialogElement | null>; data: ImpactResponse | null; edition: StoryEdition | null;
}) {
  return <dialog className="front-about" ref={dialog} aria-labelledby="about-title"
    onClick={e=>{if(e.target === dialog.current) dialog.current.close();}}>
    <div>
      <div className="panel-bar">
        <h2 id="about-title">About Cloudpost</h2>
        <button className="icon" onClick={()=>dialog.current?.close()} aria-label="Close"><X size={20}/></button>
      </div>
      <p>We think a well-built data center can leave a community better off. We look for where that happens, who benefits and who pays.</p>
      <p>Follow the sources to check a claim. We separate recorded outcomes from forecasts. A price change alone can’t tell us what caused it.</p>
      <p>Dots mark listed sites. They can overlap, and one campus can have several listings. We use <Source url="https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html">Census boundaries</Source>. Utilities and tax districts may cross them.</p>
      <p>{data?.local ? "Local records published "+data.local.day+"." : "Local publication date unavailable."} Each record has its own reporting period.</p>
      <details className="front-method">
        <summary>How we choose stories</summary>
        <p>Each night we look for comparable figures, project milestones and changes to plans. We check the place, date, units and source. A company’s update counts as a report. Confirming delivery takes a matching record.</p>
        <p>{edition?.run ? <>The <Source url={"https://github.com/misty-step/cloudpost/actions/runs/"+edition.run}>{edition.day} edition</Source> checked {number(edition.places.length)} communities. Some have only wider trends, such as household rates or industry jobs.</> :
          "The latest publication is unavailable. Check the dates on individual records."}</p>
      </details>
      <div className="front-download">
        <a href="/api/facilities?format=csv" download>Site index (CSV) <ArrowUpRight size={15}/></a>
        <a href="/api/impact" download>Evidence (JSON) <ArrowUpRight size={15}/></a>
        <a href="/api/local-evidence" download>Local coverage (JSON) <ArrowUpRight size={15}/></a>
        <a href="/?impact=US&view=records">Search source records <ArrowUpRight size={15}/></a>
        <a href="/api/records.sqlite" download>Database with history (SQLite) <ArrowUpRight size={15}/></a>
        <a href="/api/stories" download="cloudpost-stories.json">Stories and commitments (JSON) <ArrowUpRight size={15}/></a>
      </div>
    </div>
  </dialog>;
}
