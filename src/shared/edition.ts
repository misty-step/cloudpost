import { communities, localArea } from "./query.ts";
import { isCalendarDate, isSafeHttpUrl } from "./validate.ts";
import { buildStories } from "./storyEngine.ts";
import { buildCommitments } from "./commitmentEngine.ts";
import type { FacilityRecord, ImpactResponse, StoryEdition } from "./types.ts";
import { recordToIndexItem } from "../data/recordToIndexItem.ts";

const areas = Object.entries(communities).filter(([,group]) => group.sites.length > 0);
const topics = ["jobs","tax","buildings","noise","water","electricity","water-price","electricity-price"];
const kinds = ["trend","tariff","reported","plan","timeline","context","inventory"];
const text = (v: unknown) => typeof v === "string" && !!v.trim() && v.length <= 1600 && !/\p{Cc}/u.test(v);
const day = (v: string) => typeof v === "string" && isCalendarDate(v) && Date.parse(v) <= Date.now();
const number = (v: number) => Number.isFinite(v) && v >= 0;
const cite = (row: {source:string;url:string}) => text(row.source) && text(row.url) && isSafeHttpUrl(row.url)
  && !new URL(row.url).username && !new URL(row.url).password;

// The same contract protects both sides of the publication branch. A partial
// geography, an unsafe reference or a confused identity invalidates a release.
export function decodeStories(input: unknown): StoryEdition | null {
  try {
    const e = input as StoryEdition;
    if (e?.version !== 1 || !day(e.day) || !(e.run === null || typeof e.run === "string" && /^\d{1,16}$/.test(e.run))
      || [e.localDay, e.annualDay].some(d=>d!==null && (!day(d) || d>e.day))
      || !Array.isArray(e.places) || e.places.length !== areas.length
      || !Array.isArray(e.stories) || !Array.isArray(e.commitments)
      || e.stories.length>3*areas.length || !e.stories.length || e.commitments.length>25000) return null;
    const places = new Set(e.places);
    if (areas.some(([p])=>!places.has(p))) return null;
    const keys = new Set<string>();
    for (const s of e.stories) {
      if (!places.has(s.place) || !text(s.id) || !s.id.startsWith(s.place+"-") || keys.has(s.id)
        || !topics.includes(s.topic) || !kinds.includes(s.kind)
        || ![s.title,s.period,s.scope,s.summary,s.limit].every(text) || typeof s.unit!=="string"
        || (s.metric !== undefined && !text(s.metric))
        || !Array.isArray(s.points) || !s.points.length || s.points.length>200) return null;
      keys.add(s.id);
      for (const p of s.points) {
        if (!text(p.label) || !cite(p) || (p.value===null ? !["timeline","inventory"].includes(s.kind) : !number(p.value))
          || (p.prior!==undefined && !number(p.prior)) || [p.note,p.period,p.metric].some(v=>v!==undefined && !text(v))) return null;
      }
    }
    for (const c of e.commitments) {
      if (!places.has(c.place) || !(c.site==="" || localArea(c.place)?.sites.includes(c.site))
        || ![c.project,c.question,c.next].every(text) || !["jobs","tax","water","electricity","noise","development"].includes(c.topic)
        || !["open","revised","reported","recorded"].includes(c.status)
        || !Array.isArray(c.evidence) || !c.evidence.length || (c.status!=="open" && c.evidence.length<2)) return null;
      for (const r of c.evidence) {
        const d = r.date + (r.date.length===4 ? "-01-01" : r.date.length===7 ? "-01" : "");
        if (!day(d) || d>e.day || !cite(r) || !text(r.text) || !["plan","reported","observed"].includes(r.kind)) return null;
      }
      if (c.status==="recorded" && !c.evidence.some(r=>r.kind==="observed")) return null;
    }
    return e;
  } catch { return null; }
}

export function buildEdition(data: ImpactResponse, records: FacilityRecord[], run: string | null): StoryEdition {
  const index = new Map(records.map(record => [record.id,record]));
  const edition: StoryEdition = {version:1, day:new Date().toISOString().slice(0,10), run,
    localDay:data.local?.day ?? null, annualDay:data.refreshed, places:[], stories:[], commitments:[]};
  for (const [place,area] of areas) {
    const sources = area.sites.map(id => {
      const record = index.get(id);
      if (!record || record.state !== area.state) throw new Error("Missing or misplaced site "+id);
      return record;
    });
    const sites = sources.map(s=>recordToIndexItem(s));
    const stories = buildStories(place,data,sites,sources);
    const commitments = buildCommitments(place,data,sites,sources);

    // A citation must be attached to a record in this geography. Never take
    // a plausible-looking URL or a search snippet as provenance.
    const urls = new Set<string>();
    const add = (url:string) => urls.add(url.split("#")[0]);
    for (const f of sources) for (const s of f.sources) add(s.url);
    for (const m of data.milestones) if (area.sites.includes(m.site)) add(m.url);
    for (const r of data.local?.records ?? []) if (r.place===place) add(r.url);
    for (const s of data.series) if (s.place===place) {
      add(s.url);
      for (const p of s.points) if (p.url) add(p.url);
    }
    for (const ref of [...stories.flatMap(s=>s.points),...commitments.flatMap(c=>c.evidence)]) {
      if (!urls.has(ref.url.split("#")[0])) throw new Error("Unmatched citation in "+place);
    }
    edition.places.push(place);
    edition.stories.push(...stories);
    edition.commitments.push(...commitments);
  }
  if (!decodeStories(edition)) throw new Error("Story edition failed publication checks");
  return edition;
}

export function summarizeEdition(e: StoryEdition) {
  const direct = new Set(e.stories.filter(s=>!["context","inventory"].includes(s.kind)).map(s=>s.place));
  const context = new Set(e.stories.filter(s=>s.kind==="context" && !direct.has(s.place)).map(s=>s.place));
  const inventory = new Set(e.stories.filter(s=>s.kind==="inventory").map(s=>s.place));
  const byStatus = (status:string)=>e.commitments.filter(c=>c.status===status).length;
  return {checked:e.places.length, stories:e.stories.filter(s=>s.kind!=="inventory").length,
    local:direct.size, contextOnly:context.size, inventoryOnly:inventory.size,
    withoutStory:e.places.length-direct.size-context.size-inventory.size,
    commitments:e.commitments.length, communitiesWithCommitments:new Set(e.commitments.map(c=>c.place)).size,
    open:byStatus("open"), revised:byStatus("revised"), reported:byStatus("reported"), recorded:byStatus("recorded")};
}
