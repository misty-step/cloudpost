import { useEffect, useEffectEvent, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { localArea, placeName, STATE_NAMES } from "@shared/query";
import type { FacilityIndexItem } from "@shared/types";
import type { ResolvedTheme } from "../lib/types";
import type { mountField } from "../styles/manaburn/field.mjs";
import { listings, mapUrl, number } from "../lib/community";
import states from "../lib/states.json";

// Same Albers parallels and inset transforms as scripts/impact-states.py.
// Draw points from the live index, including co-located sites, without jitter.
type State = keyof typeof states;
const rad = Math.PI / 180;
export type LocatorSite = Pick<FacilityIndexItem, "state" | "coordinates">;
function plot(sites: ReadonlyArray<LocatorSite>) {
  const pins = new Map<State, string[]>();
  for (const site of sites) {
    const state = site.state as State;
    if (!Object.hasOwn(states,state)) continue;
    const [lng, lat] = site.coordinates;
    const [center,p1,p2,scale,dx,dy] = states[state].params;
    const n = (Math.sin(p1*rad)+Math.sin(p2*rad))/2;
    const theta = n * ((lng - center + 540) % 360 - 180) * rad;
    const radius = scale * Math.sqrt(Math.cos(p1*rad)**2 + 2*n*(Math.sin(p1*rad)-Math.sin(lat*rad)))/n;
    const point = [dx+radius*Math.sin(theta),dy+radius*Math.cos(theta)].map(x=>x.toFixed(1)).join(" ");
    if (!pins.has(state)) pins.set(state,[]);
    pins.get(state)!.push("M"+point+"h.01");
  }
  return pins;
}

function stateFrame(state: State) {
  const coords = states[state].path.match(/-?\d+/g)!.map(Number);
  const xs = coords.filter((_,i)=>i%2===0), ys = coords.filter((_,i)=>i%2===1);
  const x = Math.min(...xs), y = Math.min(...ys);
  return [x-1, y-1, Math.max(...xs)-x+2, Math.max(...ys)-y+2].join(" ");
}

const codes = (Object.keys(states) as State[]).sort((a,b)=>STATE_NAMES[a].localeCompare(STATE_NAMES[b]));
type LocatorProps = {
  place: string; theme: ResolvedTheme; sites: ReadonlyArray<LocatorSite>;
  openPicker: () => void; changePlace: (key: string)=>void; topic?: string; overview?: boolean; pinsStatus?: string;
};

// Fixed halftone paper. Changing the subject never changes the scene.
export function Locator({place, theme, sites, changePlace, topic, openPicker, overview, pinsStatus}: LocatorProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<ReturnType<typeof mountField> | null>(null);
  const area = localArea(place);
  const [atlas, setAtlas] = useState<Record<string, [string, string[]]>>();
  const [hovered,setHovered] = useState<State>();
  const shape = area && atlas?.[place];
  const nation = place === "US";
  const state = place as State;
  const pins = useMemo(()=>area ? null : plot(sites),[area,sites]);
  const start = useEffectEvent((mount: typeof mountField) => {
    const instance = mount(canvas.current!, canvas.current!, theme);
    const style = getComputedStyle(box.current!);
    instance.setColors({
      canvas: ["--cp-field-paper","--cp-field-slate"].map(k=>style.getPropertyValue(k).trim()),
      ink: ["#5083d5", "#41679f"], accent: ["#1e58ce", "#86bcff"]
    });
    instance.setForm("organic");
    instance.tune({cell: 3, dot: .72, speed: 0, balance: -.26});
    field.current = instance;
  });
  useEffect(() => {
    if (!area || atlas) return;
    let active = true;
    void import("../lib/locators.json").then(module => {
      if (active) setAtlas(module.default as unknown as Record<string, [string, string[]]>);
    }).catch(() => { /* The map link works independently of the locator. */ });
    return ()=>{active=false;};
  }, [area,atlas]);
  useEffect(() => {
    let active = true;
    void import("../styles/manaburn/field.mjs").then(({mountField}) => {
      if (active) start(mountField);
    }).catch(() => { /* The printed CSS pattern and map remain usable. */ });
    return () => {
      active = false;
      field.current?.destroy();
      field.current = null;
    };
  }, []);
  useEffect(() => field.current?.setTheme(theme), [theme]);
  useEffect(() => setHovered(undefined),[place]);

  function touch(e: PointerEvent<HTMLDivElement>) {
    const rect = canvas.current!.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (e.type === "pointerdown") field.current?.poke(x, y);
    else field.current?.pointer(x, y);
  }
  const describe = (key: State)=>pinsStatus ? STATE_NAMES[key] : STATE_NAMES[key]+" · "+listings(pins?.get(key)?.length ?? 0);
  return <div className="locator" ref={box} data-national={nation}
    onPointerMove={touch} onPointerDown={touch} onPointerLeave={() => field.current?.leave()}
    onPointerCancel={() => field.current?.leave()}>
    <canvas ref={canvas} aria-hidden/>
    {nation ? <>
      <svg className="atlas-print" viewBox="0 0 1000 620" role="group" aria-label="Explore a state. Use arrow keys to move between states."
        onPointerLeave={()=>setHovered(undefined)} onBlur={()=>setHovered(undefined)}>
        {codes.map((key,index)=><a key={key} href={"/?impact="+key+(topic?"&topic="+encodeURIComponent(topic):"")}
          aria-label={describe(key)} tabIndex={index===0?0:-1} data-state={key}
          onFocus={()=>setHovered(key)} onPointerEnter={()=>setHovered(key)}
          onClick={e=>{
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            changePlace(key);
          }}
          onKeyDown={e=>{
            const step = ["ArrowRight","ArrowDown"].includes(e.key) ? 1 :
              ["ArrowLeft","ArrowUp"].includes(e.key) ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const id = codes[(index+step+codes.length)%codes.length];
            box.current?.querySelector<SVGAElement>('[data-state="'+id+'"]')?.focus();
          }}>
          <path className="territory" d={states[key].path}/>
        </a>)}
        {codes.map(key=><path key={key} className="pinprint" aria-hidden d={pins?.get(key)?.join("")}/>)}
      </svg>
      {overview ? <div className="front-key">{hovered ? describe(hovered) : sites.length ? number(sites.length)+" sites listed across the US" : "Explore a state"}</div> :
      <button className="map-caption" onClick={openPicker} onPointerEnter={()=>setHovered(undefined)} onFocus={()=>setHovered(undefined)}>
        {hovered ? describe(hovered) : "Explore a state"} <ArrowUpRight size={14}/>
      </button>}
    </> : <a className="place-outline" href={mapUrl(place)} aria-label={"Site map for " + placeName(place)}>
      {shape ? <svg className="atlas-print" viewBox="0 0 210 115" aria-hidden>
        <path className="territory" d={shape[0]}/>
        {shape[1].map((xy,i) => {
          const [cx,cy] = xy.split(" ");
          return <circle key={i} cx={cx} cy={cy} r={shape[1].length > 30 ? 1.55 : 2.7}/>;
        })}
      </svg> : !area && Object.hasOwn(states,state) &&
        <svg className="atlas-print" viewBox={stateFrame(state)} aria-hidden>
          <path className="territory" d={states[state].path}/>
          <path className="pinprint" d={pins?.get(state)?.join("")}/>
        </svg>}
      <span className="map-caption">Site map <ArrowUpRight size={14}/></span>
    </a>}
  </div>;
}
