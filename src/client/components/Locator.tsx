import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import { localArea, placeName } from "@shared/query";
import type { ResolvedTheme } from "../lib/types";
import type { Form, mountField } from "../styles/manaburn/field.mjs";
import { mapUrl } from "../lib/community";

function printFor(topic: string): Form {
  switch (topic) {
    case "water": case "water-price": return "currents";
    case "electricity": case "electricity-price": return "caustics";
    case "noise": return "orbits";
    default: return "dunes";
  }
}

// Only the outline and pins encode data. The surrounding field is decorative.
export function Locator({place, topic, theme}: {place: string; topic: string; theme: ResolvedTheme}) {
  const box = useRef<HTMLAnchorElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<ReturnType<typeof mountField> | null>(null);
  const area = localArea(place);
  const [atlas, setAtlas] = useState<Record<string, [string, string[]]>>();
  const shape = area && atlas?.[place];
  const form = printFor(topic);
  const stateMap = place;

  const start = useEffectEvent((mount: typeof mountField) => {
    const instance = mount(box.current!, canvas.current!, theme);
    instance.setForm(form);
    // A still print at rest. Motion is limited to direct interaction.
    instance.tune({cell: 3, dot: .78, speed: 0, balance: -.65});
    field.current = instance;
  });
  useEffect(() => {
    let active = true;
    void import("../lib/locators.json").then(module => {
      if (active) setAtlas(module.default as unknown as Record<string, [string, string[]]>);
    }).catch(() => { /* The map link works independently of the locator. */ });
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
  useEffect(() => {
    if (box.current) field.current?.setForm(form, [0, box.current.clientHeight]);
  }, [form]);

  function touch(e: PointerEvent<HTMLAnchorElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (e.type === "pointerdown") field.current?.poke(x, y);
    else field.current?.pointer(x, y);
  }
  return <a className="locator" ref={box} href={mapUrl(stateMap)} aria-label={"Site map for " + placeName(stateMap)}
    onPointerMove={touch} onPointerDown={touch} onPointerLeave={() => field.current?.leave()}
    onPointerCancel={() => field.current?.leave()}>
    <canvas ref={canvas} aria-hidden/>
    {shape && <svg viewBox="0 0 210 115" aria-hidden>
      <path d={shape[0]}/>
      {shape[1].map((xy,i) => {
        const [cx,cy] = xy.split(" ");
        return <circle key={i} cx={cx} cy={cy} r={shape[1].length > 30 ? 1.45 : 2.7}/>;
      })}
    </svg>}
  </a>;
}
