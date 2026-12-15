import { useState, type ReactNode } from "react";
import { ArrowRight, BriefcaseBusiness, Building2, Droplets, Landmark, Radio, Zap } from "lucide-react";
import type { ImpactSeries, LocalFinding, ProjectMilestone } from "@shared/types";
import { number, topics } from "../lib/community";
import { chooseLocalLead, type LeadInput } from "../lib/localLead";
import { Source } from "./Evidence";
import "../styles/localLead.css";

type OpenTopic = (topic: string, metric?: string) => void;
type LeadContent = {
  title: ReactNode; description: ReactNode; date: string; basis: string; source: string; url: string;
  topic: keyof typeof topics | "noise"; metric?: string; graphic?: ReactNode;
};

const kinds = {
  observed: "Recorded", reported: "Reported", registry: "Directory entry", tariff: "Water bill example",
  estimate: "Estimate", projection: "Forecast", reference: "Guidance checked", plan: "Plan",
};
const subjectIcons = {
  jobs: BriefcaseBusiness, tax: Landmark, water: Droplets, "water-price": Droplets,
  electricity: Zap, "electricity-price": Zap, buildings: Building2, noise: Radio,
};

function when(date: string) {
  if (/^\d{4}$/.test(date)) return date;
  const time = new Date(date);
  return Number.isFinite(time.valueOf()) ? time.toLocaleDateString("en-US", {
    year: "numeric", month: "short", day: date.length > 7 ? "numeric" : undefined, timeZone: "UTC",
  }) : date;
}

function Lead({ title, description, basis, date, source, url, topic, metric, graphic, openTopic }:
  LeadContent & { openTopic: OpenTopic }) {
  const Icon = subjectIcons[topic];
  const subject = topic === "noise" ? "Noise" : topics[topic];
  return <section className="local-lead" data-chart={!!graphic} data-water={topic.startsWith("water")}>
    <div>
      <div className="lead-basis"><Icon size={16} aria-hidden /> {basis} · <time dateTime={date}>{when(date)}</time></div>
      <h2 aria-live={graphic ? "polite" : undefined} aria-atomic="true">{title}</h2>
      <p>{description}</p>
      <div className="lead-links">
        <Source url={url}>{source}</Source>
        {source.startsWith("M. J. Bommarito") &&
          <Source url="https://creativecommons.org/licenses/by/4.0/">Adapted from the survey</Source>}
        <button type="button" onClick={() => openTopic(topic, metric)}>Explore {subject.toLowerCase()} <ArrowRight size={15} aria-hidden /></button>
      </div>
    </div>
    {graphic}
  </section>;
}

function AnnualLead({ row, openTopic }: { row: ImpactSeries; openTopic: OpenTopic }) {
  const [year, selectYear] = useState("");
  const ordered = [...row.points].sort((a, b) => a.period.localeCompare(b.period));
  const points = ordered.slice(row.kind === "tariff" ? -5 : -6);
  const point = points.find(p => p.period === year) ?? points[points.length - 1];
  const max = Math.max(...points.map(p => p.value));
  const tariff = row.kind === "tariff";
  const microsoft = row.id === "wdm-water";
  const name = row.scope.split(" · ");
  const title = tariff ? <>{name[0]} reported <em>${point.value.toFixed(2)}</em> a month for 5,000 gallons.</>
    : microsoft ? <>Microsoft’s data centers used <em>{number(point.value)} million gallons</em> in {point.period}.</>
    : <>Meta withdrew <em>{number(point.value)} million gallons</em> at its {(name[1] ?? "local").split(",")[0]} campus in {point.period}.</>;
  const description = tariff
    ? "This city example covers residential water only. Sewer charges are separate. The survey can’t establish what changed because of data centers."
    : microsoft ? "West Des Moines Water Works reports the sites together. We can’t tell how much any one facility used."
    : "Meta rounds to whole millions. Withdrawals include water returned after use and cover this campus alone.";
  return <Lead title={title} description={description} topic={row.topic} metric={row.id} openTopic={openTopic}
    date={point.period} basis={tariff ? "City water survey" : microsoft ? "Utility records" : "Company report"}
    source={row.source} url={point.url ?? row.url}
    graphic={max > 0 && points.length > 1 && <div className="lead-bars" style={{ gridTemplateColumns: "repeat(" + points.length + ", minmax(0,1fr))" }} role="group" aria-label={row.label + " by year"}>
      {points.map((p, index) => <button type="button" key={p.period} aria-pressed={p === point}
        aria-label={p.period + " · " + number(p.value) + (tariff ? " dollars per month" : " million gallons")}
        onClick={() => selectYear(p.period)}>
        <span>{tariff ? "$" + p.value.toFixed(2) : number(p.value)}</span>
        <i style={{ height: p.value / max * 67 + "%", animationDelay: index * 45 + "ms" }} />
        <span>{p.period}</span>
      </button>)}
      <small>{tariff ? "Monthly bill · Selected survey years" : "Million gallons"} · Choose a year</small>
    </div>} />;
}

function Sail({ row, openTopic }: { row: ImpactSeries; openTopic: OpenTopic }) {
  // The same page gives the 21-year sum and present value at 8%. These
  // are two views of one forecast. No projected dollars count as receipts.
  const total = row.points[0];
  const present = 147.1;
  return <Lead title={<>Project Sail could bring in <em>${number(total.value)} million</em> over 21 years.</>}
    description="The developer’s consultant deducted service costs and assumed tax breaks. The forecast excludes schools. Actual county receipts remain unknown."
    date={total.period} basis="Developer forecast" source={row.source} url={total.url ?? row.url}
    topic={row.topic} metric={row.id} openTopic={openTopic}
    graphic={<div className="lead-forecast">
      <div>Projected net revenue <strong>${number(total.value)} million</strong><i /></div>
      <div>Present value <strong>${number(present)} million</strong><i style={{ width: 100 * present / total.value + "%" }} /></div>
      <small>The same forecast, discounted at 8% a year.</small>
    </div>} />;
}

function finding(row: LocalFinding): LeadContent {
  let title: ReactNode = row.title;
  let basis = kinds[row.kind];
  let description: ReactNode = row.text;
  if (row.source.startsWith("M. J. Bommarito") && row.title.endsWith(" · Local policy")
    && row.text.includes("a pause on data center development")) {
    title = <>{row.title.split(" · ")[0]} paused data center development.</>;
    basis = "Reported policy action";
    description = "The survey dates the local action. Restrictions may have changed since then.";
  } else if (row.kind === "tariff" && row.value != null) {
    const system = row.title.split(" · ")[0].replace(/^(.+), CITY OF$/, "City of $1")
      .replace(/\b[A-Z]{5,}\b/g, s => s[0] + s.slice(1).toLowerCase());
    const cost = row.value.toLocaleString("en-US", { style: "currency", currency: "USD" });
    title = <>{system} · <em>{cost}</em> {row.unit === "USD / year" ? "a year" : "a month"}</>;
    description = <>{row.text} This example can’t isolate a data center’s effect on rates.</>;
  } else if (row.kind === "registry" && row.topic === "tax") basis = "Tax registration";
  else if (row.kind === "plan" && !row.text.includes("approval")) description = <>{row.text} Construction remains unconfirmed by this record.</>;
  else if (row.kind === "reported" && row.topic === "buildings" && !row.text.includes("Current restrictions")) {
    description = <>{row.text} This report alone can’t establish current operations.</>;
  }
  return { title, description, basis, topic: row.topic, date: row.date, source: row.source, url: row.url };
}

function milestone(row: ProjectMilestone, name: string): LeadContent {
  const topic = row.topic === "development" ? "buildings" : row.topic;
  const limits = {
    water: "These figures apply only to the facilities in this report.",
    jobs: "The record can’t tell us how many workers live locally.",
    tax: "Actual receipts need a matching government account.",
    electricity: "The record can’t establish the effect on household bills.",
    buildings: row.event === "permitted" ? "A permit alone can’t establish an opening date."
      : "This record covers one stage of the project. Its status may have changed.",
    noise: "Sound levels at nearby homes remain a separate question.",
  };
  return { title: name, description: <>{row.text} {limits[topic]}</>, basis: kinds[row.kind], date: row.date,
    topic, source: row.source, url: row.url };
}

export function LocalLead({ openTopic, ...input }: LeadInput & { openTopic: OpenTopic }) {
  const lead = chooseLocalLead(input);
  if (!lead) return null;
  if (lead.type === "series") return lead.row.id === "coweta-tax" ? <Sail row={lead.row} openTopic={openTopic} />
    : <AnnualLead key={lead.row.id} row={lead.row} openTopic={openTopic} />;
  const content = lead.type === "finding" ? finding(lead.row) : milestone(lead.row, lead.name);
  return <Lead {...content} openTopic={openTopic} />;
}
