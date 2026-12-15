import { test, expect } from "bun:test";
import { handleRecords, searchResponse } from "../src/worker/records.ts";
import { validateBook } from "../src/shared/records.ts";
import type { EvidenceEntry } from "../src/shared/types.ts";
import ms from "../scripts/checked-sources.json";

const data=validateBook({day:"2026-12-15",run:"1",records:ms as EvidenceEntry[]});

test("the API paginates after filtering and exports every match",async()=>{
  const args=new URLSearchParams("place=MS&topic=jobs&limit=1&offset=1");
  const body=await searchResponse(data,args).json();
  expect(body.total).toBe(2);
  expect(body.records.length).toBe(1);
  args.set("format","csv");
  const csv=searchResponse(data,args);
  expect(csv.headers.get("Content-Type")).toContain("text/csv");
  expect((await csv.text()).trim().split("\r\n")).toHaveLength(3);
  args.set("format","json");
  expect((await searchResponse(data,args).json()).records).toHaveLength(2);
});
test("no substitute records without a release",async()=>{
  for(const path of ["coverage","pilot","records","records.sqlite"]){
    const r=await handleRecords(new URL("https://example.test/api/"+path),false);
    expect(r.status).toBe(503);
  }
});
