import type { EvidenceBook, EvidenceEntry, Medium } from "./types.ts";
import { localArea, placeName, STATE_NAMES } from "./query.ts";
import { isSafeHttpUrl, isCalendarDate } from "./validate.ts";

const virginiaReports=new Set([
  "https://www.vedp.org/sites/default/files/2025-10/COF%20Post%20Performance%20Period%20Report%2006-30-25%20for%20Website.pdf#page=1",
  "https://www.vedp.org/sites/default/files/2019-09/COF_Post_Performance_Period_Report_6.30.19.pdf#page=2",
  "https://www.vedp.org/sites/default/files/2019-09/COF_Post_Performance_Period_Report_6.30.19.pdf#page=4",
  "https://www.vedp.org/sites/default/files/incentives/2%20-%20COF%20Post%20Performance%20Period%20Report%2012-31-2021%20-%20for%20website.pdf#page=2"
]);

export const kinds = {lead:"Unverified lead",contract:"Agreement", plan:"Plan", reported:"Reported", observed:"Recorded", account:"Account", policy:"Policy", context:"Context"};
export const media = {government:"Government", company:"Company", utility:"Utility", news:"News", social:"Social post", video:"Video", community:"Community", registry:"Directory", research:"Research"};
export const subjects = {jobs:"Jobs", tax:"Taxes", water:"Water use", electricity:"Power", "water-price":"Water prices", "electricity-price":"Power prices", buildings:"Projects", noise:"Noise", investment:"Investment", community:"Community"};

const text = (v:unknown) => typeof v==="string" && v.length<=2400 && !!v.trim() && !/\p{Cc}/u.test(v);
const validPeriod = (v:string) => text(v) && isCalendarDate(v+(v.length===4?"-01-01":v.length===7?"-01":""));
const token = (v:string) => typeof v==="string" && /^[a-z0-9][a-z0-9.:_-]{0,249}$/i.test(v);
export function validEntry(r:EvidenceEntry) {
  if(!r || !token(r.id) || ![r.project,r.title,r.text,r.limit,r.source,r.url,r.locator,r.place].every(text)
    || !placeName(r.place) || !validPeriod(r.date) || !isSafeHttpUrl(r.url)
    || !Object.hasOwn(kinds,r.kind) || !Object.hasOwn(media,r.medium) || !Object.hasOwn(subjects,r.topic)
    || (r.site!==undefined && !localArea(r.place)?.sites.includes(r.site))
    || (r.places!==undefined && (!Array.isArray(r.places) || r.places.some(k=>!localArea(k)||localArea(k)?.state!==localArea(r.place)?.state)))
    || (r.value===null ? r.unit!==null : !Number.isFinite(r.value)||!text(r.unit))
    || (r.due!==undefined && !text(r.due)) || (r.deal!==undefined && !token(r.deal))
    || (r.pilot!==undefined && (!Number.isInteger(r.pilot)||r.pilot<1||r.pilot>10))
    || (r.stage!==undefined && !["historical","projected","contracted","progress","final"].includes(r.stage))) return false;
  const url=new URL(r.url);
  if(url.username || url.password || url.port) return false;
  if(r.references!==undefined && (!Array.isArray(r.references) || r.references.length>50 || r.references.some(h=>{
    if (!text(h) || !isSafeHttpUrl(h)) return true;
    const u=new URL(h);
    return !!(u.username || u.password || u.port);
  }))) return false;
  if(r.dataset!==undefined && !token(r.dataset)) return false;
  if(r.scope!==undefined && r.scope!=="program") return false;
  if(r.kind==="lead" && (r.medium!=="research" || r.stage || r.outcome || r.pilot || r.site || r.deal ||
    !r.references?.length || url.hostname!=="datacenterfactcheck.org" || url.protocol!=="https:")) return false;
  if(r.collection==="leads" && r.kind!=="lead") return false;
  const agency=url.hostname.endsWith(".gov") ||
    (["51117","51041"].includes(r.place) && virginiaReports.has(r.url)) ||
    (url.origin+url.pathname==="https://www.leg.state.nv.us/Division/Research/Documents/RTTL_NRS231.0685_2025.pdf" &&
      !url.search && /^#page=\d+$/.test(url.hash) && (r.place==="NV"||localArea(r.place)?.state==="NV")) ||
    (r.place==="MI" && r.scope==="program" && r.deal==="mi-qdc-employment-2025" &&
      r.url==="https://www.michiganbusiness.org/globalassets/documents/reports/legislative-reports/qualified-data-centers-jobs-creation-report-12-12-25.pdf#page=1");
  if((r.kind==="contract" || r.outcome!==undefined) && (r.medium!=="government" || !agency || url.protocol!=="https:")) return false;
  if(["social","video","news","community"].includes(r.medium) && ["observed","contract"].includes(r.kind)) return false;
  if((r.stage==="contracted" && r.kind!=="contract") || (r.stage==="progress" && r.kind!=="reported") ||
    (r.stage==="final" && !r.outcome) || ((r.stage==="historical" || r.stage==="projected") && r.kind!=="plan")) return false;
  if(r.outcome!==undefined && (!(r.outcome==="met"||r.outcome==="missed") || r.stage!=="final" || r.kind!=="observed" || !r.deal || r.value===null)) return false;
  return true;
}

export function validateBook(book:EvidenceBook) {
  if(!book || !isCalendarDate(book.day) || Date.parse(book.day)>Date.now() ||
    !(book.run===null || typeof book.run==="string" && /^\d{1,16}$/.test(book.run)) ||
    !Array.isArray(book.records) || book.records.length<1 || book.records.length>50000) throw Error("Invalid record release");
  const seen=new Set<string>();
  const decided=new Set<string>();
  for(const r of book.records) {
    if(!validEntry(r)||seen.has(r.id) || (r.kind!=="plan" && r.date>book.day) || (r.checked!==undefined && (!isCalendarDate(r.checked) || r.checked>book.day))) throw Error("Invalid or duplicate record "+r?.id);
    seen.add(r.id);
    if(r.outcome) {
      if(!r.deal || decided.has(r.deal)) throw Error("Multiple determinations "+r.deal);
      decided.add(r.deal);
      const targets=book.records.filter(t=>t.stage==="contracted" && t.kind==="contract" &&
        t.deal===r.deal && t.place===r.place && t.project===r.project && t.topic===r.topic &&
        t.unit===r.unit && t.scope===r.scope && t.pilot===r.pilot && t.due===r.due && t.site===r.site && t.value!==null);
      if(targets.length!==1 || targets[0].date>r.date ||
        (["jobs","tax","investment","buildings"].includes(r.topic) && (r.value!>=targets[0].value!)!==(r.outcome==="met"))) throw Error("Unmatched determination "+r.id);
    }
  }
  return book;
}

export function recordQuery(rows:EvidenceEntry[],params:URLSearchParams) {
  const place=params.get("place")||"US";
  const words=(params.get("q")??"").trim().slice(0,200).toLowerCase().split(/\s+/).filter(Boolean);
  const fields=["topic","medium","kind","id","deal","site","outcome","pilot","stage","collection","scope","dataset"] as const;
  const filters=fields.flatMap(key=>params.get(key)?[{key,value:params.get(key)}]:[]);
  return rows.filter(r=>{
    if(place!=="US" && r.place!==place && localArea(r.place)?.state!==place && !r.places?.includes(place)) return false;
    if(filters.some(({key,value})=>r[key]===undefined || String(r[key])!==value)) return false;
    if(!words.length) return true;
    const state=localArea(r.place)?.state;
    const name=[r.project,r.source,r.title,r.text,r.date,r.locator,r.id,placeName(r.place),state && STATE_NAMES[state],subjects[r.topic],r.deal,r.site,r.limit,r.url].join(" ").toLowerCase();
    return words.every(word=>name.includes(word));
  });
}

export function recordsCsv(rows:EvidenceEntry[]) {
  const keys:(keyof EvidenceEntry)[]=["id","place","places","project","site","topic","kind","medium","date","title","text","limit","value","unit","source","url","locator","due","deal","stage","outcome","pilot","collection","checked","dataset","scope","references"];
  return [keys.join(","),...rows.map(r=>keys.map(key=>{
    const v=r[key];
    if(v==null) return "";
    if(typeof v==="number") return String(v);
    const s=Array.isArray(v)?v.join(" "):String(v);
    return '"'+(/^\s*[=+\-@]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  }).join(","))].join("\r\n")+"\r\n";
}

/** Primary outlet, agency, or organization named before any archive/document suffix. */
export function sourceIssuer(source: string): string {
  return source.split(" · ")[0].trim();
}

/** True when a source is a secondary archive copy of a non-government outlet (e.g. "Business Insider · County archive"). */
export function sourceArchiveNote(source: string): string | null {
  const parts = source.split(" · ").map(p => p.trim()).filter(Boolean);
  return parts.length > 1 && /archive/i.test(parts[1]) ? parts[1] : null;
}

const GOV_ISSUER_RE = /^(u\.?s\.?\b|federal|state of|city of|town of|village of|county of|board of|office of|department of|bureau of|virginia|nevada|michigan|mississippi|arizona commerce|loudoun|prince william|saline township|doña ana|chesterton town|atlanta regional commission|indiana county|los angeles department|ohio epa|california state|louisiana economic)/i;
const NEWS_ISSUER_RE = /\b(business insider|fox\s*\d+|oil city news|inkfreenews|oregon public broadcasting|public radio|public media|public broadcasting|express-news|hoodline|spotlight|journal-constitution|daily herald|free press|inside indiana business|data center frontier|data center dynamics|citizenportal|houston chronicle|wall street journal|new york times|washington post|reuters|bloomberg|associated press|times|tribune|gazette|chronicle|herald|news)\b/i;
const COMPANY_ISSUER_RE = /^(meta|google|microsoft|amazon|compass|switch|equinix|digital realty|qts|vantage|oracle|xai|openai)\b/i;
const UTILITY_ISSUER_RE = /\b(water works|water authority|utility|service board|electric cooperative)\b/i;
const COMMUNITY_ISSUER_RE = /\b(coalition|alliance|citizens|protect\s+(?:our|wiscasset|prince)|stop\s+(?:ohio|project)|no desert data center|sue\s*data\s*centers|rural action|environmental council|clean wisconsin|potomac conservancy|naacp)\b/i;
const RESEARCH_ISSUER_RE = /\b(university|berkeley lab|reporters committee|earthjustice|environmental law center|environmental advocates|akin gump|pierce atwood|technology council|climate solutions|institute|fact check)\b/i;

/**
 * Reconcile a source's reporting medium from the issuer first and host second,
 * so a news clipping archived on a .gov site is attributed to News rather than Government.
 */
export function classifySourceMedium(url: string, source: string, fallback: Medium = "research"): Medium {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { host = ""; }
  const issuer = sourceIssuer(source);

  if (host.includes("peeringdb")) return "registry";
  if (NEWS_ISSUER_RE.test(issuer) && !GOV_ISSUER_RE.test(issuer)) return "news";
  if (COMPANY_ISSUER_RE.test(issuer) || /atmeta\.com|datacenters\.google|sustainability\.fb\.com/.test(host)) return "company";
  if (UTILITY_ISSUER_RE.test(issuer)) return "utility";
  if (COMMUNITY_ISSUER_RE.test(issuer)) return "community";
  if (RESEARCH_ISSUER_RE.test(issuer) || host.endsWith(".edu")) return "research";
  if (host.endsWith(".gov") || host.endsWith(".mil") || GOV_ISSUER_RE.test(issuer)) return "government";
  return fallback;
}

/**
 * Normalize attribution on published evidence entries without weakening
 * contract or final-determination validation invariants.
 */
export function reconcileRecord(entry: EvidenceEntry): EvidenceEntry {
  if (entry.kind === "contract" || entry.kind === "observed" || entry.outcome !== undefined) {
    return entry;
  }
  if (entry.medium !== "government") return entry;
  const resolved = classifySourceMedium(entry.url, entry.source, entry.medium);
  if (resolved === entry.medium) return entry;
  const candidate: EvidenceEntry = { ...entry, medium: resolved };
  return validEntry(candidate) ? candidate : entry;
}

export function reconcileBook(book: EvidenceBook): EvidenceBook {
  return { ...book, records: book.records.map(reconcileRecord) };
}
