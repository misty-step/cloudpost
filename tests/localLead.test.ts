import { expect, test } from "bun:test";
import { chooseLocalLead } from "../src/client/lib/localLead.ts";
import { communityReport } from "../src/worker/impact.ts";
import type { ImpactResponse, LocalFinding, ProjectMilestone } from "../src/shared/types.ts";

const report = communityReport();
const place = "19153";
const sites = [{ id: "meta-altoona", name: "Meta Altoona" }];
const finding: LocalFinding = {
  kind: "reported", topic: "jobs", date: "2025-11", checked: "2026-12-01", place,
  source: "Company report", url: "https://example.com/report", title: "Report", text: "Jobs at one campus.",
};
const record: ProjectMilestone = {
  site: sites[0].id, topic: "development", kind: "reported", event: "opened", date: "2026",
  text: "Open", source: "Operator", url: "https://example.com/release",
};
function pick(records: LocalFinding[], milestones: ProjectMilestone[] = []) {
  const data: ImpactResponse = { series: [], local: { day: "2026-12-01", records }, refreshed: null, milestones };
  return chooseLocalLead({ data, sites, place });
}

test("featured local charts favor measured campus water and distinguish Coweta’s forecast", () => {
  for (const [key, id] of [["west-des-moines", "wdm-water"], ["coweta", "coweta-tax"], ["19153", "meta-water-19153"]]) {
    const lead = chooseLocalLead({ data: report, place: key, sites: [] });
    expect(lead?.type === "series" && lead.row.id).toBe(id);
  }
  for (const key of ["US", "VA", "loudoun", "richland", "prince-william"]) {
    expect(chooseLocalLead({ data: report, place: key, sites })).toBeNull();
  }
});

test("the lead stays local and rejects unsafe sources and broad economic proxies", () => {
  expect(pick([{ ...finding, place: "IA" }, { ...finding, url: "javascript:void(0)" }], [{ ...record, site: "unrelated" }])).toBeNull();
  const data = { ...report, series: report.series.filter(r => r.id.startsWith("industry-") || r.id.startsWith("residential-")) };
  expect(chooseLocalLead({ data, sites: [], place })).toBeNull();
});

test("new listings and permits never displace outcomes or local rate examples", () => {
  const directory = { ...finding, topic: "buildings", kind: "registry", date: "2026-10-01" } as const;
  const rate = { ...finding, topic: "water-price", kind: "tariff", date: "2026", value: 27, unit: "USD / month" } as const;
  const permit = { ...record, event: "permitted", kind: "observed", date: "2026-11" } as const;
  expect(pick([directory, rate, finding], [permit])?.row).toBe(finding);
  expect(pick([directory, rate], [permit])?.row).toBe(rate);
  expect(pick([directory, finding], [record])?.row).toBe(record);
  expect(pick([directory], [permit])?.row).toBe(permit);
  expect(pick([directory])?.row).toBe(directory);
});
