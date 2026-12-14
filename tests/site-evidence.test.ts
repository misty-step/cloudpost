import { expect, test } from "bun:test";
import { assessSite } from "../scripts/site-evidence.ts";
import type { Original } from "../scripts/search.ts";
import { publish, validFinding } from "../src/data/publication.ts";

const day = "2026-12-14";
const id = "im3-ca-equinix";
const subject = "The Equinix data center at 1501 Francisco Street, Los Angeles";
const city = "https://www.lacity.gov/water";
const operator = "https://www.equinix.com/environment";
const state = "https://water.ca.gov/records";
const filing = (body: string, url = city): Original => ({ body, url, published: "2026-02-03" });
const annual = filing(subject + " used 1,250,000 gallons of water during 2025.");
const company = filing("In 2025, the Equinix data center at 1501 Francisco St., Los Angeles, CA used 1.25 million gallons of water.", operator);
const check = (...docs: Original[]) => assessSite(id, docs, day);

test("a dated municipal filing and operator disclosure independently identify one building", () => {
  const a = { ...annual, body: "# Annual report\nURL: " + city + "\n\n" + annual.body };
  const result = check(company, a);
  expect(result.leads).toBeEmpty();
  expect(result.review).toBeEmpty();
  expect(result.claims).toHaveLength(1);
  const claim = result.claims[0];
  expect(claim).toMatchObject({id, method: "site", value: 1.25, metric: "annualWaterMgy", corroboration: operator,
    asOf: "2025-12-31", epistemic: "reported", source: {url: city, date: "2026-02-03"}});
  expect(claim.identity).toContain("1501 Francisco Street");
  expect(validFinding(claim, day)).toBeTrue();
  expect(publish(day, [], result.claims).rejected).toBe(0);
});

test("water withdrawn and daily average retain their own units and year", () => {
  const first = filing(subject + " withdrew an average of 32,000 gallons of water per day in 2025.");
  const second = filing("In 2025, " + subject + " withdrew an average of 0.032 MGD.", state);
  const { claims } = check(first, second);
  expect(claims[0]).toMatchObject({metric: "peakOrAvgWaterMgd", value: 0.032, asOf: "2025-12-31"});
  expect(claims[0].basis).toContain("Average daily water withdrawal");
  expect(validFinding(claims[0], day)).toBeTrue();
  const another = filing(subject + " is located at another property. It withdrew an average of 0.032 MGD in 2025.", state);
  expect(check(first, another).claims).toBeEmpty();
});

test("only an immediately preceding unambiguous location statement can bind a pronoun", () => {
  const report = "The Equinix data center is located at 1501 Francisco Street, Los Angeles. ";
  const statement = "The facility used 1.25 million gallons of water during 2025.";
  expect(check(annual, filing(report + statement, state)).claims).toHaveLength(1);
  expect(check(annual, filing(report + "There is a nearby school. " + statement, state)).claims).toBeEmpty();
});

test("daily permit ceilings and explicitly dated projections cannot become observations", () => {
  for (const [verb, epistemic] of [["is permitted to use up to", "permitted"], ["is projected to use", "filed"]]) {
    const a = filing(subject + " " + verb + " 100,000 gallons of water per day at full build-out.");
    const b = filing("At full buildout, " + subject + " " + verb + " 0.1 MGD.", state);
    const claim = check(a, b).claims[0];
    expect(claim).toMatchObject({metric:"peakOrAvgWaterMgd", value: 0.1, projection: true, epistemic, asOf: a.published});
    expect(validFinding(claim, day)).toBeTrue();
    expect(check(annual, b).claims).toBeEmpty();
  }
});

test("a specifically named project must agree on location and full-build scope", () => {
  const project = "openai-project-camellia-effingham";
  const a = filing("Project Camellia in Rincon, GA is expected to use 2 million gallons of water per year at full buildout.",
    "https://effinghamcounty.gov/record");
  const b = filing("At full build-out, Project Camellia in Rincon, Georgia will use 2 MGY.", "https://water.ga.gov/record");
  const assess = (other: Original) => assessSite(project, [a, other], day);
  expect(assess(b).claims[0]).toMatchObject({metric:"annualWaterMgy", projection: true, value:2});
  expect(assess({...b, body:b.body.replace("Georgia", "Florida")}).claims).toBeEmpty();
  expect(assess({...b, body:b.body.replace("full build-out", "phase 1")}).claims).toBeEmpty();
});

test("shared address is reviewable, never multiplied among tenants", () => {
  const record = filing("The Cologix data center at 555 Scherers Court, Franklin, OH consumed 1 MGY in 2025.",
    "https://water.oh.gov/bills");
  for (const site of ["im3-oh-cologix-col1", "im3-oh-cologix-col2"]) {
    const r = assessSite(site, [record], day);
    expect(r.claims).toBeEmpty();
    expect(r.review).toHaveLength(1);
    expect(r.review[0].reason).toContain("share");
  }
});

test("missing sources, snippets, duplicates and mismatched publishers do not corroborate", () => {
  expect(check().claims).toBeEmpty();
  expect(check(annual).leads).toHaveLength(1);
  expect(check(annual).review).toBeEmpty();
  for (const other of [
    {...company, body:""}, {...company, url:"https://another.lacity.gov/supply"}, {...annual, url:operator},
    {...company, body:"Title: Search result\nURL: " + operator + "\n" + company.body},
    {...company, body:"URL: https://untrusted.invalid/file\n" + company.body},
    {...company, url: "https://www.microsoft.com/report"}, {...company, url: "https://www.equinix.com.evil.org/report"},
    {...company, url:"http://water.ca.gov/record"}, {...company, published:"2025-09-01"},
    {...company, published:"2026-12-15"}, {...company, published:undefined},
    {...company, body:company.body.replace("2025","2024")}, {...company, body:company.body.replace("1501", "1502")},
    {...company, body:company.body.replace("Equinix","Google")}, {...company, body:company.body.replace("CA","NV")},
  ]) expect(check(annual, other).claims).toBeEmpty();
});

test("one conflicting authoritative reading blocks an otherwise matching pair", () => {
  for (const other of [annual.body.replace("1,250", "2,250"), annual.body.replace("used", "withdrew")]) {
    const conflict = filing(other, state);
    for (const docs of [[annual, company, conflict], [conflict, company, annual]]) {
      const r = check(...docs);
      expect(r.claims).toBeEmpty();
      expect(r.review).toHaveLength(1);
      expect(r.review[0]).toMatchObject({ id, asOf:"2025-12-31", metric:"annualWaterMgy" });
    }
  }
});

test("ranges, malformed amounts, incomplete sentences and hypothetical or partial use remain unverified", () => {
  for (const body of [
    ...["used about", "could use", "used up to", "did not use", "used between 1 and", "used -", "used <"]
      .map(v => company.body.replace("used",v)),
    ...["00,12,1.25", "1–1.25", "1.25-1.25", "1.25 million to 1.25"].map(v=>company.body.replace("1.25",v)),
    company.body.replace("million","million imperial"), company.body.replace("water","water for cooling"),
    company.body.replace("In 2025", "In June 2025"), company.body.slice(0,-1), company.body.slice(0,-1) + "?",
  ]) expect(check(annual, {...company, body}).claims).toBeEmpty();
});

test("district sales, power plant waste, reservoirs and statewide averages are irrelevant", () => {
  // These are the types of false positives in the Homer City and Fargo originals.
  for (const text of [
    "A gas plant would discharge 6.84 million gallons per day of cooling tower wastewater.",
    "The district sells 4.6 million gallons of water every day.",
    "A nearby reservoir can hold 5 billion gallons of water.",
    "The soybean plant uses 500,000 gallons of water per day.",
    "Typical data centers use 5 million gallons of water per day.",
    "The county supplies the city with 1 MGD.",
  ]) {
    const r = check(filing(subject + ". " + text));
    expect(r.leads).toBeEmpty();
    expect(r.review).toBeEmpty();
    expect(r.claims).toBeEmpty();
  }
});

test("named hearings retain approximate estimates and explicit campus demand as leads only", () => {
  const hearing = filing("Vantage describes its Frontier data center. Once operational, Frontier is expected to use approximately 10.5 million gallons of water per year.", "https://capitol.texas.gov/exhibit");
  const estimate = assessSite("vantage-shackelford-frontier", [hearing], day);
  expect(estimate.leads).toHaveLength(1);
  expect(estimate.claims).toBeEmpty();
  const county = filing("Project Jupiter commitments. Operational potable water use for the full data center campus will average 20,000 gallons per day, peaking at 60,000 gallons per day.", "https://www.donaana.gov/commitments");
  const proposed = assessSite("project-jupiter-santa-teresa", [county], day);
  expect(proposed.leads).toHaveLength(1);
  expect(proposed.claims).toBeEmpty();
});
