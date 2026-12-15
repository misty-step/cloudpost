import type { FacilityIndexItem, FacilityRecord, ImpactResponse, LocalFinding, ProjectMilestone } from "./types.ts";
import { localArea } from "./query.ts";
import { isCalendarDate, isSafeHttpUrl } from "./validate.ts";

type Evidence = Pick<ProjectMilestone, "date" | "kind" | "text" | "source" | "url">;
export type Commitment = {
  place: string;
  site: string; // Empty when a source identifies a named project but no single listing.
  project: string;
  topic: ProjectMilestone["topic"];
  status: "open" | "revised" | "reported" | "recorded";
  question: string;
  evidence: Evidence[];
  next: string;
};

function validReference({url, date, source, text}: Pick<Evidence, "url" | "date" | "source" | "text">) {
  if (!isSafeHttpUrl(url) || !source.trim() || !text.trim() || text.length > 1200) return false;
  const ref = new URL(url);
  if (ref.protocol !== "https:" || ref.username || ref.password || ref.port) return false;
  const stamp = date.length === 4 ? date + "-01-01" : date.length === 7 ? date + "-01" : date;
  return isCalendarDate(stamp);
}
function citation({date, text, source, url}: Evidence | LocalFinding, kind: Evidence["kind"]): Evidence {
  return { date, kind, text, source, url };
}

type Checkpoint = {
  date: string;
  kind: ProjectMilestone["kind"];
  source: string;
};
type Case = {
  place: string;
  site: string;
  topic: "water" | "jobs" | "noise";
  question: string;
  first: Checkpoint;
  followUp: Checkpoint;
  next: string;
};

// Pair specific documents. A later story on the same topic (e.g. peak construction
// jobs) is not necessarily evidence about the original commitment.
const specialCases: Case[] = [
  {
    place: "51087", site: "meta-henrico", topic: "jobs",
    question: "Did Meta reach its hiring target?",
    first: { date: "2017-10", kind: "plan", source: "Virginia Economic Development Partnership" },
    followUp: { date: "2026", kind: "reported", source: "Meta · Henrico fact sheet" },
    next: "Payroll records could confirm the count. A breakdown by home county would show how many hires live in Henrico.",
  },
  {
    place: "loudoun", site: "im3-va-compass-iad-ie", topic: "noise",
    question: "Did the hum at True North fade?",
    first: { date: "2023", kind: "reported", source: "Business Insider · County archive" },
    followUp: { date: "2024", kind: "reported", source: "Compass Datacenters · ESG report" },
    next: "Did the change help other neighbors too? Compare independent readings at the same homes, under similar weather and operating conditions.",
  },
  {
    place: "coweta", site: "prologis-project-sail-coweta", topic: "water",
    question: "Would Project Sail use less water?",
    first: { date: "2025", kind: "plan", source: "Georgia Department of Community Affairs · DRI 4361" },
    followUp: { date: "2026-03-26", kind: "plan", source: "Chattahoochee Riverkeeper · Fact sheet" },
    next: "Compare both designs on the same basis. After opening, meter readings could show typical and peak demand.",
  },
  {
    place: "richland", site: "meta-richland-parish-hyperion", topic: "jobs",
    question: "Has Meta filled those jobs?",
    first: { date: "2024-12-04", kind: "plan", source: "Meta · Initial announcement" },
    followUp: { date: "2026-07-13", kind: "plan", source: "Meta · Revised plan" },
    next: "A payroll filing for the operating campus could confirm ongoing roles separately from temporary construction work.",
  },
];

export function documentedPairs(
  data: Pick<ImpactResponse, "milestones" | "local">,
  sites: readonly Pick<FacilityIndexItem, "id">[],
) {
  return specialCases.flatMap(item => {
    if (!sites.some(site => site.id === item.site)) return [];
    const match = (checkpoint: Checkpoint) => data.milestones.find(record =>
      record.site === item.site && record.topic === item.topic && record.date === checkpoint.date &&
      record.kind === checkpoint.kind && record.source === checkpoint.source && validReference(record)
    );
    const first = match(item.first);
    const followUp = match(item.followUp);
    if (!first || !followUp) return [];

    // Pages 1–2 and 48 respectively identify the same resident. Keep her
    // experience distinct from the building and from a neighborhood outcome.
    const noise = item.topic === "noise";
    if (noise && (!first.url.startsWith("https://www.pwcva.gov/assets/2024-09/Data-Center%20Boom%20") ||
      followUp.url !== "https://www.compassdatacenters.com/wp-content/uploads/2024/11/Compass_Datacenters_2024_ESG_Report.pdf#page=48")) return [];

    // This campus fact sheet carries two counts. Only one covers ongoing jobs.
    const update = item.place === "richland" ? data.local?.records.filter(record =>
      record.place === item.place && (!record.site || record.site === item.site) &&
      record.title === "Meta Richland Parish · operating jobs" && record.topic === "jobs" &&
      record.kind === "projection" && record.date > followUp.date && validReference(record) &&
      new URL(record.url).hostname === "datacenters.atmeta.com"
    ).sort((a, b) => b.date.localeCompare(a.date))[0] : undefined;
    return [{
      ...item,
      first: {
        ...first,
        url: noise ? first.url.replace(/#page=4$/, "#page=2") : first.url,
        text: noise ? "A neighbor told Business Insider that the hum grew louder at night. Residents linked it to the True North campus without identifying a particular building." : first.text,
      },
      followUp: {
        ...followUp,
        text: noise ? "Compass says it changed fan mounts and software. Its report quotes the same neighbor saying she could no longer hear the hum." : followUp.text,
      },
      update,
    }];
  });
}

const checks = {
  water: ["How much water will the project use?", "Check meter readings for the same facilities, water supply and period. A typical day and a peak day measure different things."],
  jobs: ["Did the jobs materialize?", "Look for staffing records that cover the same work and period. The number of local hires is a separate question."],
  tax: ["How much will reach local budgets?", "Compare actual receipts on the same tax base and over the same period. Check incentives and service costs separately."],
  noise: ["Did the project meet its sound limits?", "Look for readings at the required locations and times while the facility is operating."],
  development: ["Did the project open?", "Look for an operating date for this project. Filing, approval and construction are separate steps."],
  electricity: ["How much capacity will come online?", "Check commissioning records for the same phase and power rating. A capacity plan cannot establish electricity use."],
} as const;

// Making a later appearance in a feed does not make a claim a follow-up.
// Overlapping date precision (e.g. 2025 vs. 2025-03) cannot establish order.
function later(a: string, b: string) {
  return a > b && !a.startsWith(b);
}
function compare(a: Evidence | LocalFinding, b: Evidence | LocalFinding) {
  return a.date.localeCompare(b.date) || a.url.localeCompare(b.url) || a.text.localeCompare(b.text);
}

function localPlans(place: string, findings: LocalFinding[], names: Map<string, string>, hasRichland: boolean): Commitment[] {
  const rows: Commitment[] = [];
  const jobs = new Map<string, LocalFinding[]>();
  for (const r of findings) {
    const host = new URL(r.url).hostname;
    const title = r.title.trim();
    if (!title || r.site && !names.has(r.site)) continue;

    // Only link permanent jobs from a named operator AND project. Keep temporary
    // or unspecified jobs, FTEs, and even same-named sites in other places apart.
    if (r.topic === "jobs" && r.unit === "permanent jobs" && r.value != null &&
        Number.isSafeInteger(r.value) && r.value >= 0 &&
        (r.kind === "projection" || r.kind === "reported") &&
        host.endsWith(".gov") && r.source === host.split(".").slice(-2).join(".") + " · Local government" &&
        /^[^·]+ · [^·]+ · permanent jobs$/.test(title) && title.split(" · ").every(part => part.trim())) {
      // A headcount may include existing workers. Counting only created roles
      // also keeps full-time hiring separate from an unspecified schedule.
      if (r.kind === "reported" && !/reported (?:having )?creat(?:ing|ed) /i.test(r.text)) continue;
      const key = JSON.stringify([r.site ?? "", title, /permanent full-time /i.test(r.text)]);
      if (!jobs.has(key)) jobs.set(key, []);
      jobs.get(key)!.push(r);
      continue;
    }

    if (r.unit === "permanent jobs" || (r.kind !== "projection" && r.kind !== "plan")) continue;
    const topic = r.topic === "buildings" ? "development" : r.topic;
    if (topic === "water-price") continue;
    const entry: Commitment = {
      place, site: r.site ?? "", project: title, topic, status: "open",
      question: checks[topic][0], evidence: [citation(r, "plan")], next: checks[topic][1],
    };
    if (host === "apps.dca.ga.gov" && /^Georgia DCA · Regional review #\d+$/.test(r.source)) {
      // Two applications can use identical names. The filing number identifies
      // the application, not a second facility or a promise by a nearby site.
      if (!r.source.endsWith("#" + new URL(r.url).searchParams.get("driid"))) continue;
      if (topic === "development") entry.question = "Did this proposal move forward?";
      if (topic === "jobs" && r.unit === "FTEs") entry.question = "Were the projected full-time equivalents added?";
      entry.project += " · " + r.source.slice(r.source.indexOf("#"));
    } else if (host === "datacenters.google" && topic === "development" && title.startsWith("Google · ")) {
      const project = title.replace(/ · (announcement|expansion)$/, "");
      entry.project = project;
      if (title.endsWith(" · expansion")) entry.question = "Was this expansion built?";
      // Pair only a unique same-place announcement and opening from Google's
      // own timeline. An expansion or a second announcement is a different plan.
      const related = findings.filter(other => other.site === r.site && other.topic === r.topic &&
        other.source === r.source && other.url === r.url && other.title.startsWith(project + " · "));
      const openings = related.filter(other => other.kind === "reported" && other.title === project + " · opening");
      if (title.endsWith(" · announcement") && related.length === 2 && openings.length === 1 && later(openings[0].date, r.date)) {
        entry.evidence.push(citation(openings[0], "reported"));
        entry.status = "reported";
        entry.next = "Google reports an opening. A local occupancy record could confirm the date and which parts of the project opened.";
      }
    } else if (host === "datacenters.atmeta.com" && topic === "jobs" && title.startsWith("Meta ")) {
      if (hasRichland && title === "Meta Richland Parish · operating jobs") continue;
      if (title.endsWith(" · peak workers")) entry.question = "How many workers were there at peak construction?";
      else if (title.endsWith(" · operating jobs")) entry.question = "How many ongoing jobs were filled?";
      else continue;
    } else if (!r.site) continue;
    rows.push(entry);
  }
  for (const group of jobs.values()) {
    group.sort(compare);
    const first = group.find(r => r.kind === "projection" && r.value! > 0);
    if (!first) continue;
    const timeline: LocalFinding[] = [];
    for (const r of group) {
      if (r !== first && !later(r.date, first.date)) continue;
      if (group.some(other => other.date === r.date && other.value !== r.value)) continue;
      if (!timeline.some(other => r.date === other.date && r.kind === other.kind && r.value === other.value)) timeline.push(r);
    }
    if (!timeline.includes(first)) continue;
    const latest = timeline[timeline.length - 1];
    rows.push({
      place, site: first.site ?? "", project: first.title.replace(/ · permanent jobs$/, ""),
      topic: "jobs", question: "How many permanent jobs were filled?",
      status: latest.kind === "reported" ? "reported" : latest.value !== first.value ? "revised" : "open",
      evidence: timeline.map(row => citation(row, row.kind === "reported" ? "reported" : "plan")),
      next: "Compare payroll at this location with the permanent roles in the announcement. Local residency needs separate evidence.",
    });
  }
  return rows;
}

// Use the exact referenced source and the complete basis. A site's nameplate
// or an isolated measurement cannot prove that a forecast has been met.
function infrastructure(place: string, records: readonly FacilityRecord[], names: Map<string, string>): Commitment[] {
  const entries: Commitment[] = [];
  for (const f of records) {
    if (!names.has(f.id)) continue;
    const water = f.waterAndCooling;
    for (const metric of [f.power.totalPlannedMw, water.peakOrAvgWaterMgd, water.annualWaterMgy]) {
      if (metric.value == null || !Number.isFinite(metric.value) || metric.value < 0) continue;
      const topic = metric === f.power.totalPlannedMw ? "electricity" : "water";
      if (topic === "water" && !metric.projection) continue;
      if (topic === "electricity" && (!["filed", "disclosed"].includes(metric.epistemic) ||
        !/plan|buildout|build-out|propos|target|filed|interconnection|unveiled/i.test(metric.basis) ||
        /combined|plus .*campus/i.test(metric.basis))) continue;
      const source = f.sources.find(s => s.id === metric.sourceId);
      if (!source || source.kind === "registry_census" || (topic === "electricity" && source.kind === "public_reporting")) continue;
      const record: Evidence = {date: metric.asOf, kind: "plan", source: source.publisher, url: source.url, text: metric.basis};
      if (!validReference(record) || new URL(record.url).pathname === "/") continue;
      const question = topic === "electricity" ? checks.electricity[0] :
        metric === water.annualWaterMgy ? "How much water will the site use each year?" : "How much water will the site need in a day?";
      entries.push({
        place, site: f.id, project: f.name, topic, status: "open", question,
        evidence: [record], next: checks[topic][1],
      });
    }
  }
  return entries;
}

export function buildCommitments(place: string, data: ImpactResponse, sites: readonly FacilityIndexItem[],
  records: readonly FacilityRecord[] = []): Commitment[] {
  const area = localArea(place);
  if (!area) return [];
  const names = new Map(sites.filter(s => area.sites.includes(s.id)).map(s => [s.id, s.name]));
  if (!names.size) return [];
  const findings = data.local?.records.filter(r => r.place === place && validReference(r)) ?? [];
  const milestones = data.milestones.filter(m => names.has(m.site) && validReference(m));
  const curated = documentedPairs(data, sites).filter(pair => pair.place === place && names.has(pair.site));
  const entries: Commitment[] = curated.map(pair => {
    const evidence = [citation(pair.first, pair.first.kind), citation(pair.followUp, pair.followUp.kind)];
    if (pair.update) evidence.push(citation(pair.update, "plan"));
    return {
      place, site: pair.site, project: names.get(pair.site)!, topic: pair.topic,
      status: pair.followUp.kind === "plan" ? "revised" : "reported",
      question: pair.question, evidence, next: pair.next,
    };
  });

  for (const m of milestones) {
    if (m.kind !== "plan" || curated.some(c => [c.first, c.followUp].some(r => r.site === m.site &&
        r.topic === m.topic && r.date === m.date && r.url === m.url))) continue;
    const [question, next] = checks[m.topic];
    entries.push({place, site: m.site, project: names.get(m.site)!, topic: m.topic, status: "open",
      question, evidence: [citation(m, "plan")], next});
  }
  entries.push(...localPlans(place, findings, names, curated.some(c => c.place === "richland")), ...infrastructure(place, records, names));
  const unique = new Map(entries.map(entry => [JSON.stringify(entry), entry]));
  return [...unique.values()].sort((a,b) =>
    Number(a.status === "open") - Number(b.status === "open") ||
    compare(b.evidence[b.evidence.length - 1], a.evidence[a.evidence.length - 1]) ||
    a.project.localeCompare(b.project) || a.question.localeCompare(b.question));
}
