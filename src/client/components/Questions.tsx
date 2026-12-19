import { studyIndex, statusOf, stateOf, type Study, type Status } from "@shared/register";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowRight, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleDashed, CircleMinus, Clock3, History, Database, FileSignature, ListChecks, Search,
} from "lucide-react";
import { localArea, placeName, STATE_NAMES } from "@shared/query";
import { subjects } from "@shared/records";
import type { EvidenceBook, EvidenceEntry, ImpactResponse, ImpactSeries } from "@shared/types";
import { number, topics } from "../lib/community";
import { References, Source, asOf } from "./Evidence";
import { Segment } from "./Segment";
import { FollowButton } from "./WatchControls";
import "../styles/questions.css";

type Props = {
  place:string;
  data:ImpactResponse;
  book:EvidenceBook|null;
  params:URLSearchParams;
  change:(values: Record<string,string|null>)=>void;
  openTopic:(topic:string,metric?:string)=>void;
  openRecords:()=>void;
  checking:boolean;
  retry:()=>void;
  children:ReactNode;
};

const questions = [
  {id:"change", label:"What’s changing here?", icon:<ChartNoAxesCombined size={20} aria-hidden/>},
  {id:"promises", label:"What did they promise?", icon:<FileSignature size={20} aria-hidden/>},
  {id:"delivery", label:"Did they deliver?", icon:<ListChecks size={20} aria-hidden/>},
] as const;
const kinds = {estimate:"Estimate",tariff:"Rate",observed:"Observed",projection:"Forecast"};
const phases = {historical:"Past plan",projected:"Projected",contracted:"Contracted",progress:"Reported",final:"Final"};
const dates = (s:string) => /^\d{4}-\d{2}(-\d{2})?$/.test(s) ? asOf(s) : s;
const year = (s:string) => Number(s.slice(-4));

function amount(n:number,unit:string) {
  if (unit==="USD") return "$"+number(n);
  if (unit==="million USD") {
    return n >= 1000
      ? "$"+number(Math.round(n / 10) / 100)+" billion"
      : "$"+number(n)+" million";
  }
  if (unit.startsWith("USD / ")) return "$"+n.toFixed(2)+unit.slice(3);
  if (unit==="¢/kWh") return n.toFixed(2)+"¢ / kWh";
  if (unit==="%") return number(n)+"%";
  return number(n)+" "+unit;
}

function move(e:KeyboardEvent<HTMLButtonElement>,i:number,total:number,choose:(index:number)=>void) {
  const offsets:Record<string,number> = {ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:total-1};
  if (!Object.hasOwn(offsets,e.key)) return;
  e.preventDefault();
  const next=(offsets[e.key]+total)%total;
  e.currentTarget.parentElement?.querySelectorAll("button")[next].focus({preventScroll:true});
  choose(next);
}

function histories(series:ImpactSeries[],place:string) {
  const local=localArea(place);
  const state=local?.state;
  const scope=state ? [place,state] : [place];
  return series.filter(r=>scope.includes(r.place) && r.kind!=="projection" && r.points.length>1 &&
      r.points.every(p=>/^(FY )?\d{4}$/.test(p.period)&&Number.isFinite(p.value)&&p.value>=0))
    .sort((a,b)=>scope.indexOf(a.place)-scope.indexOf(b.place) ||
      Number(b.topic==="electricity-price")-Number(a.topic==="electricity-price"));
}

function historyName(row:ImpactSeries) {
  if (row.id==="residential-US") return "US household power prices";
  if (row.id==="residential-"+row.place) return placeName(row.place)+" household power prices";
  if (row.topic==="electricity-price") return row.scope.split(" · ")[0]+" · power prices";
  return row.label;
}

// Reserve calendar slots for missing years. Start a fresh line after each gap.
type Observation = {y:number; value:number};
function paths(points:Observation[],x:(y:number)=>number,h:(n:number)=>number) {
  const runs:string[][]=[];
  points.forEach(({y,value},i)=>{
    if (!i || points[i-1].y!==y-1) runs.push([]);
    runs[runs.length-1].push(x(y)+","+(100-h(value)));
  });
  return runs.map(run=>"M"+run.join(" L")).join(" ");
}

function Curve({row, benchmark, openTopic}: {
  row:ImpactSeries; benchmark?:ImpactSeries; openTopic:Props["openTopic"];
}) {
  const points=row.points.slice().sort((a,b)=>year(a.period)-year(b.period)).slice(-10);
  const [cursor,pick]=useState<number>();
  const selected=cursor!=null && cursor<points.length ? cursor : points.length-1;
  const point=points[selected];
  const first=points[0];
  const start=year(first.period), end=year(points[points.length-1].period);
  const observations=points.map(p=>({y:year(p.period),value:p.value}));
  const ref=benchmark?.points.filter(p=>year(p.period)>=start && year(p.period)<=end)
    .map(p=>({y:year(p.period),value:p.value})).sort((a,b)=>a.y-b.y) ?? [];
  const parallel=ref.find(r=>r.y===year(point.period));
  const max=Math.max(1,...observations.map(p=>p.value),...ref.map(p=>p.value));
  const x=(y:number)=> (y-start)/Math.max(1,end-start)*100;
  const h=(n:number)=>n/max*88;
  const delta=point.value-first.value;
  const price=row.topic==="electricity-price";
  const payroll=row.id.startsWith("industry-");
  const scope=localArea(row.place) && price ? row.scope.split(" · ")[0]+" across "+localArea(row.place)!.state :
    row.scope;
  const caveat=price ? "Prices are in each year’s dollars. A change alone can’t show the effect of data centers." :
    payroll ? "This industry includes web hosting and data processing. It can’t isolate data center hires." : row.note;
  const latest=selected===points.length-1;
  const compared=Boolean(benchmark && ref.length>1);
  return <>
    <div className="q-readout" aria-live="polite" aria-atomic="true">
      <div className="q-headline">
        <strong>{amount(point.value,row.unit)}</strong>
        <time className="q-year" data-historical={!latest}>{point.period}</time>
      </div>
      <span>{latest ? "Latest available" : "Selected year"} · {kinds[row.kind]}</span>
      <p>{selected===0 ? "First year shown" : !delta ? "Unchanged since "+first.period :
        (delta>0?"Up ":"Down ")+(first.value>0 && row.unit!=="%" ?
          number(Math.round(Math.abs(delta/first.value)*1000)/10)+"%" :
          row.unit==="%" ? number(Math.abs(delta))+" percentage points" : amount(Math.abs(delta),row.unit))+" since "+first.period}</p>
    </div>
    <div className="q-graphic">
      <div className="q-key"><span>{scope}</span>{benchmark && parallel &&
        <span>{placeName(benchmark.place)} · {amount(parallel.value,benchmark.unit)}</span>}</div>
      <div className="q-axis" data-compared={compared} role="group" aria-label={row.label+" by year"}>
        {observations.slice(0,-1).map(({y,value},i)=>{
          const next=observations[i+1];
          return next.y===y+1 && <i key={y} aria-hidden style={{left:x(y)+"%",width:(x(next.y)-x(y))+"%",
            clipPath:"polygon(0 "+(100-h(value))+"%,100% "+(100-h(next.value))+"%,100% 100%,0 100%)"}}/>;
        })}
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
          {ref.length>1 && <path className="q-ref" d={paths(ref,x,h)}/>}
          <path d={paths(observations,x,h)}/>
        </svg>
        {observations.map(({y,value},i)=>{
          const tick=i===0 || i===points.length-1 || (i%2===0 && i<points.length-2);
          return <button type="button" key={y} aria-pressed={i===selected} tabIndex={i===selected?0:-1}
            aria-label={points[i].period+" · "+amount(value,row.unit)} onClick={()=>pick(i)}
            onKeyDown={e=>move(e,i,points.length,pick)}
            style={{left:x(y)+"%"}}>
            <b style={{bottom:h(value)+"%"}}/>
            <small data-tick={tick}>{y}</small>
          </button>;
        })}
      </div>
      <div className="q-explore">
        <span>{end-start+1>points.length ? "Gaps mark missing years" : "Choose a year"}</span>
        <button type="button" onClick={()=>openTopic(row.topic,row.id)}>Explore {topics[row.topic].toLowerCase()} <ArrowRight size={16} aria-hidden/></button>
      </div>
    </div>
    <div className="q-note">
      <p>{caveat}</p>
      <Source url={point.url??row.url}>{row.source}</Source>
      {benchmark && parallel && <Source url={benchmark.url}>{placeName(benchmark.place)} average</Source>}
    </div>
  </>;
}

function Change({place,data,params,change,openTopic}:Pick<Props,"place"|"data"|"params"|"change"|"openTopic">) {
  const rows=useMemo(()=>histories(data.series,place),[data,place]);
  const row=rows.find(r=>r.id===params.get("baseline")) ?? rows[0];
  if (!row) return <p className="q-empty">No comparable annual records here yet.</p>;
  const ref=localArea(row.place)?.state ?? "US";
  const benchmark=row.topic==="electricity-price" && row.place!==ref ?
    data.series.find(s=>s.id==="residential-"+ref && s.unit===row.unit) : undefined;
  const area=localArea(place);
  const local=area && data.milestones.filter(m=>area.sites.includes(m.site))
    .sort((a,b)=>b.date.localeCompare(a.date));
  return <div className="q-change">
    <label className="q-choice">
      <span>{historyName(row)}</span><ChevronDown aria-hidden size={19}/>
      <select aria-label="Choose a trend or electricity provider" value={row.id} onChange={e=>change({baseline:e.target.value})}>
        {rows.map(r=><option key={r.id} value={r.id}>{historyName(r)}{r.place!==place && r.topic!=="electricity-price"?" · "+placeName(r.place):""}</option>)}
      </select>
    </label>
    <Curve key={row.id} row={row} benchmark={benchmark} openTopic={openTopic}/>
    {local && local.length>0 && <details className="q-events">
      <summary>Local project history · {number(local.length)} {local.length===1?"record":"records"}</summary>
      {local.slice(0,3).map((m,i)=><div key={i} className="q-evidence">
        <span>{dates(m.date)} · {m.kind==="plan"?"Plan":m.kind==="observed"?"Observed":"Reported"}</span>
        <p>{m.text}</p>
        <Source url={m.url}>{m.source}</Source>
      </div>)}
      <div className="q-links">
        <button type="button" onClick={()=>openTopic("buildings")}>All projects <ArrowRight size={16} aria-hidden/></button>
      </div>
    </details>}
  </div>;
}

function Evidence({record:r}:{record:EvidenceEntry}) {
  return <div className="q-evidence">
    <span>{dates(r.date)}{r.due && " · Due "+dates(r.due)}</span>
    <p>{r.text}</p>
    <p className="q-limit">{r.limit}</p>
    <Source url={r.url}>{r.source} · {r.locator}</Source>
    <References links={r.references}/>
    {r.checked && <small>Source checked {r.checked}</small>}
  </div>;
}

function StudyDetail({study,delivery,change,place}:{
  study:Study;delivery:boolean;change:Props["change"];place:string;
}) {
  const {rows,first,result}=study;
  const [focus,select]=useState<number>();
  const chosen=focus ?? (delivery ? rows.length-1 : rows.findIndex(r=>r.stage==="contracted"));
  const point=rows[Math.max(0,chosen)] ?? first;
  const canCompare=rows.every(s=>s.value!=null && s.unit===first.unit && s.topic===first.topic);
  const top=canCompare ? Math.max(1,...rows.map(s=>s.value!)) : 1;
  const status=statusOf(study)==="historical" ? "Past proposal" : result ? (result.outcome==="met" ? "Target met" : "Target missed") :
    rows.some(s=>s.stage==="progress") ? "Interim report" : "Outcome open";
  const title=first.project.split(" · ");
  const region=placeName(first.place);
  const phase=statusOf(study)==="historical" ? "Past proposal" : first.scope==="program" ? "Program rule" : first.kind==="contract" || rows.some(r=>r.stage==="contracted") ? "Agreement" : "Plan";
  return <article className="q-study" tabIndex={-1}>
    <h2>{title[0]}</h2>
    {first.scope==="program" && <p className="q-subtitle">Program-wide measure</p>}
    <div className="q-type">{subjects[first.topic]} · {region} <strong data-status={result?.outcome}>
      {delivery ? status : phase}
    </strong></div>
    {title.length>1 && <p className="q-subtitle">{title.slice(1).join(" · ")}</p>}
    {rows.length>1 ? <div className="q-stages" role="group" aria-label="Select a record to inspect">
      {rows.map((r,i)=><button key={r.id} type="button" aria-pressed={r===point} data-stage={r.stage}
        tabIndex={r===point?0:-1} onClick={()=>select(i)} onKeyDown={e=>move(e,i,rows.length,select)}>
        <span>{r.deal?.startsWith("track-") ? dates(r.date) : r.stage==="contracted" && r.scope==="program" ? "Threshold" : r.stage ? phases[r.stage] : dates(r.date)}</span>
        {canCompare && <i aria-hidden><b style={{width:r.value!/top*100+"%"}}/></i>}
        <strong>{r.value==null ? (r.kind==="plan" ? "Plan" : "Reported") : amount(r.value,r.unit??"")}</strong>
      </button>)}
    </div> : <h3>{first.title}</h3>}
    <div aria-live="polite"><Evidence record={point}/></div>
    <div className="q-links">
      <FollowButton compact target={{
        targetType: "deal",
        targetId: study.id,
        label: `${title[0]} · ${subjects[first.topic]} (${region})`,
        placeId: first.place,
        fingerprint: `deal:${statusOf(study)}:${rows.length}:${rows.map(r=>r.date).sort().at(-1)??""}`,
      }}/>
      {!delivery && <button type="button" onClick={()=>change({view:"delivery",deal:study.id,case:null,pilot:null})}>
        Check for results <ArrowRight size={16} aria-hidden/>
      </button>}
      <a href={"/?impact="+place+"&view=records&"+(first.pilot ? "pilot="+first.pilot :
        first.deal ? "deal="+encodeURIComponent(first.deal) : "id="+encodeURIComponent(first.id))}>
        View records <Database size={15} aria-hidden/>
      </a>
      {first.place!==place && region && <a href={"/?impact="+first.place+"&view="+(delivery?"delivery":"promises")+"&deal="+encodeURIComponent(study.id)}>
        Explore {region} <ArrowRight size={15} aria-hidden/>
      </a>}
    </div>
  </article>;
}

const filters=[
  {id:"met",label:"Met",Icon:Check},
  {id:"missed",label:"Missed",Icon:CircleMinus},
  {id:"progress",label:"Interim",Icon:Clock3},
  {id:"open",label:"Open",Icon:CircleDashed},
  {id:"historical",label:"Past",Icon:History}
] as const;

function Register({list,state,status,place,all,apply}:{
  list:Study[];state:string;status?:Status;place:string;all:Study[];
  apply:(state:string,status?:Status)=>void;
}){
  const regions=new Map<string,number>();
  for(const {first} of all) {
    const key=stateOf(first);
    if(Object.hasOwn(STATE_NAMES,key)) regions.set(key,(regions.get(key)??0)+1);
  }
  const totals=filters.map(filter=>({...filter,count:list.filter(s=>statusOf(s)===filter.id).length}));
  const location=state||place;
  return <div className="q-register">
    <div>
      {place==="US" && <select value={state} aria-label="Filter targets by state"
        onChange={e=>apply(e.target.value)}>
        <option value="">United States</option>
        {Object.entries(STATE_NAMES).sort((a,b)=>a[1].localeCompare(b[1])).map(([key,name])=>
          <option key={key} value={key}>{name} · {regions.get(key)??0}</option>)}
      </select>}
      <h2>{number(list.length)} {list.length===1?"target":"targets"} {location==="US"?
        "across "+(regions.size-Number(regions.has("DC")))+" states"+(regions.has("DC")?" and D.C.":""):"in "+placeName(location)}</h2>
      <p>{list.length?"Only independent findings settle a target. ":"No targets on file yet. "}
        <a href={"/?impact="+location+"&view=records&kind=lead"}>Explore research leads</a></p>
    </div>
    {!!list.length && <div className="q-results" data-small={list.length<=5} role="group" aria-label="Filter by target status">
      {totals.map(({id,label,Icon,count})=>
        <button type="button" key={id} data-status={id} disabled={!count}
          aria-pressed={status===id} onClick={()=>apply(state,status===id?undefined:id)}>
          <strong><Icon size={17} aria-hidden/>{number(count)}</strong>{label}
        </button>)}
      <div className="q-stack" aria-hidden>{totals.map(({id,count})=>count>0 &&
        <i key={id} data-status={id} style={{flexGrow:count}}/>)}</div>
    </div>}
  </div>;
}

function Studies({place,params,change,book,delivery}:Pick<Props,"place"|"params"|"change"|"book">&{delivery:boolean}) {
  const studies=useMemo(()=>studyIndex(book?.records??[],place),[book,place]);
  const [query,search]=useState("");
  const [page,setPage]=useState<number>();
  const comparison=useRef<HTMLDivElement>(null);
  if (!book) return null;
  const code=params.get("jurisdiction")??"";
  const state=place==="US" && Object.hasOwn(STATE_NAMES,code) ? code : "";
  const local=state ? studies.filter(s=>stateOf(s.first)===state) : studies;
  const status=filters.find(f=>f.id===params.get("status") && local.some(s=>statusOf(s)===f.id))?.id;
  const apply=(jurisdiction:string,filter?:Status)=>{
    setPage(undefined);
    search("");
    change({jurisdiction,status:filter??null,deal:null,case:null,pilot:null});
  };
  const terms=query.toLowerCase().trim().split(/\s+/);
  const repeated=new Set<string>();
  const names=new Set<string>();
  for (const {first} of studies) {
    if (names.has(first.project)) repeated.add(first.project);
    names.add(first.project);
  }
  const cases=local.filter(s=>{
    if(status && statusOf(s)!==status) return false;
    if (!query) return true;
    const state=localArea(s.first.place)?.state;
    const text=[s.first.project,subjects[s.first.topic],placeName(s.first.place),state && STATE_NAMES[state],
      s.first.title,s.id,...s.rows.map(r=>r.text)].join(" ").toLowerCase();
    return terms.every(t=>text.includes(t));
  });
  // Start on page one and put settled targets first when asking about delivery.
  if(delivery) cases.sort((a,b)=>Number(!!b.result)-Number(!!a.result));
  const requested=params.get("deal");
  const pilot=Number(params.get("case") ?? params.get("pilot"));
  const active=cases.find(s=>s.id===requested) ?? cases.find(s=>s.first.pilot===pilot && s.rows.some(r=>r.stage==="contracted")) ??
    cases[0];
  const size=5;
  const current=Math.min(page ?? Math.max(0,Math.floor(cases.indexOf(active)/size)),Math.max(0,Math.ceil(cases.length/size)-1));
  const start=current*size;
  const choose=(s:Study)=>{
    setPage(undefined);
    change({deal:s.id,case:null,pilot:null});
    if (window.matchMedia("(max-width:760px)").matches) requestAnimationFrame(()=>{
      const detail=comparison.current?.querySelector<HTMLElement>(".q-study");
      detail?.focus({preventScroll:true});
      detail?.scrollIntoView({block:"start"});
    });
  };
  return <>
    <Register list={local} all={studies} {...{place,state,status,apply}}/>
    {!!local.length && <div className="q-comparison" ref={comparison} data-search={!!query && !cases.some(s=>s.id===requested)}>
      <div className="q-index">
        <label>
          <Search aria-hidden size={17}/>
          <input type="search" placeholder="Place, project or topic" aria-label="Search projects and plans" value={query}
            onChange={e=>{setPage(undefined);search(e.target.value);if(requested || pilot) change({deal:null,case:null,pilot:null});}}/>
        </label>
        <div className="q-menu">
          {cases.slice(start,start+size).map(s=>
            <button key={s.id} type="button" aria-pressed={s===active} onClick={()=>choose(s)}>
              <span>{s.first.project}{repeated.has(s.first.project) && " · "+s.first.title}
                <small>{placeName(s.first.place)} · {subjects[s.first.topic]} · {dates(s.first.date)}</small>
              </span>
              <ArrowRight size={17} aria-hidden/>
            </button>
          )}
        </div>
        <div className="q-paging">
          <span role="status">{cases.length>0 ? (start+1)+"–"+Math.min(start+size,cases.length)+" of "+number(cases.length) : "No matches"}</span>
          {cases.length>size && <>
            <button type="button" disabled={!start} aria-label="Previous plans" onClick={()=>setPage(current-1)}><ChevronLeft size={18}/></button>
            <button type="button" disabled={start+size>=cases.length} aria-label="Next plans" onClick={()=>setPage(current+1)}><ChevronRight size={18}/></button>
          </>}
          {!cases.length && <button type="button" onClick={()=>search("")}>Clear search</button>}
        </div>
      </div>
      {active && <StudyDetail key={active.id} study={active} delivery={delivery} change={change} place={place}/>}
    </div>}
  </>;
}

export function Questions({place,data,book,params,change,openTopic,openRecords,children,checking,retry}:Props) {
  const view=params.get("view") ?? (params.has("case") || params.has("pilot") ? "delivery" : "change");
  const mode=questions.find(q=>q.id===view)?.id ?? "change";
  return <>
    <section className="questions" aria-label="Community questions">
      <div className="q-nav">
        <Segment variant="tabs" className="q-tabs" label="Community questions" options={questions} value={mode}
          onChange={id=>change({view:id})}/>
        <button className="q-records" type="button" onClick={openRecords} aria-label="Browse source records">
          <Database aria-hidden size={18}/><span><span>Source </span>records</span><ArrowRight aria-hidden size={16}/>
        </button>
      </div>
      <div className="q-section" key={place+"-"+mode}>
        {mode==="change" ? <Change {...{place,data,params,change,openTopic}}/> :
          !book ? <p role="status" className="q-empty">{checking?"Checking project records…":<>Project records unavailable. <button onClick={retry}>Retry</button></>}</p> :
          <Studies {...{place,params,book,change}} delivery={mode==="delivery"}/>}
      </div>
    </section>
    {mode==="delivery" && children}
  </>;
}
