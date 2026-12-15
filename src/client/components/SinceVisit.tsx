import { useEffect, useState } from "react";
import { History } from "lucide-react";
import type { ImpactResponse, FacilityIndexItem } from "@shared/types";
import { changesSinceVisit, type VisitHistory } from "../lib/changes";
import { topics } from "../lib/community";
import "../styles/sinceVisit.css";

const history: VisitHistory = new Map();
const labels = {...topics, noise:"Noise"};

export function SinceVisit({data, place, sites, openTopic}: {
  data: ImpactResponse; place: string; sites: FacilityIndexItem[]; openTopic:(topic:string)=>void;
}) {
  const [notice, setNotice] = useState<{place:string; topics:(keyof typeof labels)[]}>();
  useEffect(()=>{
    try {
      setNotice({place, topics:changesSinceVisit(window.localStorage, history, place, data, sites)});
    } catch {
      // Storage can be disabled, full or unavailable in private browsing.
      setNotice(undefined);
    }
  }, [place,data,sites]);
  if (notice?.place !== place || !notice.topics.length) return null;
  return <aside className="since-visit" aria-label="Updates since your last visit">
    <span><History size={17} aria-hidden/>Updated since your last visit</span>
    {notice.topics.map(t=><button key={t} onClick={()=>openTopic(t)}>{labels[t]}</button>)}
  </aside>;
}
