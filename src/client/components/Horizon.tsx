import { memo, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Pause, Play } from "lucide-react";
import "../styles/horizon.css";

// An imaginary river valley. Each layer uses the same few inks, with dots and
// hatching to mix the intermediate shades. Keep the town visible in the
// central crop on small screens. One path per stand of trees or set of ripples.
function marks(n: number, draw: (i: number) => string) {
  return Array.from({length:n}, (_,i)=>draw(i)).join("");
}
function grain(i: number) {
  const a = Math.sin(i*713.31+19.52)*7352.21;
  return a - Math.floor(a);
}
function pines(x: number, y: number, dx: number, dy: number, n: number, size: number) {
  return marks(n,i=>{
    const t = i / n;
    const left = Math.round(x+dx*t);
    const bottom = Math.round(y+dy*t);
    const h = Math.round((.27+.73*grain(i+x))*size);
    const w = Math.round(h*.21);
    const edge = (s: number, k: number) =>
      Math.round(left+s*w*k) + " " + Math.round(bottom-h+h*k);
    return "M"+left+" "+(bottom-h)+"L"+edge(1,.45)+" "+edge(.5,.39)+" "+edge(1,.72)+" "+
      edge(.64,.66)+" "+edge(1,1)+" "+edge(-1,1)+" "+edge(-.56,.64)+" "+edge(-1,.72)+" "+
      edge(-.52,.39)+" "+edge(-1,.45)+"Z";
  });
}

function Village() {
  return <>
    {/* The water tower stands behind the main street. */}
    <g transform="translate(515 138)" stroke="var(--hz-blue)" strokeWidth="2">
      <path d="M-17 107L-11 42M17 107L11 42M0 49V108M-13 65H13" fill="none"/>
      <path d="M-11 46L13 65 -16 91M11 46L-13 65 16 91M0 0V-7" fill="none" strokeWidth="1.1"/>
      <path d="M-22 11 0 0 22 11V35Q0 63 -22 35Z" fill="var(--hz-blue)"/>
      <path d="M0 1 22 11H7Z M3 14H21V35Q17 41 5 45L11 35V14Z" stroke="none" fill="var(--hz-paper)"/>
      <path d="M-21 14H9V35H-21Z" fill="url(#hz-screen)" stroke="none"/>
      <path d="M-25 33H25M-25 34V27H25V34" fill="none" strokeWidth="1.4"/>
      <circle cx="0" cy="-7" r="1.7" fill="var(--hz-light)" stroke="none"/>
    </g>
    {[ [276,250,1.1],[325,242,1.22],[380,252,1.46],[445,243,1],[491,248,.92],
      [536,251,1.1],[593,250,.91],[631,252,.8] ].map(([x,y,s])=>
      <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
        <use href="#hz-house"/>
        {x===380 && <path d="M-6 -20V-45L0 -63 6 -45V-20" fill="var(--hz-blue)"/>}
      </g>
    )}
    <path d={pines(216,280,417,-17,43,37)} fill="var(--hz-deep)"/>
    <g transform="translate(396 216)">
      <path d="M0 43V0L17 -30 39 1V43" fill="var(--hz-paper)"/>
      <path d="M-3 0 17 -32 45 -32 67 0V43H35V0L17 -26 0 1Z" fill="var(--hz-ink)"/>
      <path d="M9 12h5v9H9zm12 0h5v9h-5zm-8 19h8v12h-8z" fill="var(--hz-blue)"/>
      <path d="M42 12h5v9h-5zm13 0h5v9h-5z" fill="var(--hz-light)"/>
    </g>
  </>;
}

function Campus() {
  return <g transform="translate(956 201)">
    <path d="M36 12V-22H287V23Z" fill="var(--hz-blue)"/>
    <path d="M42 -22H227V4H42Z" fill="url(#hz-slats)"/>
    <path d="M36 -22H287M61 -8H198" fill="none" stroke="var(--hz-paper)" strokeWidth="2"/>
    <path d="M0 0H248L300 -9 330 -4V61H0Z" fill="var(--hz-paper)"/>
    <path d="M247 1 300 -9 331 -5V62H247Z" fill="var(--hz-deep)"/>
    <path d="M-2 0H248V7H-2Z M4 10H240V17H4Z M0 32H247V55H0Z" fill="var(--hz-blue)"/>
    <path d="M1 10H241V17H1Z" fill="url(#hz-glass)"/>
    {Array.from({length:7},(_,i)=><g key={i} transform={`translate(${7+i*34} 0)`}>
      <path d="M0 0V-9H5V-14H22V-9H27V0" fill="var(--hz-deep)"/>
      <path d="M2 -7H24M2 -4H24" stroke="var(--hz-sky)" strokeWidth="1.2"/>
      <rect width="26" y="25" height="32" fill="var(--hz-blue)"/>
      <rect width="21" x="2" y="29" height="24" fill="url(#hz-slats)"/>
      <path d="M-3 0V52" stroke="var(--hz-blue)" strokeWidth="1.4"/>
      <rect width="3" x="28" y="22" height="3" fill="var(--hz-light)"/>
    </g>)}
    <path d="M-36 23H37V53H-36Z" fill="var(--hz-paper)"/>
    <path d="M-40 21H36V25H-40Z M-35 30H26V50H-35Z" fill="var(--hz-deep)"/>
    <path d="M-30 33H-15V41H-30Z M-13 33H5V41H-13Z" fill="var(--hz-light)"/>
    <path d="M259 2V51M273 0V50M287 -3V49M301 -4V49" stroke="var(--hz-steel)" strokeWidth="2"/>
  </g>;
}

// All motion is isolated in the engraving. It can pause without hiding
// content or changing the selection anywhere else on the page.
const Engraving = memo(function Engraving(){
  return <svg className="horizon-print" aria-hidden="true" viewBox="0 0 1600 388" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="hz-air" x2="0" y2="1">
        <stop stopColor="var(--hz-sky)"/>
        <stop offset=".54" stopColor="var(--hz-dawn)"/>
      </linearGradient>
      <linearGradient id="hz-mist" x2="0" y2="1">
        <stop stopColor="var(--hz-steel)"/>
        <stop offset=".95" stopColor="var(--hz-dawn)"/>
      </linearGradient>
      <linearGradient id="hz-flow" x2="0" y2="1">
        <stop stopColor="var(--hz-dawn)"/>
        <stop offset="1" stopColor="var(--hz-water)"/>
      </linearGradient>
      <pattern id="hz-screen" width="5" height="5" patternUnits="userSpaceOnUse">
        <path d="M0 0H1.9V1.9H0ZM2.5 2.5H4.4V4.4H2.5Z" fill="var(--hz-paper)"/>
      </pattern>
      <pattern id="hz-dots" width="6" height="6" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="1" fill="var(--hz-blue)"/>
        <circle cx="4.5" cy="4.5" r="1" fill="var(--hz-blue)"/>
      </pattern>
      <pattern id="hz-stripe" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M-1 1 1 -1M-1 7 7 -1M5 7 7 5" fill="none" stroke="var(--hz-deep)" strokeWidth="1.7"/>
      </pattern>
      <pattern id="hz-glass" width="12" height="8" patternUnits="userSpaceOnUse">
        <rect width="10" height="8" fill="var(--hz-deep)"/>
      </pattern>
      <pattern id="hz-slats" width="4" height="4" patternUnits="userSpaceOnUse">
        <rect width="4" height="3" fill="var(--hz-deep)"/>
      </pattern>
      <pattern id="hz-sleeper" width="24" height="10" patternUnits="userSpaceOnUse">
        <path d="M0 0 12 10 24 0" stroke="var(--hz-ink)" strokeWidth="2" fill="none"/>
      </pattern>
      <path id="hz-cloud" d="M0 0Q4 -6 32 -7Q39 -21 61 -20C66 -44 91 -48 109 -42C125 -84 186 -76 195 -36C219 -39 236 -27 237 -16Q264 -17 270 -7L320 -3 298 0Z"/>
      <g id="hz-house">
        <path fill="var(--hz-blue)" d="M-5 -18 9 -32H35L48 -18V0H0V-18Z"/>
        <path fill="var(--hz-paper)" d="M0 -18 10 -29 21 -18V0H0Z"/>
        <path fill="var(--hz-ink)" d="M3 -14H7V-7H3ZM11 -14H16V0H11Z M21 -31V-39H26V-30Z"/>
        <path fill="var(--hz-light)" d="M27 -14H31V-8H27ZM36 -14H40V-8H36Z"/>
      </g>
      <g id="hz-tower" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round">
        <path d="M-44 0 -19 -69 -8 -136 -6 -224 0 -248 6 -224 8 -136 19 -69 44 0M-26 -48H26M-18 -76H18M-8 -143H8"/>
        <path d="M-42 0 26 -48 -18 -76 13 -105 -8 -143 7 -164 -7 -183 6 -203 -6 -224M42 0 -26 -48 18 -76 -13 -105 8 -143 -7 -164 7 -183 -6 -203 6 -224" strokeWidth="1.6"/>
        <path d="M-7 -224 -42 -210H42L7 -224M-7 -190 -49 -176H49L7 -190M-9 -155 -57 -140H57L9 -155"/>
        <path d="M-38 -209V-198 M38 -209V-198M-45 -175V-164 M45 -175V-164 M-53 -139V-128M53 -139V-128" strokeDasharray="2 1" strokeWidth="4"/>
      </g>
      <path id="hz-ridges" d="M0 83 79 70 167 105 252 112 322 98 392 130 444 125 484 147 567 128 605 140 654 133 694 147 743 155 788 165 885 145 947 152 1020 121 1059 134 1143 95 1186 107 1240 85 1309 102 1338 90 1442 109 1532 62 1600 77V223H0Z"/>
      <path id="hz-current" d="M786 195Q686 209 774 216C972 230 857 259 763 268S610 296 753 306Q912 319 951 340Q995 364 867 402H631Q919 353 699 327C469 311 575 275 722 261S903 229 758 220Q676 208 786 195Z"/>
      <clipPath id="hz-waterline"><use href="#hz-current"/></clipPath>
      <path id="hz-east" d="M858 249Q1042 232 1098 247T1309 226L1600 180V388H952L1027 355 1040 337 997 323 820 300 784 290 862 283 1008 274 1046 267Z"/>
      <path id="hz-west" d="M0 178L186 218 362 251 608 246 686 252 701 259 533 277 491 286 508 300 661 339 675 349 465 388H0Z"/>
      <path id="hz-finch" d="M-9 -4Q-3 -5 0 0Q4 -5 10 -3" fill="none" stroke="var(--hz-deep)" strokeWidth="2.1" strokeLinecap="round"/>
    </defs>
    <path fill="url(#hz-air)" d="M0 0H1600V223H0Z"/>
    <g className="hz-night" fill="var(--hz-light)">
      <path d={marks(61,i=>"M"+Math.round(grain(i+1)*1600)+" "+Math.round(grain(i+182)*145)+"h1.8v1.8h-1.8z")}/>
      <path d="M535 37l1 6 5 1-5 1-1 6-1-6-6-1 6-1Z M957 85l1 4 5 1-5 1-1 4-1-4-5-1 5-1Z"/>
    </g>
    <circle cx="770" cy="130" r="100" fill="url(#hz-screen)" opacity=".53"/>
    <circle cx="770" cy="130" r="68" fill="var(--hz-light)"/>
    <circle className="hz-night" cx="742" cy="115" r="65" fill="var(--hz-eclipse)"/>
    <g className="hz-clouds" fill="var(--hz-cloud)">
      <use href="#hz-cloud" transform="translate(80 79) scale(.72)"/>
      <use href="#hz-cloud" transform="translate(319 118) scale(1.27 1.38)"/>
      <use href="#hz-cloud" transform="translate(650 112) scale(.38 .27)"/>
      <use href="#hz-cloud" transform="translate(806 123) scale(.71 .62)"/>
      <use href="#hz-cloud" transform="translate(958 96) scale(1.5 1.2)"/>
      <use href="#hz-cloud" transform="translate(1442 58) scale(.68 .67)"/>
      <path d="M234 119H546L576 104 625 100 630 89 649 98 672 99 704 112H794L701 117H681L646 124H516L428 127ZM850 113 960 103H1163L1184 98H1441L1266 109H1218L1204 116Z" fill="url(#hz-dots)" opacity=".46"/>
    </g>
    <g className="hz-flock">
      <use href="#hz-finch" transform="translate(601 50) scale(1.08)"/>
      <use href="#hz-finch" transform="translate(633 71) scale(.7)"/>
      <use href="#hz-finch" transform="translate(660 55) scale(.8)"/>
      <use href="#hz-finch" transform="translate(687 83) scale(.53)"/>
    </g>
    <use href="#hz-ridges" fill="url(#hz-mist)"/>
    <use href="#hz-ridges" fill="url(#hz-dots)" opacity=".42"/>
    <path d="M0 147 106 106 189 131 278 120 366 140 450 158 509 151 566 165 645 159 724 181 800 185 919 156 968 158 1006 143 1050 148 1170 127 1223 135 1287 121 1327 127 1490 100 1600 121V237H0Z" fill="var(--hz-steel)"/>
    <path d="M0 158L227 142 322 152 433 182 561 174 692 191H794L934 177 1056 153 1211 154 1399 123 1600 118V223H0Z" fill="url(#hz-screen)" opacity=".6"/>
    <path d="M0 152 212 180 313 156 443 193 562 176 654 198 729 195H837L885 188 945 191 1081 156 1268 162 1485 109 1600 137V388H0Z" fill="var(--hz-water)"/>
    <path d={pines(290,209,435,0,160,18)+pines(865,201,517,-33,144,21)} fill="var(--hz-blue)" opacity=".72"/>
    <path d="M0 198L235 204 400 189 690 213 709 220 595 224H0ZM875 214L1114 183 1357 151 1600 142V216Z" fill="var(--hz-steel)"/>
    <path d="M0 221Q615 227 757 236L602 264H0ZM856 224 1370 170 1600 149V276H972Z" fill="var(--hz-blue)"/>
    <path d="M0 220H1600V388H0Z" fill="url(#hz-stripe)" opacity=".3"/>
    <use href="#hz-current" fill="url(#hz-flow)"/>
    <g clipPath="url(#hz-waterline)" fill="none" strokeWidth="2">
      <path d={marks(270,i=>"M"+Math.floor(513+grain(i+84)*462)+" "+Math.floor(202+grain(i)*186)+"h"+(5+i%30))} stroke="var(--hz-paper)" opacity=".7"/>
      <path className="hz-glints" d={marks(65,i=>"M"+Math.floor(721+grain(i)*62)+" "+(197+3*i)+"h"+(12+i%35))} stroke="var(--hz-light)" strokeWidth="3"/>
      <path d="M589 298q42 19 123 19M824 312q213 22 95 61M639 282l-45 6M665 265l79 -3M766 349h35M819 353h93M755 379h73M638 370h126" stroke="var(--hz-blue)" opacity=".47"/>
    </g>
    <g fill="var(--hz-ink)">
      <path d="M600 233H989V237H600ZM638 246H913V248H638Z"/>
      <path d="M638 237H912V246H638Z" fill="url(#hz-sleeper)"/>
      { [674,746,818,890].map(x=><path key={x} d={`M${x} 246l4 5-1 15h9l-1 -15 4 -5Z`}/>) }
    </g>
    <g className="hz-local">
      <path d="M0 232V219H143Q161 219 172 232Z" fill="var(--hz-paper)"/>
      <path d="M0 232H172M0 220H151" stroke="var(--hz-ink)" strokeWidth="2"/>
      <path d="M1 223H159L164 228H1Z" fill="var(--hz-blue)"/>
      <path d="M6 224H154" stroke="var(--hz-light)" strokeWidth="2.7" strokeDasharray="6 2"/>
      <path d="M43 220V232M87 220V232M131 220V232" stroke="var(--hz-ink)" strokeWidth="2.8"/>
    </g>
    <path d={pines(0,252,640,-6,133,49)+pines(914,247,686,6,114,47)} fill="var(--hz-blue)"/>
    <g fill="none" color="var(--hz-blue)">
      <use href="#hz-tower" transform="translate(1005 211) scale(.39)"/>
      <use href="#hz-tower" transform="translate(1169 220) scale(.58)"/>
      <path d="M809 174Q955 197 990 134Q1064 161 1147 105Q1301 152 1404 72M817 185Q933 193 1020 134Q1095 164 1191 105Q1260 148 1476 72" stroke="currentColor" strokeWidth="1.3"/>
    </g>
    <Campus/>
    <Village/>
    <use href="#hz-west" fill="var(--hz-deep)"/>
    <use href="#hz-east" fill="var(--hz-blue)"/>
    <use href="#hz-west" fill="url(#hz-screen)" opacity=".28"/>
    <use href="#hz-east" fill="url(#hz-stripe)" opacity=".8"/>
    <path d="M810 289Q1148 282 1365 315M236 321 426 280 543 273M1024 279L1289 264" stroke="var(--hz-paper)" strokeWidth="2" fill="none" opacity=".66"/>
    <path d={pines(0,297,357,-13,58,86)+pines(344,305,229,-33,36,36)+pines(923,275,384,-7,55,35)+pines(1271,271,340,4,53,79)} fill="var(--hz-deep)"/>
    <g color="var(--hz-ink)">
      <use href="#hz-tower" transform="translate(170 289) scale(1.09)"/>
      <use href="#hz-tower" transform="translate(1440 297) scale(1.14)"/>
      <g stroke="currentColor" strokeWidth="2" fill="none">
        <path d="M-24 36Q61 88 129 73Q252 187 461 153M-24 83Q71 123 121 110Q290 200 464 174M-24 123Q54 159 112 149Q333 227 459 189"/>
        <path d="M-28 26Q128 119 212 73Q342 177 482 153M-20 82Q89 141 219 110Q371 194 485 173M-20 121Q65 177 228 149Q359 216 488 189"/>
        <path d="M1397 72Q1537 116 1631 18M1389 110Q1534 156 1631 61M1380 151Q1551 188 1631 110"/>
        <path d="M1483 72Q1560 117 1631 36M1491 110Q1557 155 1631 91M1500 151Q1558 195 1631 138"/>
      </g>
      <use href="#hz-tower" transform="translate(472 242) scale(.45)"/>
    </g>
    <path fill="var(--hz-deep)" d="M0 260L85 259 365 323 518 321 566 336 632 347 569 364 303 388H0ZM1600 233L1353 283 1116 301 945 305 1002 320 1164 342 924 388H1600Z"/>
    <path fill="url(#hz-dots)" d="M0 285L330 310 458 356 529 387H0ZM992 310L1237 307 1600 256V388H1321Z"/>
    <path fill="var(--hz-ink)" d={pines(-3,349,628,78,76,120)+pines(932,421,673,-74,93,145)}/>
    <path fill="var(--hz-ink)" d="M0 320L254 348 610 388H0ZM1600 301L1225 368 939 388H1600Z"/>
    <path fill="var(--hz-ink)" d={pines(14,385,243,20,13,210)+pines(1390,407,222,-27,15,203)}/>
  </svg>;
});

export function Horizon({openPicker,about}: {openPicker:()=>void;about:()=>void}) {
  const footer = useRef<HTMLElement>(null);
  const [active, setActive] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!footer.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setActive(entry.isIntersecting));
    observer.observe(footer.current);
    return () => observer.disconnect();
  }, []);
  return <footer className="horizon" ref={footer} data-animate={active && !paused}>
    <div className="horizon-colophon">
      <a href="/" className="horizon-home" aria-label="Cloudpost home">Cloudpost</a>
      <nav aria-label="Footer">
        <button onClick={openPicker} aria-haspopup="dialog">Find a county</button>
        <a href="/?map=1" aria-label="Explore the site map">Site map <ArrowUpRight aria-hidden size={15}/></a>
        <button onClick={about} aria-haspopup="dialog" aria-label="About Cloudpost">About</button>
      </nav>
      <button className="horizon-motion" aria-label={paused?"Play landscape animation":"Pause landscape animation"}
        title={paused?"Play landscape animation":"Pause landscape animation"} onClick={()=>setPaused(!paused)}>
        {paused?<Play aria-hidden size={16}/>:<Pause aria-hidden size={16}/>}
      </button>
    </div>
    <Engraving/>
  </footer>;
}
