import { expect, test } from "bun:test";
import { discoverOperator } from "../scripts/discover_operator.ts";
import { validFinding } from "../src/data/publication.ts";

const day = "2026-12-14";
const field = (value: string) => [{ value }];
const html = (data: unknown) =>
  '<script id="__NEXT_DATA__" type="application/json">' +
  JSON.stringify({ props: { pageProps: { data } } }) + "</script>";

// Synthetic exact match for the registry. The operator's actual page can
// disagree, which must never result in a reassignment to a neighbouring site.
const facility = {
  country: "USA", title: "SJC15", node_id: "2454",
  "url-alias": "/data-centers/americas/silicon-valley/sjc15",
  field_site_code_location: field("SJC15"), field_utility_power_capacity: field("4500"),
  field_latitude: field("37.375"), field_longitude: field("-121.954"),
};
const specification = { ...facility, field_address_location: field("<p>1500 Space Park Dr., Santa Clara, CA 95054</p>") };

function discover(detail: unknown, facilities = [facility]) {
  return discoverOperator(day, async url => url.endsWith("/data-centers") ? html({ facilities }) : html(detail));
}

test("a verified operator match publishes kW as a utility rating only", async () => {
  const { claims, review, failures } = await discover(specification);
  expect(review).toEqual([]);
  expect(failures).toEqual([]);
  expect(claims).toHaveLength(1);
  expect(claims[0]).toMatchObject({
    id: "im3-ca-digital-realty-silicon-valley-sjc15", method: "operator",
    value: 4.5, metric: "ratedMw", scope: "utility", epistemic: "disclosed",
  });
  expect(validFinding(claims[0], day)).toBe(true);
});

test("reject neighbouring addresses, wrongly linked pages, conflicting capacity or duplicate codes", async () => {
  for (const change of [
    { field_address_location: field("<p>1201 Comstock Street, Santa Clara, CA 95054</p>") },
    { field_address_location: field("<p>1500 Space Park Drive Bldg A, Santa Clara, CA 95054</p>") },
    { title: "SJC16" }, { node_id: "2500" }, { field_latitude: field("37.390") },
    { field_utility_power_capacity: field("5000") },
  ]) {
    const result = await discover({ ...specification, ...change });
    expect(result.claims).toEqual([]);
    expect(result.review.length).toBeGreaterThan(0);
  }
  expect((await discover(specification, [facility, facility])).claims).toEqual([]);
});

test("unavailable, unparseable and incomplete pages record failures without human review", async () => {
  for (const content of ["Forbidden", html({}), html({ ...specification, field_utility_power_capacity: [] })]) {
    const result = await discoverOperator(day, async url => url.endsWith("/data-centers") ?
      html({ facilities: [facility] }) : content);
    expect(result.claims).toEqual([]);
    expect(result.review).toEqual([]);
    expect(result.failures).toHaveLength(1);
  }
  const result = await discoverOperator(day, async () => { throw new Error("HTTP 403"); });
  expect(result.failures[0]).toContain("403");
  expect(result.claims).toEqual([]);
  expect(result.review).toEqual([]);
});

test("never fetch untrusted paths, distant sites or previously published ratings", async () => {
  const calls: string[] = [];
  const result = await discoverOperator(day, async url => {
    calls.push(url);
    return html({ facilities: [
      { ...facility, "url-alias": "//another.example/sjc15" },
      { ...facility, field_longitude: field("-122.9") },
      { ...facility, title: "PHX15", "url-alias": "/data-centers/americas/phoenix/phx15",
        field_site_code_location: field("PHX15"), field_longitude: field("-111.886626"), field_latitude: field("33.274974") },
    ] });
  });
  expect(calls).toEqual(["https://www.digitalrealty.com/data-centers"]);
  expect(result).toEqual({ claims: [], review: [], failures: [] });
});
