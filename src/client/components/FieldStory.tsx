import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight, CirclePlus, Plus, X } from "lucide-react";
import type { ImpactResponse } from "@shared/types";
import { billingSample, equipmentSource, fundShares, generalFundSource, months, richlandPlans } from "../lib/fieldStory";
import { Source } from "./Evidence";
import { Segment } from "./Segment";
import { FollowButton } from "./WatchControls";
import { placeName } from "@shared/query";
import "../styles/fieldStory.css";

type Props = { data: ImpactResponse; openTopic: (topic: string) => void };
type Topic = "jobs" | "tax" | "water" | "electricity";
const topicNames = { jobs: "jobs", tax: "taxes", water: "water use", electricity: "power use" };
const number = (n: number) => n.toLocaleString("en-US");

function Explore({ topic, openTopic }: Pick<Props, "openTopic"> & { topic: Topic }) {
  return <button type="button" className="fs-explore" onClick={() => openTopic(topic)}>
    Explore {topicNames[topic]} <ArrowRight size={17} aria-hidden />
  </button>;
}

function Story({ place, basis, claim, deck, limit, question, evidence, figure, topic, openTopic, children }:
  Pick<Props, "openTopic"> & {
    place: string; basis: string; claim: ReactNode; deck: string; limit: string; question: string;
    evidence: ReactNode; figure: ReactNode; topic: Topic; children: ReactNode;
  }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <section className={"field-story fs-" + topic} aria-labelledby="fs-claim">
    <div className="fs-sky">
      <div className="fs-lead">
        <div>
          <h1 id="fs-claim">{claim}</h1>
          <p className="fs-deck">{deck}</p>
          <div className="fs-label">{basis}</div>
          <p className="fs-limit">{limit}</p>
          <div className="fs-actions">
            <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
              <CirclePlus size={17} aria-hidden />{question}
            </button>
            <Explore topic={topic} openTopic={openTopic} />
            <FollowButton compact target={{ targetType: "place", targetId: place, label: placeName(place), placeId: place }}/>
          </div>
        </div>
        <div className="fs-graphic">{figure}</div>
      </div>
    </div>
    <div className="fs-facts">{children}</div>
    <dialog ref={dialog} aria-labelledby="fs-question" onClick={e => {
      if (e.target === e.currentTarget) dialog.current?.close();
    }}>
      <div className="panel-bar">
        <h2 id="fs-question">{question}</h2>
        <button type="button" className="icon" aria-label="Close" onClick={() => dialog.current?.close()}><X size={19} /></button>
      </div>
      <div className="fs-evidence">{evidence}</div>
    </dialog>
  </section>;
}

function Fact({ title, text, children, openTopic, topic }: Pick<Props, "openTopic"> & {
  title: string; text: string; children: ReactNode; topic: Topic;
}) {
  return <article className="fs-fact">
    <h2>{title}</h2>
    <p>{text}</p>
    <details>
      <summary>View evidence <Plus size={17} aria-hidden /></summary>
      {children}
      <Explore topic={topic} openTopic={openTopic} />
    </details>
  </article>;
}

function Missing({ name, topic, openTopic }: Pick<Props, "openTopic"> & { name: string; topic: Topic }) {
  return <section className="field-story fs-missing">
    <h1>{name}</h1>
    <p>The records for this comparison are incomplete. Check the available data and sources in the local report.</p>
    <Explore topic={topic} openTopic={openTopic} />
  </section>;
}

function Loudoun({ data, openTopic }: Props) {
  const rows = fundShares(data.series);
  const [selection, select] = useState("");
  const current = rows.find(r => r.period === selection) ?? rows.at(-1);
  if (!current) return <Missing name="Loudoun County" topic="tax" openTopic={openTopic} />;
  const { year, share, equipment, total } = current;
  const water = data.series.find(s => s.id === "loudoun-water" && s.kind === "observed");
  const potable = water?.points.find(p => p.period === "2025");
  const recycled = data.series.find(s => s.id === "loudoun-reclaimed" && s.kind === "observed")?.points.find(p => p.period === "2025");
  const first = rows.find(r => r.year === 2023);
  const last = rows.find(r => r.year === 2025);
  const sources = <>
    <Source url={equipmentSource}>County budget · Computer equipment, page 4</Source>
    <Source url={generalFundSource}>County budget · General fund revenue, page 3</Source>
  </>;
  return <Story place="loudoun" topic="tax" openTopic={openTopic} basis={"County accounts · " + current.period}
    claim={<>{share < 25 ? "Nearly" : "Just over"} <em>$1 in $4</em> came from taxing data&nbsp;center computers.</>}
    deck={"In fiscal " + year + ", that one tax brought in $" + (equipment / 1e6).toFixed(1) + " million for Loudoun County’s general fund. The county taxes land and buildings separately."}
    limit="This figure leaves out what the county spent serving those sites."
    question="How the county counted it"
    evidence={<>
      <p>Divide the tax on data center computers by all the money that came into the county’s general fund in fiscal {year}.</p>
      <p className="fs-sum">${number(equipment)} ÷ ${number(total)} ≈ {share.toFixed(2)}%</p>
      <p>Each square represents a dollar out of every $100. A partial square shows the cents. This share alone can’t tell us whether households saved money.</p>
      {sources}
      <p>Read the {current.period} actuals column in the FY 2027 proposed budget. The proposed column is a separate forecast.</p>
    </>}
    figure={<>
      <div className="fs-money">
        <div className="fs-matrix" aria-hidden>
          {Array.from({ length: 100 }, (_, i) => <i key={i} style={{
            "--fill": Math.min(1, Math.max(0, share - i)), "--delay": (i % 10 + Math.floor(i / 10)) * 18 + "ms",
          } as CSSProperties} />)}
        </div>
        <div className="fs-scale" aria-live="polite" aria-atomic="true">
          <strong>${share.toFixed(2)}</strong><span>of every $100 in the general fund</span>
          <small>One square = $1</small>
        </div>
      </div>
      {rows.length > 1 && <Segment label="Fiscal year" value={current.period} onChange={select}
        options={rows.map(r => ({ id: r.period, label: r.period }))} />}
    </>}>
    {water && potable && recycled && <Fact topic="water" openTopic={openTopic}
      title={(potable.value + recycled.value).toFixed(1) + " million gallons a day"}
      text={"In 2025, data centers in Loudoun Water’s central service area used " + potable.value + " million gallons of drinking water and " + recycled.value + " million gallons of reclaimed water on an average day."}>
      <p>The utility’s service area differs from the county. The figures describe the group, so they can’t tell us how much any single facility used.</p>
      <Source url={potable.url ?? water.url}>Loudoun Water · Average daily use</Source>
    </Fact>}
    {first && last && <Fact topic="tax" openTopic={openTopic} title="Did the county rely on it more?"
      text={"This tax brought in $" + Math.round((last.equipment - first.equipment) / 1e6) + " million more in fiscal 2025 than in 2023. Its share of general fund revenue stayed close to a quarter in both years."}>
      <p>General fund revenue rose from ${(first.total / 1e9).toFixed(2)} billion to ${(last.total / 1e9).toFixed(2)} billion. The tax accounted for {first.share.toFixed(2)}% in 2023 and {last.share.toFixed(2)}% in 2025.</p>
      {sources}
    </Fact>}
  </Story>;
}

function PrinceWilliam({ data, openTopic }: Props) {
  const [month, choose] = useState(5);
  const sample = billingSample(data.series);
  if (!sample) return <Missing name="Prince William County" topic="water" openTopic={openTopic} />;
  const { bills, volumes, ratio } = sample;
  const max = Math.max(...volumes);
  const tax = data.series.find(s => s.id === "pw-tax" && s.kind === "observed");
  const revenue = tax?.points.find(p => p.period === "2024");
  const jobs = data.series.find(s => s.id === "pw-jobs" && s.kind === "estimate");
  const staff = jobs?.points.find(p => p.period === "2022");
  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const navigation: Record<string, number> = {
      Home: 0, End: 11, ArrowRight: (index + 1) % 12, ArrowLeft: (index + 11) % 12,
    };
    if (!Object.hasOwn(navigation, e.key)) return;
    const next = navigation[e.key];
    e.preventDefault();
    e.currentTarget.parentElement?.querySelectorAll("button")[next].focus();
    choose(next);
  }
  return <Story place="prince-william" topic="water" openTopic={openTopic} basis="Sample of bills · 2025"
    claim={<>June water bills showed <em>{ratio.toFixed(1)}×</em> January’s volume.</>}
    deck={"At 38 data center addresses, Prince William Water billed " + volumes[5].toFixed(1) + " million gallons in June and " + volumes[0].toFixed(1) + " million in January."}
    limit="These bills show how much water the utility supplied to a sample of sites. Some may have returned to the system."
    question="Which bills count?"
    evidence={<>
      <p>Cloudpost matched 38 addresses with a full year of bills to data center records. Dividing their June volume by January’s gives the seasonal comparison.</p>
      <p className="fs-sum">{volumes[5].toFixed(3)} ÷ {volumes[0].toFixed(3)} ≈ {ratio.toFixed(1)}</p>
      <p>Of 52 addresses with twelve bills each, these 38 accounted for only about 20% of the gallons. One unresolved address accounted for most of the rest.</p>
      <p>A statement can cover readings from more than one month. These bills can’t tell us why demand changed.</p>
      <Source url={bills.url}>{bills.source} (CSV)</Source>
    </>}
    figure={<div className="fs-bills">
      <div className="fs-reading" aria-live="polite" aria-atomic="true">
        <span>{months[month]} 2025</span><strong>{volumes[month].toFixed(2)} million gal</strong>
      </div>
      <div className="fs-months" role="group" aria-label="Water billed each month of 2025">
        {volumes.map((v, i) => <button type="button" key={i} aria-pressed={month === i} tabIndex={month === i ? 0 : -1}
          aria-label={months[i] + " · " + v.toFixed(2) + " million gallons"}
          onKeyDown={e => navigate(e, i)} onClick={() => choose(i)}>
          <i style={{ height: (v / max * 84) + "%", animationDelay: i * 30 + "ms" }} /><span>{months[i][0]}</span>
        </button>)}
      </div>
      <small>Choose a month to see the billed volume.</small>
    </div>}>
    {tax && revenue && <Fact topic="tax" openTopic={openTopic} title={"$" + revenue.value + " million in county revenue"}
      text="The county’s preliminary 2024 data center total includes property and equipment taxes, fees and licenses. A tax rate increase explains part of the growth.">
      <p>The county attributes over $51.9 million of the increase to a higher equipment tax rate. This is gross revenue before service costs.</p>
      <Source url={revenue.url ?? tax.url}>County revenue report · Table 9</Source>
    </Fact>}
    {jobs && staff && <Fact topic="jobs" openTopic={openTopic} title={number(staff.value) + " operating jobs estimated"}
      text="A county study estimated how many people worked at operating facilities in 2022. Construction jobs are separate.">
      <p>The model uses floor area, vacancy and staffing assumptions. It can’t tell us how many workers lived in the county.</p>
      <Source url={staff.url ?? jobs.url}>PFM study for the county · Tables 11–12</Source>
    </Fact>}
  </Story>;
}

function Richland({ data, openTopic }: Props) {
  const plans = richlandPlans(data.series);
  const [selection, select] = useState("");
  const current = plans.find(p => p.period === selection) ?? plans.at(-1);
  if (!current) return <Missing name="Richland Parish" topic="jobs" openTopic={openTopic} />;
  const revised = current.period === "2026-07";
  const latest = plans.find(p => p.period === "2026-07");
  const operating = (revised ? "About " : "Over ") + number(current.jobs);
  const scale = Math.max(8000, ...plans.flatMap(p => [p.jobs, p.peak]));
  const bars = [
    { name: "Peak construction", count: current.peak, label: "Over " + number(current.peak) },
    { name: "Operations", count: current.jobs, label: operating },
  ];
  return <Story place="richland" topic="jobs" openTopic={openTopic} basis={"Company forecast · " + current.date}
    claim={<>Meta {revised ? "plans" : "planned"} for <em>{revised ? "" : "over "}{number(current.jobs)} jobs</em> in operations.</>}
    deck={"The " + (revised ? "expanded plan calls" : "original plan called") + " for over " + number(current.peak) + " workers at peak construction. Those jobs are temporary."}
    limit="The forecasts don’t say how many local people have been hired."
    question="Where the forecasts come from"
    evidence={<>
      <p>Meta estimated staffing for its Hyperion campus in Richland Parish. Construction and operating jobs happen at different stages. Adding them would exaggerate long-term employment.</p>
      <p>The announcements describe plans. Only employment records could establish how many people started work and where they live.</p>
      {plans.map(p => <Source key={p.period} url={p.url}>Meta · {p.date}</Source>)}
      <Source url={current.state}>Louisiana Economic Development · {current.date}</Source>
    </>}
    figure={<>
      <div className="fs-jobs-plot" aria-live="polite" aria-atomic="true">
        {bars.map(bar => <div className="fs-job" key={bar.name}>
          <span>{bar.name}</span><strong>{bar.label}</strong>
          <i aria-hidden style={{ "--fill": bar.count / scale } as CSSProperties} />
        </div>)}
        <small>Both bars use the same scale, up to {number(scale)} jobs.</small>
      </div>
      {plans.length > 1 && <Segment label="Company plan" value={current.period} onChange={select}
        options={plans.map(p => ({ id: p.period, label: p.period.slice(0, 4) + " plan" }))} />}
    </>}>
    <Fact topic="jobs" openTopic={openTopic} title="Over $875 million in contracts"
      text="By December 2025, Meta said it had signed contracts worth more than $875 million with Louisiana businesses.">
      <p>This statewide figure doesn’t measure parish income or how much money contractors have received.</p>
      <Source url="https://www.opportunitylouisiana.gov/news/one-year-in-metas-richland-parish-data-center-supports-louisiana-economy-with-875m-in-contracts">Louisiana Economic Development · December 2025</Source>
    </Fact>
    {latest && <Fact topic="electricity" openTopic={openTopic} title="More power plants in the plan"
      text="In July 2026, Meta described a deal with Entergy to fund seven new gas plants as part of a larger grid expansion.">
      <p>The deal alone can’t establish what households will pay. Approved rates and actual bills will help answer that question.</p>
      <Source url={latest.url}>Meta · July 2026</Source>
    </Fact>}
  </Story>;
}

export function FieldStory({ place, ...props }: Props & { place: string }) {
  switch (place) {
    case "loudoun": return <Loudoun {...props} />;
    case "prince-william": return <PrinceWilliam {...props} />;
    case "richland": return <Richland {...props} />;
    default: return null;
  }
}
