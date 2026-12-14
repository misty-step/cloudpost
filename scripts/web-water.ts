import type { Original } from "./search.ts";
import type { Ambiguity, Finding } from "../src/data/publication.ts";
import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import registry from "../src/data/registry-details.json" with { type: "json" };
import { isCalendarDate } from "../src/shared/validate.ts";

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sites = ALL_INDEX_ITEMS.map(({id, city, state, operator}) => ({
  id, city, state, operator, address: (registry as Record<string, {streetAddress?: string}>)[id]?.streetAddress ?? "",
}));

// Search snippets and numbers with no subject, units, period, or precise
// building address cannot enter this path. Only complete positive sentences.
export function statements(body: string, operator: string, address: string, city: string) {
  if (!/^\d+ /.test(address) || !operator || /^registry|unknown|undisclosed/i.test(operator)) return [];
  const subject = escape(flat(operator)) + "(?:'s|’s)? data cent(?:er|re) at " + escape(flat(address)) + ",? (?:in )?" + escape(flat(city));
  const amount = "([0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?) (million )?(?:us )?gallons";
  const re = new RegExp("(?:^|[.!?] )(?:the )?" + subject + " (used|withdrew|consumed) " + amount +
    "(?: of water)? (?:in|during) (20[0-9]{2})\\.(?= |$)", "g");
  return Array.from(flat(body).matchAll(re), m => ({
    verb: m[1], value: Number(m[2].replaceAll(",", "")) / (m[3] ? 1 : 1000000), asOf: m[4] + "-12-31",
  }));
}

export function webWater(originals: Map<string, Original[]>, day: string) {
  const claims: Finding[] = [];
  const review: Ambiguity[] = [];
  for (const [id, docs] of originals) {
    const site = sites.find(s => s.id === id);
    if (!site || !site.address || sites.some(s => s.id !== id && s.state === site.state &&
      flat(s.city) === flat(site.city) && flat(s.address) === flat(site.address))) continue;
    const { operator, address, city } = site;
    const readings = docs.flatMap(({url, published, body}) => {
      const host = new URL(url).hostname;
      if (!url.startsWith("https://") || !host.endsWith(".gov") || !published ||
          !isCalendarDate(published) || published > day) return [];
      return statements(body, operator, address, city).filter(r => r.asOf <= published && r.value > 0)
        .map(r => ({ ...r, url, published, host, authority: host.split(".").slice(-2).join(".") }));
    }).sort((a,b) => b.asOf.localeCompare(a.asOf));
    const first = readings[0];
    if (!first) continue;
    const others = readings.filter(r => r.asOf === first.asOf && r.authority !== first.authority);
    if (!others.length) continue;
    const { value, asOf, verb, url, published, host } = first;
    if (readings.some(r => r.asOf === asOf && (r.value !== value || r.verb !== verb))) {
      review.push({id, asOf, metric:"annualWaterMgy", reason: "Government records disagree on the annual water figure for " + asOf, url});
      continue;
    }
    claims.push({
      id, method: "web", metric: "annualWaterMgy", value, asOf, reviewed: day, epistemic: "reported",
      basis: `The data center ${verb} ${value} million gallons in ${asOf.slice(0,4)}.`,
      identity: `Both agencies name ${operator} at ${address}, ${city}. The registry has one match.`,
      source: {url, title: "Annual water report for " + address, publisher: host, date: published, kind: "municipal_or_court_record"},
      corroboration: others[0].url,
    });
  }
  return {claims, review};
}
