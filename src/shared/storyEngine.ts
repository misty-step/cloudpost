import { localArea, placeName } from "./query.ts";
import { isCalendarDate, isSafeHttpUrl } from "./validate.ts";
import type { FacilityIndexItem, FacilityRecord, ImpactResponse, ImpactSeries, ImpactTopic, LocalFinding, ProjectMilestone } from "./types.ts";

export type StoryPoint = {
  label: string; value: number | null; source: string; url: string;
  prior?: number; note?: string; period?: string; metric?: string;
};
export type VisualStory = {
  id: string; place: string; topic: ImpactTopic | "noise";
  kind: "trend" | "tariff" | "reported" | "plan" | "timeline" | "context" | "inventory";
  title: string; period: string; scope: string; summary: string; limit: string;
  unit: string; points: StoryPoint[]; metric?: string;
};

const fmt = (n: number) => n.toLocaleString("en-US", {maximumFractionDigits: 3});
const ascending = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const newest = (a: {date:string}, b: {date:string}) => ascending(b.date, a.date);
const dated = (date: string) => isCalendarDate(date.length===4 ? date+"-01-01" : date.length===7 ? date+"-01" : date);
const safe = (url: string) => isSafeHttpUrl(url) && !new URL(url).username && !new URL(url).password;
const nonnegative = (value: number | null): value is number => value != null && Number.isFinite(value) && value >= 0;
const span = (a: string, b: string) => a === b ? b : a + "–" + b;
const direction = (a: number, b: number) => b > a ? "rose" : b < a ? "fell" : "held steady";

// Use one series, one unit, one scope. Drop an ambiguous series instead of
// picking between duplicate values. Plot only the dates that actually exist.
function annual(row: ImpactSeries) {
  const series = row.points.slice().sort((a,b)=>ascending(a.period,b.period));
  if (series.length < 2 || !row.source.trim() || series.some((p,i)=>
    !/^(?:FY )?\d{4}$/.test(p.period) || !nonnegative(p.value) || !safe(p.url ?? row.url) ||
    (i && p.period === series[i-1].period) || p.period.startsWith("FY ") !== series[0].period.startsWith("FY "))) return [];
  return series.slice(-11);
}

function trend(row: ImpactSeries): VisualStory | null {
  const {id, place, unit, kind, topic, scope} = row;
  const industry = id === "industry-"+place && topic === "jobs" && unit === "jobs";
  const waterBill = topic === "water-price" && kind === "tariff" && (unit==="USD / month" || unit==="USD / 1,000 gal");
  if (!waterBill && (kind!=="observed" || !(industry ||
    (topic==="water" && (unit==="million gal" || unit==="million gal / day")) ||
    (topic==="electricity" && unit==="MWh") ||
    (topic==="tax" && (unit==="%" || unit==="million USD") && id!=="loudoun-equipment")))) return null;
  const dates = annual(row);
  if (!dates.length) return null;
  const first = dates[0], last = dates[dates.length-1];
  const a = first.value, b = last.value;
  const change = direction(a,b);
  const subject = industry ? "Computing and hosting employment" : row.label;
  const amount = (v: number) => {
    if (unit.startsWith("USD")) return "$" + v.toFixed(2);
    if (unit==="million USD") return "$" + fmt(v) + " million";
    if (unit==="%") return fmt(v) + "%";
    return fmt(v) + " " + unit;
  };
  const q = a === 0 ? 0 : Math.abs(b-a) / a * 100;
  const size = a && a!==b && q>=1 && q<1000 ? " " + fmt(Math.round(q*10)/10) + "%" : "";
  const title = subject+" "+change+(unit==="%" ? "" : size);
  const summary = amount(a)+" in "+first.period+" and "+amount(b)+" in "+last.period+".";
  return {
    id:place+"-"+id, place, topic, kind:industry ? "context" : waterBill ? "tariff" : "trend",
    metric:id, period:span(first.period,last.period), scope, title, summary, unit,
    limit:industry ? "Annual average payrolls include web hosting and data processing. These jobs can’t be attributed to data centers alone." : row.note,
    points:dates.map(p=>({label:p.period,value:p.value,source:row.source,url:p.url ?? row.url})),
  };
}

// A utility’s state-wide rate is context. Match the exact same two years and
// service class across providers. Never select providers by size or direction.
function providers(place: string, rows: ImpactSeries[]): VisualStory | null {
  const area = localArea(place)!;
  const eligible = rows.filter(r=>r.id.startsWith("residential-"+place+"-") &&
    r.topic==="electricity-price" && r.kind==="observed" && r.unit==="¢/kWh" &&
    r.scope.endsWith(" · bundled residential service across "+area.state))
    .map(r=>({r,dates:annual(r)})).filter(({dates})=>dates.length>=2);
  const end = Math.max(...eligible.map(({dates})=>Number(dates.at(-1)!.period)));
  if (!Number.isFinite(end)) return null;
  const points: StoryPoint[] = [];
  for (const {r, dates} of eligible) {
    const earlier = dates.find(p=>p.period === String(end-1)), later = dates.find(p=>p.period === String(end));
    if (!earlier || !later || (earlier.url ?? r.url) !== (later.url ?? r.url)) continue;
    const label = r.scope.split(" · ")[0];
    if (points.some(p=>p.label===label)) return null;
    points.push({label,prior:earlier.value,value:later.value,metric:r.id,source:r.source,url:later.url ?? r.url});
  }
  if (!points.length) return null;
  const higher = points.filter(p=>p.value!>p.prior!).length, lower = points.filter(p=>p.value!<p.prior!).length;
  const count = points.length;
  const title = higher && lower ? "Household power prices moved in opposite directions" :
    count===1 ? "Household power prices "+direction(points[0].prior!,points[0].value!) :
    higher ? "Power prices rose at "+higher+" of "+count+" utilities" :
    lower ? "Power prices fell at "+lower+" of "+count+" utilities" : "Household power prices held steady";
  return {
    id:place+"-providers",place,topic:"electricity-price",kind:"context",title,points,unit:"¢/kWh",
    period:span(String(end-1),String(end)),scope:"Residential electricity · "+area.state+" service territories",
    summary:count===1 ? points[0].label+" averaged "+points[0].prior!.toFixed(2)+"¢ per kWh in "+(end-1)+" and "+points[0].value!.toFixed(2)+"¢ in "+end+"." :
      "Compare the average price per kilowatt-hour for "+count+" providers with records in both years.",
    limit:"Each average covers a utility’s residential sales across the state. These prices can’t isolate a data center’s effect on local bills.",
  };
}

function hiring(place: string, findings: LocalFinding[]): VisualStory | null {
  if (place==="richland") return null;
  for (const r of findings) {
    if (r.topic!=="jobs" || !["reported","projection"].includes(r.kind) || !r.title.endsWith(" · operating jobs") ||
        new URL(r.url).hostname!=="datacenters.atmeta.com") continue;
    const name = r.title.split(" · ")[0];
    const paired = findings.filter(p=>p.title===name+" · peak workers" && p.topic==="jobs" && p.date===r.date &&
      p.url===r.url && p.site===r.site && p.kind===r.kind);
    if (paired.length!==1) continue;
    const peak = paired[0];
    const extract = (text:string) => /^Meta lists ((?:at least |about )?)([\d,]+) (skilled tradespeople at peak construction|operational jobs)\./.exec(text);
    const a = extract(peak.text), b = extract(r.text);
    if (!a || !b || a[3]!=="skilled tradespeople at peak construction" || b[3]!=="operational jobs") continue;
    const value = (m: RegExpExecArray) => Number(m[2].replaceAll(",",""));
    if (![a,b].every(m=>Number.isSafeInteger(value(m)) && value(m)>0)) continue;
    return {
      id:place+"-staffing",place,topic:"jobs",period:r.date,scope:name+" · Company fact sheet",
      title:"How many jobs are in operations?",kind:r.kind==="projection" ? "plan" : "reported",
      summary:"Meta lists "+a[1]+a[2]+" tradespeople at peak construction and "+b[1]+b[2]+" operating jobs.",
      limit:"The date marks the fact sheet upload. The two stages can’t be added, and local hiring remains unknown.",
      unit:"jobs",points:[{label:"Peak construction",value:value(a),source:peak.source,url:peak.url,note:a[1].trim()||undefined},
        {label:"Operations",value:value(b),source:r.source,url:r.url,note:b[1].trim()||undefined}],
    };
  }
  return null;
}

function datedEvents(place: string, records: FacilityRecord[], history: ProjectMilestone[]): VisualStory | null {
  const events = history.filter(r=>r.topic==="development" && r.kind!=="plan" && dated(r.date) && safe(r.url));
  const labels = {proposed:"Proposal",permitted:"Permit",construction:"Construction",opened:"Opening",
    expanded:"Expansion",completed:"Completion",update:"Update"};
  for (const site of records) {
    const group = events.filter(r=>r.site===site.id).sort(newest).slice(0,5).reverse();
    if (group.length < 2 || group[0].date===group.at(-1)!.date) continue;
    return {id:place+"-history-"+site.id,place,topic:"buildings",kind:"timeline",unit:"events",
      scope:site.name,title:"What changed at this campus?",
      summary:group.length+" dated records trace this project’s history.",
      limit:"A permit or completed building alone can’t establish when servers started running.",
      period:span(group[0].date,group.at(-1)!.date),
      points:group.map(r=>({label:labels[r.event],period:r.date,value:null,source:r.source,url:r.url,note:r.text}))};
  }
  return null;
}

// The source dates the local action, not its expiry. A town's action is not
// county-wide. Always show each jurisdiction and retain the survey credit.
function pauses(place: string, rows: LocalFinding[]): VisualStory | null {
  const actions = rows.filter(r=>r.kind==="reported" && r.topic==="buildings" && r.title.endsWith(" · Local policy") &&
    r.source.startsWith("M. J. Bommarito") && r.text.includes("a pause on data center development"));
  if (!actions.length) return null;
  const points = actions.slice(0,5).reverse().map(r=>({
    label:r.title.split(" · ")[0], value:null, period:r.date, source:r.source, url:r.url,
  }));
  const last = points[points.length-1];
  return {
    id:place+"-pauses", place, topic:"buildings", kind:"timeline", unit:"local actions",
    title:points.length>1 ? "Where did local officials pause development?" : last.label+" paused data center development",
    scope:"Policy survey · "+placeName(place), period:span(points[0].period,last.period),
    summary:points.length===1 ? "The survey records a local pause on this date." :
      "The survey dates "+points.length+" local actions to pause data center development.",
    limit:"A local pause can cover only part of the area. Current restrictions may have changed.", points,
  };
}

function government(place:string,rows:LocalFinding[]): VisualStory | null {
  const local = rows.find(r=>new URL(r.url).hostname.endsWith(".gov") && nonnegative(r.value ?? null) &&
    ((r.topic==="jobs" && r.unit==="permanent jobs" && ["projection","reported"].includes(r.kind)) ||
    (r.topic==="tax" && r.unit==="million USD" && r.kind==="observed")));
  if (!local) return null;
  const estimate = local.kind==="projection", jobs = local.topic==="jobs";
  const status = estimate ? "planned" : "reported";
  return {
    id:place+"-government",place,topic:local.topic,kind:estimate ? "plan" : "reported",period:local.date,scope:local.title,
    title:jobs ? fmt(local.value!)+" permanent jobs "+status : "$"+fmt(local.value!)+" million in county property taxes",
    summary:local.text,limit:jobs ? "A job count doesn’t establish how many residents were hired." :
      "Gross receipts leave local service costs out of the calculation.",unit:local.unit!,
    points:[{label:local.title,value:local.value!,source:local.source,url:local.url}],
  };
}

function proposal(place: string, rows: LocalFinding[], series: ImpactSeries[]): VisualStory | null {
  const row = rows.find(r=>r.kind==="projection" && r.value!=null && nonnegative(r.value) &&
    ((r.topic==="jobs" && r.unit==="FTEs") || (r.topic==="tax" && r.unit==="USD / year")));
  if (row) return {id:place+"-application",place,topic:row.topic,kind:"plan",period:row.date,scope:row.title,
    title:row.topic==="jobs" ? "A proposal for "+fmt(row.value!)+" full-time equivalent jobs" : "$"+fmt(row.value!)+" a year in projected local taxes",
    summary:row.text,limit:"An application can change before construction. Delivery remains unverified.",unit:row.unit!,
    points:[{label:row.title,value:row.value!,source:row.source,url:row.url}]};
  const forecast = series.find(r=>r.kind==="projection" && r.topic==="tax" && r.unit==="million USD" && r.points.length===1);
  if (!forecast) return null;
  const p = forecast.points[0];
  if (!nonnegative(p.value) || !safe(p.url ?? forecast.url) || !dated(p.period)) return null;
  return {id:place+"-forecast",place,topic:forecast.topic,kind:"plan",period:p.period,scope:forecast.scope,
    title:"$"+fmt(p.value)+" million in projected revenue",summary:forecast.note,
    limit:"Actual receipts remain unknown.",unit:forecast.unit,metric:forecast.id,
    points:[{label:forecast.label,value:p.value,source:forecast.source,url:p.url ?? forecast.url}]};
}

function bill(place: string, rows: LocalFinding[]): VisualStory | null {
  const first = rows.find(r=>r.topic==="water-price" && r.kind==="tariff" && r.value!=null && nonnegative(r.value)
    && (r.unit==="USD / month" || r.unit==="USD / year") && r.title.includes(" · "));
  if (!first) return null;
  const suffix = first.title.slice(first.title.indexOf(" · "));
  const same = rows.filter(r=>r.date===first.date && r.url===first.url && r.unit===first.unit &&
    r.topic===first.topic && r.kind===first.kind && r.title.endsWith(suffix) && r.value!=null && nonnegative(r.value));
  const points = same.slice(0,5).map(r=>({label:r.title.split(" · ")[0].replace(/^(.+), CITY OF$/, "City of $1")
    .replace(/\b[A-Z]{5,}\b/g,s=>s[0]+s.slice(1).toLowerCase()),value:r.value!,source:r.source,url:r.url, note:r.text}));
  if (new Set(points.map(p=>p.label)).size!==points.length) return null;
  const term = first.unit==="USD / year" ? "year" : "month";
  const terms = suffix.replace("6 HCF","600 cubic feet").replace("4,000 gal/month","4,000 gallons a month");
  return {id:place+"-bill",place,topic:first.topic,kind:"tariff",period:first.date,scope:(points.length===1 ? points[0].label : "Residential water")+terms,
    title:points.length===1 ? "$"+first.value!.toFixed(2)+" a "+term+" for water" : "What does the same volume of water cost?",
    summary:points.length===1 ? first.text : points.length+" residential examples from the same survey, in dollars per "+term+".",
    limit:"Service areas and fees vary. These examples can’t establish a data center’s effect on bills.",
    unit:first.unit!,points};
}

// Only pair values when the cited report explicitly names both metrics within
// one audited statement. An annual withdrawal is not a consumption figure.
function waterPair(text:string, date:string, value:number) {
  const google = /^Google reports ([\d,.]+) million gallons consumed at [^.]+ in (\d{4})\. It withdrew ([\d,.]+) million gallons and discharged ([\d,.]+) million gallons\./.exec(text);
  const meta = /^Meta reports ([\d,.]+) million gallons consumed and ([\d,.]+) million gallons withdrawn at [^.]+ in (\d{4})\./.exec(text);
  const n = (s:string)=>Number(s.replaceAll(",",""));
  if (google && google[2]===date.slice(0,4) && n(google[1])===value &&
    Math.abs(n(google[3])-n(google[4])-value)<.11) return n(google[3]);
  if (meta && meta[3]===date.slice(0,4) && n(meta[1])===value) return n(meta[2]);
  return null;
}

function siteStory(place:string, records:FacilityRecord[]): VisualStory | null {
  for (const key of ["annualWaterMgy","annualElectricityMwh","ratedMw"] as const) {
    const metric = (r:FacilityRecord) => key==="annualWaterMgy" ? r.waterAndCooling.annualWaterMgy : r.power[key];
    for (const r of records.slice().sort((a,b)=>ascending(metric(b)?.asOf??"",metric(a)?.asOf??""))) {
      const m = metric(r);
      if (!m || !nonnegative(m.value) || !["filed","measured","disclosed","reported"].includes(m.epistemic) ||
        !m.basis.trim() || !dated(m.asOf)) continue;
      const source = r.sources.find(s=>s.id===m.sourceId && safe(s.url));
      if (!source) continue;
      const isWater = key==="annualWaterMgy", rating = key==="ratedMw";
      const unit = isWater ? "million gal" : rating ? "MW" : "MWh";
      if (m.unit !== (isWater ? "MGY" : unit)) continue;
      const plan = m.projection || /\b(?:projected|proposed|forecast|potential|expects? to|expected to|planned)\b/i.test(m.basis);
      const cite = {source:source.publisher+" · "+source.title,url:source.url};
      const withdrawn = isWater && !plan && waterPair(m.basis,m.asOf,m.value);
      if (typeof withdrawn==="number" && Number.isFinite(withdrawn) && withdrawn>0 && withdrawn>=m.value) {
        return {id:place+"-water-"+r.id,place,topic:"water",kind:"reported",scope:r.name,unit,
          period:m.asOf.slice(0,4),title:"How much of the water drawn was consumed?",
          summary:m.basis,limit:"The total drawn includes the water consumed. Adding the two would double count it.",
          points:[{label:"Withdrawn",value:withdrawn,...cite},{label:"Consumed",value:m.value,...cite}]};
      }
      const type = r.power.ratedMw?.scope==="it" ? "IT" : r.power.ratedMw?.scope==="utility" ? "utility" : "site";
      const title = plan ? fmt(m.value)+" "+unit+" in the "+(rating ? "capacity plan" : "annual forecast") :
        rating ? fmt(m.value)+" MW of rated "+type+" capacity" :
        isWater ? "An annual water figure of "+fmt(m.value)+" million gallons" : fmt(m.value)+" MWh of reported electricity use";
      return {id:place+"-"+key.toLowerCase()+"-"+r.id,place,topic:isWater?"water":"electricity",kind:plan?"plan":"reported",
        title,scope:r.name,period:m.asOf,unit,summary:m.basis,
        limit:plan ? "This figure describes potential demand. Actual use remains unconfirmed." :
          rating ? "A power rating describes capacity. It can’t tell us how much electricity the site used." :
          isWater ? "This record covers one reporting boundary. Billed, withdrawn and consumed water are different measures." :
          "A building’s electricity use can include tenants outside its data halls.",
        points:[{label:r.name,value:m.value,...cite}]};
    }
  }
  return null;
}

function inventory(place:string, records:FacilityRecord[]): VisualStory | null {
  const points: StoryPoint[] = [];
  for (const site of records) {
    const source = site.sources.find(s=>safe(s.url) && dated(s.date));
    if (!source) continue;
    points.push({label:site.name,value:null,period:source.date,source:source.publisher,url:source.url});
    if (points.length===5) break;
  }
  if (!points.length) return null;
  points.sort((a,b)=>ascending(a.period!,b.period!));
  return {id:place+"-inventory",place,topic:"buildings",kind:"inventory",unit:"listings",scope:placeName(place),
    period:span(points[0].period!,points.at(-1)!.period!),title:"Which sites are listed here?",
    summary:points.length===1 ? "A source identifies "+points[0].label+"." : "A closer look at "+points.length+" documented listings.",
    limit:"Dates belong to the sources. A listing alone can’t establish when a site opened, its size or its impacts.",points};
}

export function buildStories(place: string, data: ImpactResponse, sites: FacilityIndexItem[], records: FacilityRecord[]): VisualStory[] {
  const area = localArea(place);
  if (!area?.sites.length) return [];
  const ids = new Set(area.sites);
  const local = new Set(sites.filter(s=>ids.has(s.id)).map(s=>s.id));
  if (!local.size) return [];
  const members = records.filter(r=>local.has(r.id)).sort((a,b)=>ascending(a.id,b.id));
  const series = data.series.filter(r=>r.place===place);
  const rows = (data.local?.records ?? []).filter(r=>r.place===place && (!r.site || local.has(r.site)) &&
    safe(r.url) && dated(r.date) && dated(r.checked) && r.checked>=r.date).sort(newest);
  const trends = series.map(trend).filter((s):s is VisualStory=>!!s);
  const candidates = [
    ...trends.filter(r=>r.kind==="trend"), government(place,rows), hiring(place,rows), datedEvents(place,members,data.milestones),
    proposal(place,rows,series), siteStory(place,members), pauses(place,rows),
    ...trends.filter(r=>r.kind==="tariff"), bill(place,rows),
    ...trends.filter(r=>r.kind==="context"), providers(place,series),
  ];
  const selected: VisualStory[] = [];
  for (const story of candidates) {
    if (!story || selected.some(item=>item.topic===story.topic)) continue;
    selected.push(story);
    if (selected.length===3) break;
  }
  const fallback = !selected.length && inventory(place,members);
  return fallback ? [fallback] : selected;
}
