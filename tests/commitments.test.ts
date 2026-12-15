import { expect, test } from "bun:test";
import { commitmentRows } from "../src/client/lib/commitments";
import { ALL_INDEX_ITEMS } from "../src/data";
import { milestones } from "../src/shared/milestones";
import { localArea } from "../src/shared/query";
import { decodeLocal } from "../src/worker/local";
import snapshot from "../src/shared/localSnapshot.json";

const rows = commitmentRows({ milestones }, ALL_INDEX_ITEMS);

test("follow-ups match both the source and the selected place", () => {
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    const sites = localArea(row.place)!.sites.map(id => ({ id }));
    expect(commitmentRows({ milestones }, sites)).toEqual([row]);
    expect(row.first.date < row.followUp.date).toBe(true);
    expect(row.first.site).toBe(row.followUp.site);
    expect(row.first.topic).toBe(row.followUp.topic);
    expect(row.first.url).not.toBe(row.followUp.url);
  }
  expect(commitmentRows({ milestones }, [])).toEqual([]);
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
  expect(commitmentRows({ milestones: [noise.first, wrong] }, [{ id: noise.site }])).toEqual([]);
  for (const area of ["coweta", "richland"]) {
    const row = rows.find(r => r.place === area)!;
    expect([row.first.kind, row.followUp.kind]).toEqual(["plan", "plan"]);
  }
});

test("incomplete, unsafe or unrelated evidence cannot stand in for a missing document", () => {
  const { site, first, followUp } = rows[0];
  const sites = [{ id: site }];
  expect(commitmentRows({ milestones: [first] }, sites)).toEqual([]);
  for (const override of [
    { url: "javascript:alert(1)" }, { site: "other" }, { source: "Unrelated report" }, { date: "2025" },
  ]) {
    expect(commitmentRows({ milestones: [first, { ...followUp, ...override }] }, sites)).toEqual([]);
  }
});

test("Richland keeps the initial and revised forecasts alongside the operating jobs fact sheet", () => {
  const sites = [{ id: "meta-richland-parish-hyperion" }];
  const records = decodeLocal(snapshot)!.records;
  const [row] = commitmentRows({ milestones, local: { day: snapshot.day, records } }, sites);
  expect(row.first.date).toBe("2024-12-04");
  expect(row.followUp.date).toBe("2026-07-13");
  expect(row.update?.title).toBe("Meta Richland Parish · operating jobs");
  expect(row.update?.kind).toBe("projection");
  const other = [{ ...row.update!, site: "other" }, { ...row.update!, url: "https://example.com/" }];
  expect(commitmentRows({ milestones, local: { day: snapshot.day, records: other } }, sites)[0].update).toBeUndefined();
});
