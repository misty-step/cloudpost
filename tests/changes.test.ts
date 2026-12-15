import { expect, test } from "bun:test";
import { ALL_INDEX_ITEMS } from "../src/data";
import type { FacilityIndexItem, ImpactResponse, LocalFinding } from "../src/shared/types";
import { changesSinceVisit, type VisitHistory } from "../src/client/lib/changes";

const empty: ImpactResponse = {series:[], milestones:[], refreshed:null, local:{day:"2026-01-01",records:[]}};
const finding: LocalFinding = {
  place:"loudoun", topic:"jobs", title:"Jobs report", source:"County", url:"https://example.org",
  text:"Ongoing positions", value:100, unit:"jobs", kind:"reported", checked:"2026-01-01", date:"2025",
};
const site = ALL_INDEX_ITEMS[0];

function browser() {
  const saved = new Map<string,string>();
  const store = {
    getItem: (key:string) => saved.get(key) ?? null,
    setItem: (key:string,value:string) => {saved.set(key,value);},
  };
  return (data:ImpactResponse, place="loudoun", sites:FacilityIndexItem[]=[], history:VisitHistory=new Map()) =>
    changesSinceVisit(store, history, place, data, sites);
}

test("first visit stays quiet and updates survive repeated renders and place changes", () => {
  const visit = browser();
  expect(visit(empty)).toEqual([]);
  const next = {...empty,local:{day:"2026-02-01",records:[finding]}};
  const session: VisitHistory = new Map();
  expect(visit(next,"loudoun",[],session)).toEqual(["jobs"]);
  expect(visit(next,"VA",[],session)).toEqual([]);
  expect(visit(next,"loudoun",[],session)).toEqual(["jobs"]);
  expect(visit(next)).toEqual([]);
});

test("a missing local edition preserves the previous comparison, including its geographic scope", () => {
  const visit = browser();
  for (const place of ["US","VA","loudoun","OH","coweta"]) {
    visit(empty,place);
    expect(visit({...empty,local:undefined},place)).toEqual([]);
    const changes = visit({...empty,local:{day:"2026-02-01",records:[finding]}},place);
    expect(changes).toEqual(["OH","coweta"].includes(place) ? [] : ["jobs"]);
  }
});

test("an outage during navigation cannot overwrite the edition the reader just saw", () => {
  const visit = browser();
  const session: VisitHistory = new Map();
  const report = {...empty,local:{day:"2026-01-02",records:[finding]}};
  visit(empty);
  expect(visit(report,"loudoun",[],session)).toEqual(["jobs"]);
  expect(visit({...empty,local:undefined},"loudoun",[],session)).toEqual([]);
  expect(visit(report)).toEqual([]);
});

test("routine review, reordered data and a provider's return are quiet, corrections are visible", () => {
  const visit = browser();
  const guide: LocalFinding = {...finding,topic:"noise",kind:"reference",date:"2026-01-01"};
  const edition = {...empty,local:{day:"2026-01-01",records:[finding,guide]}};
  visit(edition);
  expect(visit({...empty,local:undefined})).toEqual([]);
  const day = "2026-02-01";
  expect(visit({...empty,refreshed:day,local:{day,records:[{...guide,checked:day,date:day},{...finding,checked:day}]}})).toEqual([]);
  expect(visit({...empty,local:{day,records:[{...finding,value:102},guide]}})).toEqual(["jobs"]);
});

test("stage transitions, disclosed figures, local events and corrected readings link to their topics", () => {
  const visit = browser();
  const report: ImpactResponse = {...empty,series:[{
    id:"water",topic:"water",place:"loudoun",scope:"County",unit:"MG",label:"Supply",kind:"observed",
    note:"",source:"Utility",url:"https://example.org",points:[{period:"2025",value:20}],
  }]};
  visit(report,"loudoun",[{...site,lifecycleStatus:"permitted"}]);
  const updated: FacilityIndexItem = {...site,lifecycleStatus:"under_construction",ratedMw:(site.ratedMw ?? 0)+5};
  const next: ImpactResponse = {...report,series:[{...report.series[0],points:[{period:"2025",value:21}]}],milestones:[{
    site:site.id,topic:"noise",event:"update",date:"2026",kind:"reported",text:"Hearing",
    url:"https://example.org",source:"Town",
  }]};
  expect(visit(next,"loudoun",[updated]).sort()).toEqual(["buildings","electricity","noise","water"]);
  expect(visit(next,"loudoun",[{...updated,lastVerified:"2026-02-02"}])).toEqual([]);
});
