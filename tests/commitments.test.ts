import { expect, test } from "bun:test";
import { buildCommitments, documentedPairs } from "../src/shared/commitmentEngine";
import type { ImpactResponse, LocalFinding } from "../src/shared/types";
import { ALL_INDEX_ITEMS, ALL_FACILITIES } from "../src/data";
import { milestones } from "../src/shared/milestones";
import { localArea } from "../src/shared/query";
import { decodeLocal } from "../src/worker/local";
import snapshot from "../src/shared/localSnapshot.json";

const rows = documentedPairs({ milestones }, ALL_INDEX_ITEMS);

test("follow-ups match both the source and the selected place", () => {
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    const sites = localArea(row.place)!.sites.map(id => ({ id }));
    expect(documentedPairs({ milestones }, sites)).toEqual([row]);
    expect(row.first.date < row.followUp.date).toBe(true);
    expect(row.first.site).toBe(row.followUp.site);
    expect(row.first.topic).toBe(row.followUp.topic);
    expect(row.first.url).not.toBe(row.followUp.url);
  }
  expect(documentedPairs({ milestones }, [])).toEqual([]);
});

test("forecasts remain distinct from reports and site-specific measurements", () => {
  const henrico = rows.find(r => r.place === "51087")!;
  expect(henrico.first.kind).toBe("plan");
  expect(henrico.followUp.kind).toBe("reported");
  expect(henrico.followUp.text).toContain("operational jobs");
  const noise = rows.find(r => r.place === "loudoun")!;
  expect(noise.followUp.kind).toBe("reported");
  expect(noise.first.url).toContain("#page=2");
  expect(noise.followUp.text).toContain("same neighbor");
  expect(noise.followUp.url).toContain("ESG_Report.pdf#page=48");
  const wrong = { ...noise.followUp, url: "https://example.org/unrelated.pdf" };
  expect(documentedPairs({ milestones: [noise.first, wrong] }, [{ id: noise.site }])).toEqual([]);
  for (const area of ["coweta", "richland"]) {
    const row = rows.find(r => r.place === area)!;
    expect([row.first.kind, row.followUp.kind]).toEqual(["plan", "plan"]);
  }
});

test("incomplete, unsafe or unrelated evidence cannot stand in for a missing document", () => {
  const { site, first, followUp } = rows[0];
  const sites = [{ id: site }];
  expect(documentedPairs({ milestones: [first] }, sites)).toEqual([]);
  for (const override of [
    { url: "javascript:alert(1)" }, { site: "other" }, { source: "Unrelated report" }, { date: "2025" },
  ]) {
    expect(documentedPairs({ milestones: [first, { ...followUp, ...override }] }, sites)).toEqual([]);
  }
});

test("Richland keeps the initial and revised forecasts alongside the operating jobs fact sheet", () => {
  const sites = [{ id: "meta-richland-parish-hyperion" }];
  const records = decodeLocal(snapshot)!.records;
  const [row] = documentedPairs({ milestones, local: { day: snapshot.day, records } }, sites);
  expect(row.first.date).toBe("2024-12-04");
  expect(row.followUp.date).toBe("2026-07-13");
  expect(row.update?.title).toBe("Meta Richland Parish · operating jobs");
  expect(row.update?.kind).toBe("projection");
  const other = [{ ...row.update!, site: "other" }, { ...row.update!, url: "https://example.com/" }];
  expect(documentedPairs({ milestones, local: { day: snapshot.day, records: other } }, sites)[0].update).toBeUndefined();
});

const opening: LocalFinding = {
  place: "19153", topic: "jobs", date: "2022", checked: "2026-01-15", kind: "projection",
  source: "example.gov · Local government", url: "https://www.example.gov/announcement",
  title: "Atlas · East Lake · permanent jobs", unit: "permanent jobs", value: 65,
  text: "In 2022, Atlas plans to create 65 permanent jobs at its East Lake data center.",
};
const report: LocalFinding = {
  ...opening, kind: "reported", date: "2025", url: "https://example.gov/report", value: 58,
  text: "In 2025, Atlas reported creating 58 permanent jobs at its East Lake data center.",
};
function track(records: LocalFinding[]) {
  const data: ImpactResponse = {series: [], milestones: [], refreshed: null, local:{day: "2026-01-15", records}};
  return buildCommitments(opening.place, data, ALL_INDEX_ITEMS);
}

test("new government records produce sourced revisions and separate reports from proof", () => {
  const revision: LocalFinding = {...opening, date:"2024", value:60, url:"https://example.gov/update",
    text:"In 2024, Atlas pledged to create 60 permanent jobs at its East Lake data center."};
  expect(track([opening])[0].status).toBe("open");
  expect(track([revision, opening])[0].status).toBe("revised");
  const [entry] = track([report, opening, revision, report]);
  expect(entry.site).toBe("");
  expect(entry.status).toBe("reported");
  expect(entry.evidence.map(r=>r.url)).toEqual([opening.url, revision.url, report.url]);
  expect(entry.evidence.map(r=>r.kind)).toEqual(["plan","plan","reported"]);
  expect(track([report])).toEqual([]);
  expect(track([opening, report, {...report, value:51}])[0].status).toBe("open");
});

test("an unrelated source, place, phase or work schedule cannot settle a forecast", () => {
  const others = [
    {place:"richland"}, {site:"meta-richland-parish-hyperion"},
    {title:"Atlas · East Lake · construction jobs"}, {title:"Atlas · West Lake · permanent jobs"},
    {title:"Acme · East Lake · permanent jobs"}, {unit:"FTEs"},
    {text:report.text.replace("permanent jobs","permanent full-time jobs")},
    {text:report.text.replace("reported creating", "reported employing")},
    {date:"2022-02"}, {date:"2025-02-30"}, {date:"2021"},
    {url:"javascript:alert(1)"}, {url:"https://example.gov.other.org/page"}, {source:"other.gov · Local government"},
  ];
  const [entry] = track([opening, ...others.map(r=>({...report,...r}))]);
  expect(entry.evidence).toHaveLength(1);
  expect(entry.status).toBe("open");
  expect(track([{...opening, url:"javascript:alert(1)"}])).toEqual([]);
});

test("new named proposals stay scoped to their filing, even with duplicate project names", () => {
  const proposal: LocalFinding = {
    place:"13121", title:"Example Campus", source:"Georgia DCA · Regional review #4201",
    url:"https://apps.dca.ga.gov/DRI/InitialForm.aspx?driid=4201", topic:"buildings", kind:"plan",
    date:"2025-08-19", checked:"2026-01-01", text:"An application was filed for regional review.",
  };
  const other = {...proposal, source: proposal.source.replace("4201","4701"), url:proposal.url.replace("4201","4701")};
  const data = {series: [], milestones: [], refreshed: null, local:{day:"2026-01-01", records:[proposal,other,{...proposal,url:other.url}]}};
  const entries = buildCommitments(proposal.place, data, ALL_INDEX_ITEMS);
  expect(entries).toHaveLength(2);
  expect(entries.every(e=>e.site==="" && e.status==="open")).toBe(true);
  expect(buildCommitments("19153", data, ALL_INDEX_ITEMS)).toEqual([]);
  expect(buildCommitments(proposal.place, data, [])).toEqual([]);
});

test("approved site forecasts retain their basis and source without treating a missing report as delivery", () => {
  const site = ALL_FACILITIES.find(f=>f.id==="meta-richland-parish-hyperion")!;
  const data = {series: [], milestones, refreshed: null};
  const tracks = buildCommitments("richland", data, ALL_INDEX_ITEMS, [site]);
  expect(tracks[0].topic).toBe("jobs");
  expect(tracks[0].status).toBe("revised");
  const water = tracks.find(t=>t.topic==="water")!;
  expect(water.status).toBe("open");
  expect(water.evidence[0].text).toBe(site.waterAndCooling.annualWaterMgy.basis);
  expect(water.evidence[0].url).toBe(site.sources.find(s=>s.id===site.waterAndCooling.annualWaterMgy.sourceId)!.url);
  expect(buildCommitments("richland", data, ALL_INDEX_ITEMS, [{...site, sources:[]}]).some(t=>t.topic==="water")).toBe(false);
  expect(buildCommitments("19153", data, ALL_INDEX_ITEMS, [site]).some(t=>t.site===site.id)).toBe(false);
});

test("the operator timeline adds follow-ups beyond the documented pairs, never assigning an area opening to a site", () => {
  const place = "47125";
  const local = decodeLocal(snapshot)!;
  const data: ImpactResponse = {series: [], milestones: [], refreshed:null, local};
  const [opening] = buildCommitments(place, data, ALL_INDEX_ITEMS);
  expect(opening.status).toBe("reported");
  expect(opening.site).toBe("");
  expect(opening.evidence.map(e=>e.date)).toEqual(["2015", "2019"]);
  const newPhase = local.records.find(r => r.place===place && r.title.endsWith(" · announcement"))!;
  data.local = {...local, records:[...local.records, {...newPhase, date:"2018"}]};
  expect(buildCommitments(place, data, ALL_INDEX_ITEMS).every(entry=>entry.status==="open")).toBe(true);
});
