import { lazy, Suspense, useEffect, useState } from "react";
import { Map as MapIcon, Search } from "lucide-react";
import { FeedbackButton } from "./components/Feedback";
import { ThemeControl } from "./components/ThemeControl";
import { WatchNavButton } from "./components/WatchControls";
import { CopyLink, useAppearance } from "./lib/appearance";
import { mapUrl } from "./lib/community";
import { useRoute } from "./lib/navigation";
import { fetchFacilitiesIndex } from "./lib/api";
import { readInitialUrlState, type ParsedUrlState } from "./lib/urlState";

const Community = lazy(() => import("./components/Community").then(m => ({ default: m.Community })));

function RouteFallback() {
  return <main className="loading" role="status">
    <img width="32" alt="" src="/mark.svg"/>Cloudpost
    <p>Loading…</p>
  </main>;
}

export function App() {
  const route = useRoute();
  if (route.atlas) return <AtlasRoute key={route.entry} initial={route.atlas} />;
  return <Overview route={route} />;
}

function AtlasRoute({ initial }: { initial: ParsedUrlState }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [workspace, setWorkspace] = useState<React.ReactElement>();

  useEffect(() => {
    document.title = "Site map · Cloudpost";
    const controller = new AbortController();
    const { signal } = controller;
    // Start all three transfers on entry. The directory can open while
    // MapLibre is still downloading, with its own Suspense boundary.
    const index = fetchFacilitiesIndex(signal);
    void import("./components/MapCanvas").catch(() => {});
    Promise.all([import("./components/Atlas"), index])
      .then(([{ Atlas }, data]) => {
        if (!signal.aborted) setWorkspace(<Atlas initial={initial} data={data} />);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt, initial]);

  return workspace ?? <main className="loading" role="status">
    <img width="32" alt="" src="/mark.svg"/>Cloudpost
    {failed
      ? <><p>Couldn’t load the site index.</p><button className="pill primary" onClick={() => {
        setFailed(false);
        setAttempt(n => n + 1);
      }}>Try again</button><FeedbackButton/></>
      : <p>Loading the atlas…</p>}
  </main>;
}

function Overview({route}: {route: ReturnType<typeof useRoute>}) {
  const [mode, setMode] = useState(() => readInitialUrlState().theme);
  const theme = useAppearance(mode);
  return <Suspense fallback={<RouteFallback/>}>
    <Community route={route} theme={theme} header={(place, open, about, home) => <header className="front-mast" data-home={home}>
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
