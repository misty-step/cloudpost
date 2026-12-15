import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Info, Map as MapIcon, Pause, Play, Search } from "lucide-react";
import type { ResolvedTheme } from "../lib/types";
import "../styles/horizon.css";

// Nano Banana 3 paired prints of an imagined Blue Ridge overlook. The cobalt
// palette and ordered dither are baked into the AVIFs. The only moving marks
// are the swifts, a few stars and the reflection on the river.
function Overlook({theme}: {theme: ResolvedTheme}) {
  const print = "/art/overlook-" + (theme === "dark" ? "night" : "day");
  return <div className="horizon-print" aria-hidden="true">
    <picture>
      <source media="(max-width: 720px)" srcSet={print + "-narrow.avif"} width="1080" height="514"/>
      <img className="mb-footer-art" src={print + ".avif"} width="2400" height="984" alt=""
        loading="lazy" decoding="async" fetchPriority="low"/>
    </picture>
    <svg viewBox="0 0 1220 500" preserveAspectRatio="none">
      {theme === "dark" ?
        <g className="horizon-stars" fill="#fff0cb">
          <circle cx="382" cy="12" r="1.2"/><circle cx="736" cy="49" r="1.5"/>
          <circle cx="164" cy="15" r="1"/><circle cx="902" cy="72" r="1"/>
        </g> :
        <g className="horizon-swifts" fill="#142941">
          <path d="M720 91q5 -1 8 3q3 -4 8 -4q-4 1 -8 7q-4 -5 -8 -6"/>
          <path d="M682 102q4 0 7 3q3 -4 7 -4q-4 2 -7 6q-3 -4 -7 -5"/>
          <path d="M700 81q4 0 6 2q2 -2 6 -3q-3 1 -6 5q-3 -3 -6 -4"/>
        </g>}
      <g className="horizon-current" stroke="#fff6d9" strokeWidth="1.4" strokeLinecap="round">
        <path d="M564 346h15m7 0h3m8 -8h10m-29 15h18m-3 5h6"/>
        <path d="M519 385h14m-29 6h21m-39 7h14m8 0h10"/>
      </g>
    </svg>
  </div>;
}

export function Horizon({openPicker, about, theme}: {
  openPicker: () => void; about: () => void; theme: ResolvedTheme;
}) {
  const footer = useRef<HTMLElement>(null);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!footer.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setActive(entry.isIntersecting));
    observer.observe(footer.current);
    return () => observer.disconnect();
  }, []);
  const label = paused ? "Play landscape animation" : "Pause landscape animation";
  return <footer id="footer" className="horizon mb-footer-illustrated" ref={footer} data-animate={active && !paused}>
    <div className="horizon-colophon">
      <a href="/" className="horizon-home" aria-label="Cloudpost home">Cloudpost</a>
      <nav aria-label="Footer">
        <button onClick={openPicker} aria-haspopup="dialog"><Search aria-hidden size={17}/> Find a county</button>
        <a href="/?map=1" aria-label="Explore the site map"><MapIcon aria-hidden size={17}/> Site map <ArrowUpRight aria-hidden size={14}/></a>
        <button onClick={about} aria-haspopup="dialog" aria-label="About Cloudpost"><Info aria-hidden size={17}/> About</button>
      </nav>
      <button className="horizon-motion" aria-label={label} title={label} onClick={()=>setPaused(!paused)}>
        {paused ? <Play aria-hidden size={16}/> : <Pause aria-hidden size={16}/>}
      </button>
    </div>
    <Overlook theme={theme}/>
  </footer>;
}
