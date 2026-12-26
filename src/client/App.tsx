import { lazy, Suspense, useState } from "react";
import { Map as MapIcon, Search } from "lucide-react";
import { FeedbackButton } from "./components/Feedback";
import { ThemeControl } from "./components/ThemeControl";
import { WatchNavButton } from "./components/WatchControls";
import { CopyLink, useAppearance } from "./lib/appearance";
import { mapUrl } from "./lib/community";
import { readInitialUrlState } from "./lib/urlState";

const Atlas = lazy(() => import("./components/Atlas").then(m => ({ default: m.Atlas })));
const Community = lazy(() => import("./components/Community").then(m => ({ default: m.Community })));

const initial = readInitialUrlState();
const page = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
const communityPage = page.has("impact") || [...page.keys()].every(k => k === "theme" || k === "topic" || k === "watches" || k === "follow" || k.startsWith("utm_"));

function RouteFallback() {
  return <main className="loading" role="status">
    <img width="32" alt="" src="/mark.svg"/>Cloudpost
    <p>Loading…</p>
  </main>;
}

export function App() {
  if (!communityPage) {
    return <Suspense fallback={<RouteFallback/>}>
      <Atlas initial={initial} />
    </Suspense>;
  }
  return <Overview />;
}

function Overview() {
  const [mode, setMode] = useState(initial.theme);
  const theme = useAppearance(mode);
  return <Suspense fallback={<RouteFallback/>}>
    <Community theme={theme} header={(place, open, about, home) => <header className="front-mast" data-home={home}>
      <div>
        <a className="wordmark" href="/" title="Cloudpost home">
          <img alt="" src={theme === "light" ? "/mark.svg" : "/mark-dark.svg"} width="44" height="37" />Cloudpost
        </a>
        <nav aria-label="Main">
          {!home && <button onClick={open} aria-label="Find a place"><Search aria-hidden size={17}/><span>Find a place</span></button>}
          <a href={mapUrl(place)}><MapIcon aria-hidden size={17}/>Site map</a>
          <WatchNavButton/>
          <button onClick={about}>About</button>
          <FeedbackButton/>
          {!home && <CopyLink/>}
          <ThemeControl mode={mode} resolved={theme} onChange={setMode}/>
        </nav>
      </div>
    </header>}/>
  </Suspense>;
}
