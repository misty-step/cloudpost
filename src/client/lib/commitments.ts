import type { FacilityIndexItem, ImpactResponse, ProjectMilestone } from "@shared/types";
import { isSafeHttpUrl } from "@shared/validate";

type Checkpoint = {
  date: string;
  kind: ProjectMilestone["kind"];
  source: string;
  label: string;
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
const cases: Case[] = [
  {
    place: "51087", site: "meta-henrico", topic: "jobs",
    question: "Did Meta reach its hiring target?",
    first: { date: "2017-10", kind: "plan", source: "Virginia Economic Development Partnership", label: "200 jobs planned" },
    followUp: { date: "2026", kind: "reported", source: "Meta · Henrico fact sheet", label: "Meta reports 200+ ongoing jobs" },
    next: "Payroll records could confirm the count. A breakdown by home county would show how many hires live in Henrico.",
  },
  {
    place: "loudoun", site: "im3-va-compass-iad-ie", topic: "noise",
    question: "Did the hum at True North fade?",
    first: { date: "2023", kind: "reported", source: "Business Insider · County archive", label: "Neighbors report a hum" },
    followUp: { date: "2024", kind: "reported", source: "Compass Datacenters · ESG report", label: "One neighbor reports relief" },
    next: "Did the change help other neighbors too? Compare independent readings at the same homes, under similar weather and operating conditions.",
  },
  {
    place: "coweta", site: "prologis-project-sail-coweta", topic: "water",
    question: "Would Project Sail use less water?",
    first: { date: "2025", kind: "plan", source: "Georgia Department of Community Affairs · DRI 4361", label: "Daily forecast" },
    followUp: { date: "2026-03-26", kind: "plan", source: "Chattahoochee Riverkeeper · Fact sheet", label: "New forecast covers peak days" },
    next: "Compare both designs on the same basis. After opening, meter readings could show typical and peak demand.",
  },
  {
    place: "richland", site: "meta-richland-parish-hyperion", topic: "jobs",
    question: "Has Meta filled those jobs?",
    first: { date: "2024-12-04", kind: "plan", source: "Meta · Initial announcement", label: "Over 500 planned" },
    followUp: { date: "2026-07-13", kind: "plan", source: "Meta · Revised plan", label: "Forecast raised to 1,000" },
    next: "A payroll filing for the operating campus could confirm ongoing roles separately from temporary construction work.",
  },
];

export function commitmentRows(
  data: Pick<ImpactResponse, "milestones" | "local">,
  sites: readonly Pick<FacilityIndexItem, "id">[],
) {
  return cases.flatMap(item => {
    if (!sites.some(site => site.id === item.site)) return [];
    const match = (checkpoint: Checkpoint) => data.milestones.find(record =>
      record.site === item.site && record.topic === item.topic && record.date === checkpoint.date &&
      record.kind === checkpoint.kind && record.source === checkpoint.source && isSafeHttpUrl(record.url)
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
      record.kind === "projection" && record.date > followUp.date && isSafeHttpUrl(record.url) &&
      new URL(record.url).hostname === "datacenters.atmeta.com"
    ).sort((a, b) => b.date.localeCompare(a.date))[0] : undefined;
    return [{
      ...item,
      first: {
        ...first, label: item.first.label,
        url: noise ? first.url.replace(/#page=4$/, "#page=2") : first.url,
        text: noise ? "A neighbor told Business Insider that the hum grew louder at night. Residents linked it to the True North campus without identifying a particular building." : first.text,
      },
      followUp: {
        ...followUp, label: item.followUp.label,
        text: noise ? "Compass says it changed fan mounts and software. Its report quotes the same neighbor saying she could no longer hear the hum." : followUp.text,
      },
      update,
    }];
  });
}
