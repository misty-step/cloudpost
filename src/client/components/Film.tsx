import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, Link, MapPin, Play, RotateCcw, Search, X } from "lucide-react";
import "../styles/film.css";

const title = "The cloud has an address";
const shareUrl = new URL("/#film", location.origin).href;
const cuts = {
  wide: { src: "/film/cloudpost.mp4", poster: "/film/cover.jpg" },
  tall: { src: "/film/cloudpost-mobile.mp4", poster: "/film/portrait.jpg" },
};

function Transcript() {
  return <div className="film-notes" tabIndex={0}>
    <h2>Film transcript</h2>
    <p>Instrumental music plays as a pin lights up over a valley. The cloud has an address. When a data center moves in, what changes?</p>
    <p>Cloudpost maps 2,265 sites across the United States. A reader searches for Loudoun County, Virginia.</p>
    <p>In fiscal 2025, nearly $1 in $4 of Loudoun County’s general fund revenue came from taxing data center computers. That’s $24.62 of every $100.</p>
    <p>In 2025, data centers in Loudoun Water’s central service area used an average of 4.6 million gallons a day. Of that, 2 million gallons were reclaimed water and 2.6 million were drinking water.</p>
    <p>Follow the evidence. The reader opens the utility citation. The service area differs from the county, and these totals cover multiple sites.</p>
    <p>What’s happening near you? The valley is now in daylight. Cloudpost.mistystep.io.</p>
  </div>;
}

export function Film({ openPicker }: { openPicker: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [cut, setCut] = useState<keyof typeof cuts>("wide");
  const [state, setState] = useState<"idle"|"ready"|"playing"|"ended"|"error">("idle");
  const [notes, setNotes] = useState(false);
  const [share, setShare] = useState<"idle"|"copied"|"manual">("idle");

  function play(which = cut) {
    const player = video.current!;
    setState("playing");
    if (!player.getAttribute("src")) player.src = cuts[which].src;
    if (player.ended) player.currentTime = 0;
    void player.play().catch(error => {
      if (error.name === "NotAllowedError") setState("ready");
      else if (error.name !== "AbortError") setState("error");
    });
  }

  function open(start: boolean) {
    const which = matchMedia("(max-aspect-ratio: 4/5)").matches ? "tall" : "wide";
    setCut(which);
    dialog.current!.showModal();
    if (start) play(which);
    else setState("ready");
  }

  useEffect(() => {
    function followLink() {
      if (location.hash === "#film" && !dialog.current?.open) open(false);
    }
    followLink();
    window.addEventListener("hashchange", followLink);
    return () => window.removeEventListener("hashchange", followLink);
  }, []);

  function close() {
    const player = video.current!;
    player.pause();
    player.removeAttribute("src");
    player.load();
    dialog.current?.close();
    setNotes(false);
    setState("idle");
    setShare("idle");
    if (location.hash === "#film") history.replaceState(history.state, "", location.pathname + location.search);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShare("copied");
    } catch { setShare("manual"); }
  }

  return <>
    <button className="film-teaser" onClick={()=>open(true)} aria-haspopup="dialog"
      aria-label="Watch the film, The cloud has an address, 36 seconds">
      <span className="film-print" aria-hidden="true">
        <img src="/art/overlook-night-narrow.avif" width="1080" height="514" alt=""/>
        <MapPin className="film-beacon" size={21} strokeWidth={1.65}/>
      </span>
      <Play className="film-icon" aria-hidden size={22} fill="currentColor"/>
      <span><span className="film-name">The cloud <i>has an address.</i></span>
        <span className="film-duration">Watch the film <span>0:36</span></span>
      </span>
    </button>
    <dialog className="film" ref={dialog} data-cut={cut} aria-label={title}
      onCancel={e=>{e.preventDefault();close();}}
      onClick={e=>{if(e.target===e.currentTarget) close();}}>
      <div>
        <div className="film-bar">
          <button type="button" onClick={()=>{video.current?.pause();setNotes(!notes);}}
            aria-expanded={notes} aria-controls="film-text">
            {notes?"Back to film":"Transcript"} <ChevronDown size={15}/>
          </button>
          <button className="film-copy" onClick={copy} aria-label="Copy film link">
            {share==="copied"?<><Check size={17}/>Copied</>:<><Link size={16}/>Share film</>}
          </button>
          <button className="icon" onClick={close} aria-label="Close film"><X size={21}/></button>
        </div>
        {share==="manual" && <input aria-label="Film link" value={shareUrl} readOnly onFocus={e=>e.target.select()}/>}
        <div className="film-stage">
          <video ref={video} hidden={notes || state!=="playing"} controls playsInline preload="none"
            aria-label={title} onEnded={()=>setState("ended")} onError={()=>setState("error")}/>
          {state==="ready" && !notes && <button className="film-play" onClick={()=>play()} aria-label="Play film">
            <img src={cuts[cut].poster} alt=""/><Play size={30} fill="currentColor"/>
          </button>}
          {(state==="ended" || state==="error") && !notes && <div className="film-finish">
            <h2>{state==="error"?"The film couldn’t load.":"What’s happening near you?"}</h2>
            <button onClick={()=>{close();openPicker();}}><Search size={18}/>Find your county</button>
            {state==="ended" ? <button onClick={()=>play()}><RotateCcw size={17}/>Replay</button> :
              <a href={cuts[cut].src}>Open video directly <ArrowRight size={17}/></a>}
          </div>}
          <div id="film-text" hidden={!notes}>{notes && <Transcript/>}</div>
        </div>
        <div className="film-links">
          <a href="/?impact=loudoun">Loudoun County <ArrowRight size={15}/></a>
          {(notes || (state!=="ended" && state!=="error")) && <button onClick={()=>{close();openPicker();}}><Search size={17}/>Find your county</button>}
        </div>
      </div>
    </dialog>
  </>;
}
