import { useState, type KeyboardEvent } from "react";
import { ArrowRight, BriefcaseBusiness, Building2, Droplets, Landmark, Radio, Waves, Zap, UtilityPole } from "lucide-react";
import type { StoryPoint, VisualStory } from "@shared/storyEngine";
import { number, topics } from "../lib/community";
import { Source } from "./Evidence";
import { Segment } from "./Segment";
import "../styles/visualStory.css";

const labels = {
  buildings:"Project history", electricity:"Power use", water:"Water use", tax:"Taxes", jobs:"Jobs", noise:"Noise",
  "electricity-price":"Power prices", "water-price":"Water prices",
};
const icons = {buildings:Building2, electricity:Zap, water:Droplets, tax:Landmark, jobs:BriefcaseBusiness, noise:Radio,
  "electricity-price":UtilityPole, "water-price":Waves};
const bases = {trend:"Local records", tariff:"Household water", reported:"Reported", plan:"Forecast",
  context:"Wider context", inventory:"Site inventory", timeline:"Project history"};

const isWater = (story: VisualStory) => story.topic.startsWith("water");
const peak = (points: StoryPoint[]) => Math.max(...points.flatMap(p=>[p.value??0,p.prior??0])) || 1;
function yearAxis(points: StoryPoint[]) {
  if (points.length<2 || !points.every(p=>/^(FY )?\d{4}$/.test(p.label))) return null;
  const years = points.map(p=>Number(p.label.slice(-4)));
  const count = years[years.length-1]-years[0]+1;
  if (count<years.length || count>12) return null;
  return {columns:years.map(y=>y-years[0]+1),count};
}

function amount(v: number, unit: string) {
  if (unit.startsWith("USD / ")) return "$"+v.toLocaleString("en-US",{minimumFractionDigits:2, maximumFractionDigits:2});
  if (unit === "%") return number(v)+"%";
  if (unit === "million USD") {
    return v >= 1000
      ? "$"+number(Math.round(v / 10) / 100)+" billion"
      : "$"+number(v)+" million";
  }
  if (unit === "¢/kWh") return v.toFixed(2)+"¢";
  if (unit === "FTEs") return number(v)+" full-time equivalents";
  return number(v)+" "+unit;
}

function cleanMillionHeadline(title: string): string {
  return title.replace(/\$([\d,]+(?:\.\d+)?) million\b/g, (full, raw) => {
    const n = Number(raw.replaceAll(",", ""));
    if (!Number.isFinite(n) || n < 1000) return full;
    return "$" + number(Math.round(n / 10) / 100) + " billion";
  });
}
function matrix(value: number) {
  const scale = Math.max(.01,10**Math.ceil(Math.log10((value || 1)/100)));
  return {scale,count:value/scale};
}

// The small print and the large figure read the same points and scale.
export function StoryPrint({story}: {story:VisualStory}) {
  const {points,kind} = story;
  const axis = yearAxis(points);
  const max = peak(points), step = 80/(axis?.count ?? points.length);
  return <svg className="story-print" data-water={isWater(story)} viewBox="0 0 80 60" aria-hidden>
    {points[0].value===null ? <>
      <path d="M8 5v50" stroke="currentColor" opacity=".5"/>
      {points.map((p,i)=><g key={i} transform={"translate(8 "+(8+i*44/Math.max(points.length-1,1))+")"}>
        <circle r="4"/><rect x="12" y="-2" width={Math.min(56,p.label.length*4)} height="4" opacity=".6"/>
      </g>)}
    </> : points[0].prior!=null ? points.map((p,i)=>{
      const y=(i+.5)*60/points.length;
      return <g key={i}>
        <path d={"M3 "+y+"H"+(3+74*p.value!/max)} stroke="currentColor" strokeWidth="3" opacity=".5"/>
        <circle cx={3+74*p.prior!/max} cy={y} r="2.5" fill="var(--mb-surface)" stroke="currentColor"/>
        <circle cx={3+74*p.value!/max} cy={y} r="2.25"/>
      </g>;
    }) : points.length===1 ? Array.from({length:100},(_,i)=><rect key={i} opacity={i<matrix(points[0].value!).count ? 1 : .16}
      x={10+i%10*6} y={Math.floor(i/10)*6} width={kind==="plan" ? 2 : 4.5} height="4.5"/>) :
      points.map((p,i)=><rect key={i} x={(axis ? axis.columns[i]-1 : i)*step+step*.12} width={step*.76} y={58-55*p.value!/max}
        height={55*p.value!/max} opacity={i===points.length-1?1:.56}/>)}
  </svg>;
}

function Dots({story}:{story:VisualStory}) {
  const value = story.points[0].value!;
  const {scale,count} = matrix(value);
  return <div className="story-dots">
    <div aria-hidden>{Array.from({length:100},(_,i)=><i key={i}>
      <b style={{width:Math.min(1,Math.max(0,count-i))*100+"%"}}/>
    </i>)}</div>
    <div><strong>{amount(value,story.unit)}</strong>
      <small>Each square represents {amount(scale,story.unit)}.</small>
    </div>
  </div>;
}

function Figure({story, index, choose}:{story:VisualStory;index:number;choose:(i:number)=>void}) {
  const {points,unit} = story;
  const point = points[index];
  const max = peak(points);
  const prior = point.prior!=null;
  const event = point.value===null;
  const annual = !prior && !event && points.every(p=>/^(FY )?\d{4}$/.test(p.label));
  const axis = annual ? yearAxis(points) : null;
  const slots = axis?.count ?? points.length;
  const group = event ? "story-events" : annual ? "story-bars" : "story-pairs";

  function step(e:KeyboardEvent<HTMLButtonElement>, i:number) {
    const count = points.length;
    const jump:Record<string,number> = {ArrowLeft:(i+count-1)%count, ArrowRight:(i+1)%count, Home:0, End:count-1};
    if (!Object.hasOwn(jump,e.key)) return;
    e.preventDefault();
    choose(jump[e.key]);
    e.currentTarget.parentElement?.querySelectorAll("button")[jump[e.key]].focus();
  }

  if (points.length===1 && !prior && !event) return <Dots story={story}/>;
  return <div className="story-chart">
    {annual && <div className="story-reading" aria-live="polite" aria-atomic="true">
      <span>{point.label}</span><strong>{amount(point.value!,unit)}</strong>
    </div>}
    {prior && <div className="story-key">Cents per kWh <span>{story.period.split("–")[0]}</span><span>{story.period.split("–")[1]}</span></div>}
    <div className={group} role="group" aria-label={story.scope}
      style={annual ? {gridTemplateColumns:"repeat("+slots+", minmax(0,1fr))"} : undefined}>
      {points.map((p,i)=>{
        const text = event ? p.period : (p.prior == null ? "" : amount(p.prior,unit)+" to ")+amount(p.value!,unit);
        return <button type="button" key={i} aria-pressed={i===index} tabIndex={i===index ? 0 : -1}
          style={axis ? {gridColumn:axis.columns[i]} : undefined}
          aria-label={p.label+" · "+text} onKeyDown={e=>step(e,i)} onClick={()=>choose(i)}>
          {event ? <><small>{p.period}</small><span>{p.label}</span></> :
          annual ? <>
            <i style={{height:(p.value!/max*78)+"%"}}/>
            <span>{slots>7 ? "’"+p.label.slice(-2) : p.label.replace("FY ","")}</span>
          </> : <>
            <span>{p.label}</span>
            <strong>{p.note && story.topic==="jobs" ? p.note+" " : ""}{p.prior!=null ? amount(p.prior,unit)+" → " : ""}{amount(p.value!,unit)}</strong>
            <i><b style={{width:p.value!/max*100+"%"}}/>{p.prior!=null && <em style={{left:p.prior/max*100+"%"}}/>}</i>
          </>}
        </button>;
      })}
    </div>
    {point.note && (event || story.kind==="tariff" && points.length>1) ? <p aria-live="polite">{point.note}</p> :
      annual ? <small>Choose a year · {slots>points.length ? "Gaps mark unavailable years" : unit.startsWith("USD") ? unit : "Only reported years shown"}</small> :
      points.length>1 && <small>Choose a row to inspect the source.</small>}
  </div>;
}

type ReaderProps = {
  stories:VisualStory[]; selected:string|null; onSelect?:(id:string)=>void;
  openTopic:(topic:string,metric?:string)=>void;
};

function Reading({story,openTopic}:{story:VisualStory;openTopic:ReaderProps["openTopic"]}) {
  const [choice,setChoice] = useState<number>();
  const index = choice ?? (story.points[0].prior!=null ? 0 : story.points.length-1);
  const point = story.points[index];
  const Icon = icons[story.topic];
  const field = story.topic==="noise" ? "noise" : topics[story.topic].toLowerCase();
  return <article className="story-reading-grid" data-kind={story.kind} data-water={isWater(story)}>
    <div>
      <h2>{cleanMillionHeadline(story.title)}</h2>
      <p className="story-scope">{story.scope}</p>
      <p>{story.summary}</p>
      <p className="story-limit">{story.limit}</p>
      <div className="story-period"><Icon size={17} aria-hidden/>{bases[story.kind]} · {story.period}</div>
      <div className="story-actions">
        <Source url={point.url}>{point.source}</Source>
        {point.source.startsWith("M. J. Bommarito") &&
          <Source url="https://creativecommons.org/licenses/by/4.0/">Adapted from the survey</Source>}
        <button type="button" onClick={()=>openTopic(story.topic,point.metric ?? story.metric)}>Explore {field} <ArrowRight size={16} aria-hidden/></button>
      </div>
    </div>
    <Figure story={story} index={index} choose={setChoice}/>
  </article>;
}

export function StoryReader({stories, selected, openTopic, onSelect}: ReaderProps) {
  const [local,setLocal] = useState<string>();
  const story = stories.find(s=>s.id===(local ?? selected)) ?? stories[0];
  if (!story?.points.length) return null;
  return <section className="visual-story" aria-label="Visual stories">
    {stories.length > 1 && <Segment variant="tabs" className="story-switch" label="Choose a story" value={story.id}
      options={stories.map(s=>{
        const Icon = icons[s.topic];
        return {id:s.id, label:labels[s.topic], icon:<Icon aria-hidden size={17}/>};
      })} onChange={id=>onSelect ? onSelect(id) : setLocal(id)} />}
    <Reading key={story.id} story={story} openTopic={openTopic}/>
  </section>;
}
