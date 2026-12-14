import { ALL_INDEX_ITEMS } from "../src/data/index.ts";
import { siteAuthority, type Ambiguity, type Finding } from "../src/data/publication.ts";
import registry from "../src/data/registry-details.json" with { type: "json" };
import { STATE_NAMES } from "../src/shared/query.ts";
import { isCalendarDate, isSafeHttpUrl } from "../src/shared/validate.ts";
import type { Original } from "./search.ts";

type Lead = { url: string; excerpt: string; reason: string };
type Assessment = { claims: Finding[]; review: Ambiguity[]; leads: Lead[]; reason: string };
const words = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").trim();
const includes = (text: string, term: string) => !!term && (" " + text + " ").includes(" " + term + " ");
const abbreviations: Record<string, string> = {
  street: "st", road: "rd", avenue: "ave", boulevard: "blvd", parkway: "pkwy", drive: "dr",
  lane: "ln", place: "pl", highway: "hwy", court: "ct", way: "way", circle: "cir",
  north: "n", south: "s", east: "e", west: "w",
};
const address = (s: string) => words(s).split(" ").map(w => abbreviations[w] ?? w).join(" ");
const details = registry as Record<string, { streetAddress?: string }>;
const sites = ALL_INDEX_ITEMS.map(({ id, name, state, city, county, operator, mappedPolygonCount }) => {
  const brand = /^(?:unknown|undisclosed|registry)/i.test(operator) ? "" :
    words(operator.split(/\s*[(/]/)[0]).replace(/ (?:inc|llc|corp|ltd|corporation|platforms inc)$/, "");
  const project = words(name.match(/\bProject [A-Za-z][A-Za-z0-9-]+\b/i)?.[0] ??
    name.match(/"([^"]{5,40})"/)?.[1] ?? "");
  return { id, name, state, city: address(city), county: address(county), operator: address(brand), project,
    label: city + ", " + state,
    raw: details[id]?.streetAddress ?? "", street: address(details[id]?.streetAddress ?? ""),
    campus: /\bcampus\b/i.test(name), multiple: mappedPolygonCount > 1 };
});
type Site = typeof sites[number];

function identifiers(site: Site) {
  const { operator, city, state, street, project, county } = site;
  const peers = sites.filter(s => s.id !== site.id && s.state === state);
  const suffix = "(?: " + state.toLowerCase() + "| " + address(STATE_NAMES[state]) + ")?";
  const locations = [city, county && (county.endsWith(" parish") ? county : county + " county")].filter(Boolean);
  const region = "(?: in| near)? (?:" + locations.join("|") + ")" + suffix;
  const subjects: { rule: RegExp; label: string; shared: boolean }[] = [];
  const add = (pattern: string, label: string, shared: boolean) => {
    subjects.push({ rule: new RegExp("^(?:the )?(?:" + pattern + ")$"), label, shared });
  };
  // The full inventory determines uniqueness, including buildings already
  // covered by other collectors. A unit or suite is not a whole building.
  if (/^\d+ /.test(street) && !/\b(?:suite|ste|floor|unit|room)\b/.test(street) && operator) {
    const building = operator + "(?: s)? (?:data cent(?:er|re)|facility)";
    const location = street + region;
    add(building + "(?: located)? at " + location + "|at " + location + " (?:the )?" + building,
      site.raw + ", " + site.label, site.multiple || peers.some(s => s.street === street && s.city === city));
  }
  if (project) {
    const prefix = operator ? "(?:" + operator + "(?: s)? )?" : "";
    add(prefix + address(project) + "(?: (?:data center|data center campus|campus))?" + region,
      site.name + " in " + site.label, peers.some(s => s.project === project));
  }
  if (site.campus && operator && !city.includes(" county") && !site.name.includes("/")) {
    add(operator + "(?: s)? (?:data center )?campus" + region + "|" +
      operator + "(?: s)? " + city + " (?:data center )?campus" + suffix,
      site.name + " in " + site.label, peers.some(s => s.operator === operator && s.city === city));
  }
  return subjects;
}

function original(doc: Original) {
  if (!isSafeHttpUrl(doc.url) || typeof doc.body !== "string" || doc.url.length > 1500) return "";
  const u = new URL(doc.url);
  if (u.username || u.password || u.port || u.protocol !== "https:" ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return "";
  // Exa's fetch response has URL metadata. Exa search hits and snippets
  // use a different envelope and cannot serve as retrieved documents.
  if (/^(?:Title|Snippet|Highlights): /im.test(doc.body)) return "";
  const declared = doc.body.match(/^URL:\s*(\S+)/m)?.[1];
  if (declared && declared !== doc.url) return "";
  return doc.body.slice(0, 150000).replace(/^# [^\n]+\nURL: [^\n]+/,"").replace(/^URL: .*$/gm, "")
    .replace(/^(?:Published(?: Date)?|Date|Author|Posted|Issued): [^\n]*$/gim, "").replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#]/g, "").replace(/\s+/g, " ").trim();
}

function dated(doc: Original, day: string) {
  const header = doc.body.match(/^(?:Published(?: Date)?|Issued|Posted|Date):\s*(20\d\d-\d\d-\d\d)\b/im)?.[1];
  if (header && doc.published && header !== doc.published) return "";
  const date = doc.published ?? header;
  return date && isCalendarDate(date) && date <= day ? date : "";
}

function publisher(doc: Original, site: Site) {
  const domain = siteAuthority(doc.url);
  if (!domain || domain.endsWith(".gov")) return domain;
  const host = new URL(doc.url).hostname;
  if (!/^(?:(?:www|about|aws|sustainability|datacenters|news|blogs|investors)\.)?[^.]+\.[^.]+$/.test(host)) return "";
  const stem = domain.split(".")[0].replace(/[- ]/g, "").replace(/(?:datacenters|infra|dc)$/, "");
  const brand = site.operator.replaceAll(" ", "");
  return brand.startsWith(stem) && stem.length > 2 ? domain : "";
}

// Capture the complete amount before normalizing any punctuation. Decimal
// points, ranges and thousands separators must never yield a smaller suffix.
const volume = /(?<![\w.,+\-–—])(?<n>(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,6})?)\s*(?:(?<scale>thousand|million|billion) )?(?:U\.?S\.? )?(?<unit>gallons?|gal|kgal|mgd|mgy|gpd|gpy)\b(?: of (?<water>potable |fresh )?water)?(?:\s*(?:per |a |each |\/)\s*(?<period>day|year|annum|yr|d)| (?<adverb>annually|daily))?\b/gi;
const irrelevant = /\b(?:diesel|fuel|sewage|wastewater|effluent|outfall|fire ?(?:flow|protection|suppression)|reservoir|tanks?|generators?|pools?|stormwater|hydrants?|recharge|replenish(?:ed|ment)?|conservation|saved|avoided|reduced|households?|homes?|construction|dust control|per minute|gpm|industry|typical|nationwide)\b/i;
const action = / (used|consumed|withdrew|was billed for|averaged|is projected to use|is expected to use|will use|is permitted to use|is permitted to withdraw|is authorized to withdraw|water (?:use|consumption|withdrawals?|demand) (?:was|totaled|averaged|is projected to be|will be))(?: (an average of|a maximum of|a peak of|up to))?$/;
const leadingUse = /^(?:the )?((?:average daily |peak daily |annual |total )?water (?:use|consumption|withdrawals?|demand)) (?:for|at|of) (.+) (was|totaled|averaged|is projected to be|will be)$/;

function parse(sentence: string, amount: RegExpMatchArray, subjects: ReturnType<typeof identifiers>) {
  const parts = amount.groups!;
  const at = amount.index!;
  if (!sentence.trim().endsWith(".")) return;
  if (/[+\-–—<>~≈]\s*$/.test(sentence.slice(0, at))) return;
  let before = address(sentence.slice(0, at));
  let after = words(sentence.slice(at + amount[0].length));
  const prefix = before.match(/^(?:in |during |for )?(?:calendar year )?(20\d\d) /);
  if (prefix) before = before.slice(prefix[0].length);
  const full = /^(?:at full build out|at full buildout|once operational) /;
  const qualifier = (before + " ").match(full)?.[0] ?? (after + " ").match(full)?.[0];
  const stage = !qualifier ? "" : qualifier.startsWith("once") ? " once operational" : " at full build-out";
  before = before.replace(full, "");
  if (stage && full.test(after + " ")) after = (after + " ").replace(full, "").trim();
  const year = after.match(/^(?:in|during|for) (?:calendar year )?(20\d\d)$/)?.[1] ?? prefix?.[1];
  if (after && (!year || prefix)) return;
  const lead = before.match(leadingUse);
  const tail = before.match(action);
  if (!lead && !tail) return;
  const name = lead?.[2] ?? before.slice(0, tail!.index);
  const subject = subjects.find(s => s.rule.test(name));
  if (!subject) return;
  const verb = lead ? lead[1] + " " + lead[3] : tail![0];
  const permit = /permitted|authorized/.test(verb);
  const projection = permit || /expected|projected|will/.test(verb);
  if ((!projection && (!year || stage)) || (projection && !permit && !stage && !year)) return;
  const unit = parts.unit.toLowerCase();
  if (parts.scale && !/^(?:gallons?|gal)$/.test(unit)) return;
  const rate = (parts.period ?? parts.adverb ?? "").toLowerCase();
  const daily = /^(?:mgd|gpd)$/.test(unit) || /^(?:daily|day|d)$/.test(rate);
  const annual = /^(?:mgy|gpy)$/.test(unit) || /^(?:annually|year|yr|annum)$/.test(rate);
  if ((daily && annual) || (!daily && !annual && (!year || projection)) ||
      (daily && /annual/.test(verb)) || (!daily && /daily/.test(verb))) return;
  const peak = /peak|maximum/.test(verb);
  const avg = /average/.test(verb);
  if ((peak && avg) || (peak && !permit && !daily) || (!projection && /up to/.test(verb))) return;
  if (daily && !peak && !avg && !permit && !projection) return;
  if (/up to/.test(verb) && !permit) return;
  const factor = ({ million: 1, thousand: .001, billion: 1000 } as Record<string, number>)[parts.scale?.toLowerCase()] ??
    (unit.startsWith("m") ? 1 : unit === "kgal" ? .001 : .000001);
  const value = Number((Number(parts.n.replaceAll(",", "")) * factor).toPrecision(15));
  if (!(value > 0 && Number.isFinite(value)) || parts.n.replace(/[^0-9]/g, "").length > 15) return;
  const meaning = /withdr/.test(verb) ? "withdrawal" : /consum/.test(verb) ? "consumption" :
    /billed/.test(verb) ? "billed supply" : /demand/.test(verb) ? "demand" : "use";
  const scope = (permit ? "permitted " : projection ? "projected " : "") +
    (daily ? (peak ? "peak daily " : avg ? "average daily " : "daily ") : "annual ") +
    (parts.water?.toLowerCase() ?? "") + "water " + meaning;
  return { subject, projection, permit, value, scope, year, stage,
    metric: daily ? "peakOrAvgWaterMgd" as const : "annualWaterMgy" as const };
}

type Reading = NonNullable<ReturnType<typeof parse>> & Lead & {
  authority: string; published: string; civic: boolean; body: string;
};

function evidence(id: string, day: string, a: Reading, b: Reading): Finding {
  const period = (a.year ? " in " + a.year : "") + a.stage;
  const label = a.scope[0].toUpperCase() + a.scope.slice(1);
  const publisher = new URL(a.url).hostname;
  return {
    id, method: "site", metric: a.metric, value: a.value, reviewed: day, corroboration: b.url,
    asOf: a.projection ? a.published : a.year + "-12-31",
    ...(a.projection && { projection: true }),
    epistemic: a.permit ? "permitted" : a.projection ? "filed" : "reported",
    basis: label + period + (a.permit ? " is limited to " : a.projection ? " is " : " was ") +
      a.value + " million gallons" + (a.metric === "annualWaterMgy" ? "." : " per day."),
    identity: "Both records identify " + a.subject.label + ". The registry matches one site.",
    source: { url: a.url, publisher, title: label + " for " + a.subject.label, date: a.published,
      kind: "municipal_or_court_record" },
  };
}

export function assessSite(id: string, docs: Original[], day: string): Assessment {
  const site = sites.find(s => s.id === id);
  const result: Assessment = { claims: [], review: [], leads: [], reason: "No readable original document." };
  if (!site || !isCalendarDate(day)) return { ...result, reason: "Unknown site or invalid review date." };
  const subjects = identifiers(site);
  const readings: Reading[] = [];
  const leads = new Map<string, Lead>();
  for (const doc of docs) {
    const body = original(doc);
    if (!body) continue;
    result.reason = "No attributable water quantity in the documents checked.";
    const published = dated(doc, day);
    const authority = publisher(doc, site);
    const civic = new URL(doc.url).hostname.endsWith(".gov");
    // Restrict quantities to their sentence. A nearby city or a page title
    // may suggest a useful lead but cannot supply the subject of a claim.
    const page = address(body);
    const alias = address(site.project.replace(/^project /, ""));
    // A named project or an address in a filing can guide follow-up. Keep
    // this weaker evidence out of the subject used to publish a measurement.
    const aliasOnPage = alias.length >= 4 && (includes(page, address(site.project)) ||
      includes(page, site.operator.replace(/ data centers$/, "")) && includes(page, alias));
    const namedPage = aliasOnPage || includes(page, site.street) || (
      site.operator && includes(page, site.operator) && includes(page, site.county) &&
      includes(page, address(site.name).replace(site.county + " ", "")));
    const sentences = body.replace(/\b(St|Ave|Rd|Blvd|Dr|Ln|Pkwy)\.(?=[, ])/gi, "$1")
      .split(/(?<=[.!?])\s+|[;|❑•]/);
    for (const [i, sentence] of sentences.entries()) {
      if (sentence.length > 900 || irrelevant.test(sentence)) continue;
      const amounts = Array.from(sentence.matchAll(volume));
      if (!amounts.length) continue;
      const previous = sentences[i - 1] ?? "";
      const generic = /^(?:(?:in |during )?20\d\d,? )?(?:it|the (?:data cent(?:er|re)|facility|campus|project)) /i;
      const context = address((generic.test(sentence) && previous.length < 300 ? previous + " " : "") + sentence);
      const near = includes(context, site.city) || includes(context, site.county);
      const projectDemand = namedPage && (
        (aliasOnPage && includes(context, alias)) ||
        /\b(?:full data center (?:campus|buildout)|operational (?:potable )?water use|data center s water demand)\b/.test(context) ||
        /\b(?:capacity agreement|peak demand)\b/.test(context) && /\b(?:reserve|reserved)\b/.test(context));
      const relevant = projectDemand || includes(context, site.street) || includes(context, address(site.project)) ||
        near && includes(context, site.operator) && /\b(?:data cent(?:er|re)|campus)\b/.test(context);
      if (!relevant || !/\b(?:water|consumed|withdrew|withdrawals?|mgd|mgy|gpd)\b/i.test(sentence)) continue;
      // Resolve a pronoun only after a complete identity statement that
      // independently passes the same registry check as a direct subject.
      const anchor = previous.length < 300 ? address(previous).replace(" is located at ", " at ") : "";
      const resolved = generic.test(sentence) && subjects.some(s => s.rule.test(anchor))
        ? sentence.replace(/^(?:(in |during )?(20\d\d),? )?(it|the (?:data cent(?:er|re)|facility|project)) /i,
            (_, prep, year) => (year ? (prep ?? "") + year + " " : "") + anchor + " ")
        : sentence;
      const reading = amounts.length === 1 ? parse(resolved, resolved.matchAll(volume).next().value!, subjects) : undefined;
      const reason = !reading ? "Site, scope or reporting period needs confirmation." :
        !authority ? "No approved primary publisher." :
        !published || (!reading.projection && reading.year! + "-12-31" > published) ?
          "The source date does not confirm the period." :
        reading.subject.shared ? "More than one building or registry entry could share this figure." :
        "No independent matching record.";
      const lead = { url: doc.url, excerpt: sentence.trim().slice(0, 450), reason };
      leads.set(doc.url + sentence, lead);
      if (!reading || !authority || !published ||
          (!reading.projection && reading.year! + "-12-31" > published)) continue;
      if (reading.subject.shared) {
        result.review.push({ id, url: doc.url, reason, metric: reading.metric,
          asOf: reading.projection ? published : reading.year + "-12-31" });
      } else {
        readings.push({ ...reading, ...lead, authority, civic, published, body });
      }
    }
  }
  readings.sort((a, b) => Number(a.projection) - Number(b.projection) ||
    (b.year ?? "").localeCompare(a.year ?? "") || b.published.localeCompare(a.published) || a.url.localeCompare(b.url));
  for (const a of readings) {
    if (!a.civic || result.claims.some(c => c.metric === a.metric) ||
        result.review.some(r => r.metric === a.metric)) continue;
    const samePeriod = readings.filter(b => b.metric === a.metric && b.year === a.year &&
      b.projection === a.projection && b.stage === a.stage);
    if (samePeriod.some(b => b.value !== a.value || b.scope !== a.scope)) {
      result.review.push({ id, url: a.url, reason: "Documents differ on the quantity or scope for this period.",
        metric: a.metric, asOf: a.projection ? a.published : a.year + "-12-31" });
      continue;
    }
    const other = samePeriod.find(b => b.authority !== a.authority && a.subject.label === b.subject.label &&
      words(b.body) !== words(a.body));
    if (other) result.claims.push(evidence(id, day, a, other));
  }
  const published = new Set(result.claims.flatMap(c => [c.source.url, c.corroboration]));
  result.review = [...new Map(result.review.map(r => [r.reason + r.metric + r.asOf, r])).values()];
  result.leads = [...leads.values()].filter(l => !published.has(l.url) &&
    !result.review.some(r => r.url === l.url)).slice(0, 12);
  result.reason = result.claims.length ? "Confirmed by two independent publishers." :
    result.review[0]?.reason ?? result.leads[0]?.reason ?? result.reason;
  return result;
}
