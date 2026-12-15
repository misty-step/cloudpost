import { useState } from "react";
import { AudioLines, BriefcaseBusiness, Building2, Droplets, Landmark, Plus, Search, X, Zap } from "lucide-react";
import { placeName } from "@shared/query";
import type { FacilityIndexItem } from "@shared/types";
import type { Commitment } from "@shared/commitmentEngine";
import { asOf, Source } from "./Evidence";
import "../styles/commitments.css";

const icons = { jobs: BriefcaseBusiness, noise: AudioLines, water: Droplets, tax: Landmark, development: Building2, electricity: Zap };
const subjects = { jobs: "Jobs", noise: "Noise", water: "Water", tax: "Taxes", development: "Construction", electricity: "Power" };
const labels = { open: "Plan only", revised: "Revised plan", reported: "Reported follow-up", recorded: "Recorded follow-up" };
const evidenceKind = { plan: "Plan", observed: "Recorded", reported: "Reported" };

function dateLabel(date: string) {
  return date.length === 4 ? date : asOf(date);
}

type Props = {
  sites: FacilityIndexItem[];
  place: string;
  entries: Commitment[];
  checked: string | null;
};

function Entry({ row, local }: { row: Commitment; local: boolean }) {
  const Icon = icons[row.topic];
  const last = row.evidence[row.evidence.length - 1];
  const where = placeName(row.place);
  return <details>
    <summary>
      <Icon className="pledge-symbol" size={23} strokeWidth={1.65} aria-hidden />
      <span className="pledge-question">
        <small>{!local && where + " · "}{row.project}</small>
        {row.question}
      </span>
      <span className="pledge-status" data-status={row.status}>{labels[row.status]}</span>
      <time dateTime={last.date}>{dateLabel(last.date)}</time>
      <Plus size={19} className="pledge-toggle" aria-hidden />
    </summary>
    <div className="pledge-proof">
      <ol aria-label="Evidence in date order">
        {row.evidence.map((record, i) => <li key={i} data-kind={record.kind}>
          <strong><time dateTime={record.date}>{dateLabel(record.date)}</time> · {evidenceKind[record.kind]}</strong>
          <p>{record.text}</p>
          <Source url={record.url}>{record.source}</Source>
        </li>)}
      </ol>
      <div>
        <strong>What would settle it?</strong>
        <p>{row.next}</p>
        {!local && <a href={"/?impact=" + row.place}>Explore {where}</a>}
      </div>
    </div>
  </details>;
}

// A statewide or national list should not spend the first screen on five
// filings for the same proposal. Lead with follow-ups, then rotate places.
function readingOrder(entries: Commitment[]) {
  const visits = new Map<string, number>();
  return [...entries].sort((a,b) => Number(a.status === "open") - Number(b.status === "open") ||
    b.evidence[b.evidence.length - 1].date.localeCompare(a.evidence[a.evidence.length - 1].date))
    .map(row => {
      const round = visits.get(row.place) ?? 0;
      visits.set(row.place, round + 1);
      return {row, round};
    }).sort((a,b) => a.round - b.round).map(item => item.row);
}

function Tracker({ entries, checked, place }: Pick<Props, "entries" | "checked" | "place">) {
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(5);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const choices = [...new Set(entries.map(e => e.topic))].sort();
  const matches = readingOrder(entries.filter(row => {
    if (topic && row.topic !== topic) return false;
    const text = [placeName(row.place), row.project, row.question, subjects[row.topic],
      labels[row.status], ...row.evidence.map(e => e.text)].join(" ").toLowerCase();
    return terms.every(t => text.includes(t));
  }));

  return <section className="pledges mb-accordion" data-reveal="dither" aria-labelledby="pledges-heading">
    <div className="pledge-head">
      <div>
        <h2 id="pledges-heading">Project follow-ups</h2>
        <p role="status">{entries.length > 0 && <>
          {matches.length === entries.length ? entries.length : matches.length + " of " + entries.length}
          {entries.length === 1 ? " question" : " questions"} tracked
          {" · "}
          {!checked && "Saved records"}
        </>}{checked && "Checked " + dateLabel(checked)}</p>
      </div>
      {entries.length > 5 && <div className="pledge-tools">
        <label>
          <Search size={17} aria-hidden />
          <input type="search" aria-label="Search tracked commitments" placeholder="Place or project"
            value={query} onChange={e => {setQuery(e.target.value);setCount(5);}} />
        </label>
        {choices.length > 1 && <select value={topic} aria-label="Commitment topic"
          onChange={e=>{setTopic(e.target.value);setCount(5);}}>
          <option value="">All topics</option>
          {choices.map(key => <option key={key} value={key}>{subjects[key]}</option>)}
        </select>}
      </div>}
    </div>
    {!entries.length ? <p className="pledge-empty">{checked
      ? "We haven’t found a public commitment tied to a named project here yet. The tracker checks again each night."
      : "The latest commitment check is unavailable."}</p> : !matches.length &&
      <button className="pill" onClick={()=>{setQuery("");setTopic("");setCount(5);}}>Clear search and topic <X size={15}/></button>}
    {matches.slice(0,count).map(row =>
      <Entry key={[row.place,row.site,row.project,row.question,row.evidence[0].url,row.evidence[0].date].join("|")}
        row={row} local={row.place === place}/>)}
    {matches.length > count && <button className="pill pledge-more" onClick={()=>setCount(count+10)}>
      Show more ({matches.length - count} left)
    </button>}
  </section>;
}

export function Commitments({ sites, entries, checked, place }: Props) {
  if (!sites.length && !entries.length) return null;
  return <Tracker key={place} entries={entries} checked={checked} place={place}/>;
}
