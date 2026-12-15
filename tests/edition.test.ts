import { expect, test } from "bun:test";
import { ALL_FACILITIES } from "../src/data/index.ts";
import { communities } from "../src/shared/query.ts";
import { buildEdition, decodeStories, summarizeEdition } from "../src/shared/edition.ts";
import { storyEdition } from "../src/worker/stories.ts";
import { communityReport } from "../src/worker/impact.ts";

const e = await storyEdition(false);
test("every community with a listing is checked, including those with no promises",()=>{
  expect(e.places.sort()).toEqual(Object.keys(communities).filter(p=>communities[p].sites.length).sort());
  const counts = summarizeEdition(e);
  expect(counts.local + counts.contextOnly + counts.inventoryOnly + counts.withoutStory).toBe(counts.checked);
  expect(counts.communitiesWithCommitments).toBeGreaterThan(4);
  expect(counts.communitiesWithCommitments).toBeLessThan(counts.checked);
  expect(counts.local).toBeGreaterThan(4);
  expect(decodeStories(JSON.parse(JSON.stringify(e)))?.stories.length).toBe(e.stories.length);
});

test("missing sites, cross-place plans and malformed editions cannot replace a release",()=>{
  expect(()=>buildEdition(communityReport(),ALL_FACILITIES.slice(1),null)).toThrow();
  expect(decodeStories({...e, places:e.places.slice(1)})).toBeNull();
  expect(decodeStories({...e, commitments:[{...e.commitments[0],site:"absent"}]})).toBeNull();
  expect(decodeStories({...e, commitments:[{...e.commitments[0],status:"recorded", evidence:e.commitments[0].evidence.slice(0,1)}]})).toBeNull();
  expect(decodeStories({...e,stories:[e.stories[0],e.stories[0]]})).toBeNull();
  expect(decodeStories({...e,day:"2999-01-01"})).toBeNull();
  expect(decodeStories({...e,run:"unknown"})).toBeNull();
});

test("reject unsafe citations, missing quantities and invalid units of comparison",()=>{
  const story = e.stories.find(s=>s.points.some(p=>p.value!==null) && s.kind!=="timeline")!;
  const point = story.points[0];
  for (const bad of [{url:"javascript:void(0)"},{url:"https://a@b.org"},{value:null},{prior:-50},{value:NaN},{source:""}]) {
    expect(decodeStories({...e,stories:[{...story,points:[{...point,...bad}]}]})).toBeNull();
  }
});
