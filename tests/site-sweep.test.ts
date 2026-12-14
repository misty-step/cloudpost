import { expect,test } from "bun:test";
import { assignments,queryFor } from "../scripts/site-sweep.ts";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import { hasWaterFigure } from "../src/shared/fleet.ts";
test("every water gap gets a specific query including identifiers for anonymously named sites",()=>{
  const gaps=ALL_INDEX_ITEMS.filter(s=>!hasWaterFigure(s));
  const jobs=assignments(ALL_INDEX_ITEMS);
  expect(jobs.map(j=>j.id)).toEqual(gaps.map(s=>s.id));
  expect(new Set(jobs.map(j=>j.query)).size).toBe(jobs.length);
  expect(jobs.every(j=>j.query.includes("water"))).toBe(true);
  expect(queryFor(gaps[0],true)).not.toBe(jobs[0].query);
});
test("municipal addresses supply bounded search terms only for unaddressed local buildings",()=>{
  const site=ALL_INDEX_ITEMS.find(s=>s.id==="im3-va-amazon-iad-76")!;
  const hints={[site.id]:"22520 RANDOLPH DR"};
  expect(queryFor(site,false,hints)).toContain("22520 RANDOLPH DR");
  expect(queryFor(site,true,hints)).toContain("22520 RANDOLPH DR");
  expect(queryFor({...site,state:"CA"},false,hints)).not.toContain("RANDOLPH");
  expect(queryFor(site,false,{[site.id]:"22520 ST\nsecond line"})).toBe(queryFor(site));
  expect(queryFor(site)).not.toContain("RANDOLPH");
});
