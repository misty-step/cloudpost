import { useCallback, useEffect, useState } from "react";
import { readInitialUrlState } from "./urlState";

function readRoute(action: "initial" | "visit" | "replace" | "back", entry: number) {
  const params = new URLSearchParams(location.search);
  const community = params.has("impact") || [...params.keys()].every(k =>
    ["theme", "topic", "watches", "follow"].includes(k) || k.startsWith("utm_"));
  return {
    params,
    atlas: community ? null : readInitialUrlState(),
    scroll: history.state?.scroll as number | undefined,
    action, entry,
  };
}

export function useRoute() {
  const [route, setRoute] = useState(() => readRoute("initial", 0));
  const navigate = useCallback((params: URLSearchParams, push = true) => {
    const url = params.size ? "/?" + params : "/";
    if (push) {
      const pane = document.querySelector(".community, .directory .results");
      history.replaceState({
        ...history.state,
        scroll: pane?.scrollTop,
        rows: pane?.matches(".results") ? pane.querySelectorAll(".site-row").length : undefined,
      }, "");
      history.pushState(null, "", url);
    } else {
      // Community filters and periods edit the current entry in place.
      history.replaceState(null, "", url);
    }
    setRoute(previous => readRoute(push ? "visit" : "replace", previous.entry + 1));
  }, []);

  useEffect(() => {
    const back = () => setRoute(previous => readRoute("back", previous.entry + 1));
    const follow = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
          event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest('a[href="/"], a[href^="/?"]');
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hash || link.hasAttribute("download")) return;
      event.preventDefault();
      link.closest("dialog")?.close();
      navigate(new URLSearchParams(link.search));
    };
    document.addEventListener("click", follow);
    window.addEventListener("popstate", back);
    return () => {
      document.removeEventListener("click", follow);
      window.removeEventListener("popstate", back);
    };
  }, [navigate]);
  return { ...route, navigate };
}
