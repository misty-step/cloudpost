import { expect, test } from "bun:test";
import { ALL_FACILITIES, ALL_INDEX_ITEMS } from "../src/data";
import { buildStories } from "../src/shared/storyEngine";
import { localArea } from "../src/shared/query";
import type { ImpactResponse, ImpactSeries, LocalFinding } from "../src/shared/types";
import { communityReport } from "../src/worker/impact";

const data = communityReport();
const place = "19153";
const site = ALL_INDEX_ITEMS.find(s=>localArea(place)!.sites.includes(s.id))!;
const blank:ImpactResponse = {series:[], milestones:[], refreshed:null};
const source = "https://example.gov/facts";
function stories(series:ImpactSeries[], records:LocalFinding[] = []) {
  return buildStories(place, {...blank,series,local:{day:"2026-12-01",records}}, [site], []);
}
const payroll:ImpactSeries = {
  id:"industry-"+place, place, topic:"jobs", label:"Computing and hosting jobs", scope:"Polk County · Private employers",
  unit:"jobs", kind:"observed", note:"Wider payroll", source:"BLS",url:source,
  points:[{period:"2018", value:0, url:source+"/2018"},{period:"2020",value:5}],
};

test("only matching county payroll can become a context chart and missing years stay absent",()=>{
  const [s]=stories([payroll,{...payroll,place:"IA",id:"industry-IA"}]);
  expect(s.kind).toBe("context");
  expect(s.title).toContain("rose");
  expect(s.title).not.toContain("%");
  expect(s.points.map(p=>p.value)).toEqual([0,5]);
  expect(s.points[0].url).toBe(source+"/2018");
  expect(s.period).toBe("2018–2020");
  expect(s.limit).toContain("data centers alone");
  expect(stories([{...payroll, place:"US"}])).toEqual([]);
  expect(stories([{...payroll, points:[...payroll.points,{period:"2018",value:99}]}])).toEqual([]);
  expect(stories([{...payroll,url:"javascript:alert()"}])).toEqual([]);
  expect(stories([{...payroll,points:[...payroll.points,{period:"2021",value:Number.NaN}]}])).toEqual([]);
});

test("provider comparisons use matching adjacent years and state service scope on both sides",()=>{
  const utility=(code:number,prior:number,value:number):ImpactSeries=>({
    ...payroll,id:"residential-19153-"+code,topic:"electricity-price",unit:"¢/kWh",
    scope:"Provider "+code+" · bundled residential service across IA",
    points:[{period:"2023",value:prior},{period:"2024",value}],
  });
  const [s] = stories([utility(1,17,16),utility(2,19,20),{...utility(3,1,10),scope:"Unrelated service"},
    {...utility(4,3,4),points:[{period:"2022",value:3},{period:"2024",value:4}]}]);
  expect(s.kind).toBe("context");
  expect(s.title).toContain("opposite");
  expect(s.points.map(p=>[p.prior,p.value])).toEqual([[17,16],[19,20]]);
  expect(s.limit).toContain("across the state");
});

const plan:LocalFinding = {
  place,topic:"jobs",kind:"projection",date:"2025-01-01",checked:"2025-04-20",source:"Jurisdiction",url:source,
  title:"A study",text:"Proposed full-time equivalents.",unit:"FTEs",value:12,
};

test("public job projections are labeled, remain local and never become observations",()=>{
  const [s] = stories([payroll],[plan]);
  expect(s.kind).toBe("plan");
  expect(s.points[0].value).toBe(12);
  expect(stories([],[{...plan,place:"IA"},{...plan,site:"another-campus"},{...plan,url:"file:///tmp/untrusted"}])).toEqual([]);
  const [reported] = stories([],[{...plan,kind:"reported",unit:"permanent jobs",text:"Reported jobs."}]);
  expect(reported.kind).toBe("reported");
  expect(reported.limit).toContain("residents");
});

test("Meta staffing separates stages and requires one campus and one fact sheet",()=>{
  const fact = {place, topic:"jobs",kind:"projection",date:"2025-10",checked:"2026-01-02",source:"Meta",url:"https://datacenters.atmeta.com/example.pdf"} as const;
  const a = {...fact,title:"Meta Test · operating jobs",text:"Meta lists at least 100 operational jobs."};
  const b = {...fact,title:"Meta Test · peak workers",text:"Meta lists 1,500 skilled tradespeople at peak construction."};
  const [s] = stories([],[a,b]);
  expect(s.points.map(p=>p.value)).toEqual([1500,100]);
  expect(s.kind).toBe("plan");
  expect(s.points[1].note).toBe("at least");
  expect(stories([],[a,{...b,date:"2024-10"}])).toEqual([]);
  expect(stories([],[a,{...b,title:"Meta Other · peak workers"}])).toEqual([]);
  expect(stories([],[a,{...b,url:source}])).toEqual([]);
});

test("local bills compare the same usage and survey basis without conflating monthly and annual charges",()=>{
  const city = {...plan, topic:"water-price", kind:"tariff", unit:"USD / year", title:"Example · 4,000 gal/month"} as const;
  const [s]=stories([],[city,{...city,title:"Other · 4,000 gal/month",value:99},
    {...city,title:"Third · 4,000 gal/month",unit:"USD / month"},
    {...city,title:"Last · 5,000 gallons"}]);
  expect(s.unit).toBe("USD / year");
  expect(s.points.map(p=>p.value)).toEqual([12,99]);
  expect(s.scope).toContain("4,000 gallons a month");
  expect(s.summary).toContain("per year");
});

test("the city series retains actual reporting years and points every reader to their own source",()=>{
  const [water] = buildStories("west-des-moines",data,ALL_INDEX_ITEMS,ALL_FACILITIES);
  expect(water.kind).toBe("trend");
  expect(water.points.length).toBe(6);
  expect(water.points.at(-1)?.value).toBe(62.34);
  expect(water.metric).toBe("wdm-water");
  expect(water.points.every(p=>p.url.startsWith("https://www.wdmww.com/"))).toBe(true);
  expect(buildStories("US",data,ALL_INDEX_ITEMS,ALL_FACILITIES)).toEqual([]);
});

test("a registry citation yields an inventory only, with no synthetic readings",()=>{
  const r=ALL_FACILITIES.find(r=>r.id===site.id)!;
  const record={...r,power:{...r.power,ratedMw:undefined,annualElectricityMwh:undefined},
    waterAndCooling:{...r.waterAndCooling,annualWaterMgy:{...r.waterAndCooling.annualWaterMgy,value:null}}};
  const [s]=buildStories(place,blank,[site],[record]);
  expect(s.kind).toBe("inventory");
  expect(s.points[0].value).toBeNull();
  expect(s.points[0].url).toBe(record.sources[0].url);
  expect(buildStories(place,blank,[site],[{...record,id:"unknown"}])).toEqual([]);
});

test("legacy water projections remain forecasts even when the optional flag is missing",()=>{
  const record=ALL_FACILITIES.find(r=>r.id===site.id)!;
  const water = {...record.waterAndCooling.annualWaterMgy,value:18,unit:"MGY",epistemic:"disclosed" as const,
    asOf:"2025-12-31",sourceId:record.sources[0].id,projection:undefined};
  const read=(basis:string)=>buildStories(place,blank,[site],[{...record,
    waterAndCooling:{...record.waterAndCooling,annualWaterMgy:{...water,basis}}}])[0];
  expect(read("Projected 18 million gallons at full build-out.").kind).toBe("plan");
  const pair = read("Google reports 18 million gallons consumed at Example in 2025. It withdrew 20 million gallons and discharged 2 million gallons.");
  expect(pair.points.map(p=>p.value)).toEqual([20,18]);
  expect(read("Google reports 18 million gallons consumed at Example in 2025. It withdrew 90 million gallons and discharged 2 million gallons.").points.length).toBe(1);
  expect(read("Meta reports 18 million gallons consumed and 20 million gallons withdrawn at Example in 2022.").points.length).toBe(1);
});
