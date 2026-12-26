import { addEvidence, type SiteEvidence } from "./evidence.ts";
import { getFacilityRecordById } from "./catalog.ts";
import type { FacilityRecord } from "../shared/types.ts";
import { isCalendarDate, isSafeHttpUrl } from "../shared/validate.ts";

const cities = ["data.cityofchicago.org", "data.lacity.org", "data.cityofnewyork.us", "cos-data.seattle.gov", "data.kcmo.org", "data.sanjoseca.gov"];
const bills = ["www.datacenterwaterleaks.com"];
const hosts = {
  bills, cities,
  benchmarks: [...cities, ...bills, "www.energy.ca.gov"],
  reports: ["efiling.energy.ca.gov", "files.ceqanet.lci.ca.gov", "www.elpasotexas.gov"],
  operator: ["www.digitalrealty.com"],
  bulk_catalog: [...cities],
  bulk_city: ["services.arcgis.com", "maps2.dcgis.dc.gov"],
  bulk_operator: ["sustainability.google", "sustainability.atmeta.com", "cdn-dynmedia-1.microsoft.com"],
  bulk_utility: bills,
  bulk_meter: ["www.thedalles.gov"],
  agreement: ["pineislandmn.gov"],
  planning: ["apps.dca.ga.gov", "www.hanovercounty.gov"], utility: ["greatsaltlakenews.org"],
  web: [], site: [], georgia: ["apps.dca.ga.gov"], supplement: ["www.cowetaprojectsail.com"],
};

export interface Finding extends SiteEvidence {
  method: keyof typeof hosts;
  identity: string;
  corroboration?: string;
}
export interface Ambiguity { id: string; reason: string; url: string; metric?: Finding["metric"]; asOf?: string }

function trusted(url: string) {
  if (typeof url !== "string" || url.length > 1500 || !isSafeHttpUrl(url)) return "";
  const parsed = new URL(url);
  return parsed.protocol === "https:" && !parsed.port && !parsed.username && !parsed.password ? parsed.hostname : "";
}

const operatorDomains = [
  "google.com", "sustainability.google", "aboutamazon.com", "amazon.com", "microsoft.com",
  "meta.com", "atmeta.com", "equinix.com", "digitalrealty.com", "databank.com", "cyrusone.com",
  "qtsdatacenters.com", "stackinfra.com", "vantage-dc.com", "aligneddc.com", "flexential.com",
  "coresite.com", "ironmountain.com", "edgeconnex.com", "tierpoint.com", "switch.com", "centersquaredc.com", "oracle.com",
];

export function siteAuthority(url: string) {
  const h = trusted(url);
  if (h.endsWith(".gov")) return h.split(".").slice(-2).join(".");
  const domain = operatorDomains.find(d => h === d || h.endsWith("." + d));
  if (domain === "amazon.com" && !["aws.amazon.com", "sustainability.aboutamazon.com"].includes(h)) return "";
  if (domain === "aboutamazon.com") return "amazon.com";
  if (domain === "sustainability.google") return "google.com";
  if (domain === "atmeta.com") return "meta.com";
  return domain ?? "";
}

function text(value: unknown) {
  return typeof value === "string" && !!value.trim() && value.length <= 1200;
}

// The publisher and the Worker both check the data contract. The collection
// job verifies the physical match and the original units before creating it.
export function validFinding(f: Finding, day: string) {
  if (!f || !getFacilityRecordById(f.id) || !f.source || !Object.hasOwn(hosts, f.method) ||
      ![f.basis, f.identity, f.source.title, f.source.publisher].every(text) ||
      ![f.reviewed, f.asOf, f.source.date].every(d => isCalendarDate(d) && d <= f.reviewed) ||
      f.reviewed > day || f.source.date < f.asOf || !Number.isFinite(f.value) || f.value < 0 ||
      (f.projection !== undefined && typeof f.projection !== "boolean")) return false;
  const host = trusted(f.source.url);
  if (f.method === "utility") {
    return !f.projection && !f.scope && f.metric === "annualWaterMgy" && f.value > 0 &&
      f.epistemic === "reported" && f.source.kind === "public_reporting" &&
      f.id === "im3-ut-ebay" && f.asOf === "2025-09-30" && f.source.date === "2026-01-14" &&
      f.source.url === "https://greatsaltlakenews.org/latest-news/salt-lake-tribune/can-utah-become-a-data-center-hub-without-draining-its-water-supply" &&
      f.corroboration === "https://www.utah.gov/pmn/files/1414237.pdf#page=14";
  }
  if (f.method === "georgia" || f.method === "planning" || f.method === "agreement" || f.method === "supplement") {
    if (!f.projection || f.scope || f.metric !== "peakOrAvgWaterMgd" || f.value <= 0 ||
        f.source.date !== f.asOf || !f.corroboration) return false;
    if (f.method !== "supplement") {
      if (f.epistemic !== "filed" || f.source.kind !== "municipal_or_court_record") return false;
      if (f.method === "agreement") return f.id === "im3-mn-project-skyway" &&
        f.source.url === "https://pineislandmn.gov/skyway" &&
        f.corroboration === "https://pineislandskyway.com/frequently-asked-questions/";
      const stateForm = "https://apps.dca.ga.gov/DRI/AdditionalForm.aspx?driid=";
      if (f.method === "planning") {
        if (f.id === "openai-project-camellia-effingham") return f.source.url === stateForm + "4801" &&
          f.corroboration === "https://www.wtoc.com/2026/09/16/state-reveals-full-dri-report-openais-data-center-project/";
        return f.id === "tract-hanover-tech-park" &&
          f.source.url === "https://www.hanovercounty.gov/DocumentCenter/View/10675/4-Tract-Presentation-March-2024#page=7" &&
          f.corroboration === "https://virginiamercury.com/2024/12/03/data-centers-approved-solar-farms-rejected-what-is-going-on-in-rural-virginia/";
      }
      const regional = "https://documents.atlantaregional.com/Land%20Use/Reviews/";
      if (f.id === "im3-ga-dc-blox") return f.source.url === stateForm + "4112" &&
        f.corroboration === regional + "ID5407/2024%20DC%20Blox%20ATL%20West%20Data%20Center%20DRI%204112%20-%20Final%20Report.pdf#page=3";
      return f.id === "im3-ga-westlake-data-center" && f.source.url === stateForm + "4256" &&
        f.corroboration === regional + "ID5475/2024%20Vantage%20Data%20Center%20-%20Westlake%20DRI%204256%20-%20Preliminary%20Report%20and%20Comments%20Request.pdf#page=1";
    }
    return f.id==="prologis-project-sail-coweta" && f.epistemic==="disclosed" && f.source.kind==="operator_disclosure" &&
      f.source.url==="https://www.cowetaprojectsail.com/coweta-lp/" &&
      f.corroboration==="https://chattahoochee.org/wp-content/uploads/2026/03/Project-Sail-Fact-Sheet-March-2026.pdf#page=2";
  }
  if (f.method === "site") {
    const second = siteAuthority(f.corroboration ?? "");
    if (!host.endsWith(".gov") || !second || second === siteAuthority(f.source.url) ||
        f.source.kind !== "municipal_or_court_record" || f.value <= 0 || f.scope ||
        !["annualWaterMgy", "peakOrAvgWaterMgd"].includes(f.metric)) return false;
    return f.projection ? f.asOf === f.source.date && ["filed","permitted"].includes(f.epistemic) :
      f.asOf.endsWith("-12-31") && f.epistemic === "reported";
  }
  if (f.method === "web") {
    const other = trusted(f.corroboration ?? "");
    return host.endsWith(".gov") && other.endsWith(".gov") && host.split(".").slice(-2).join(".") !== other.split(".").slice(-2).join(".") &&
      f.metric === "annualWaterMgy" && f.value > 0 && f.epistemic === "reported" && !f.projection &&
      f.source.kind === "municipal_or_court_record" && !f.scope && f.asOf.endsWith("-12-31");
  }
  if (f.method === "bulk_meter") {
    const permits: Record<string,string> = {
      "im3-or-google-data-center-the-dalles-oregon": "33-0022",
      "im3-or-google-taylor-lake-data-center": "33-0028",
    };
    const permit = permits[f.id];
    return !!permit && !f.projection && !f.scope && f.epistemic === "filed" && f.value > 0 &&
      f.metric === "annualWaterMgy" && f.asOf.endsWith("-12-31") &&
      f.source.kind === "municipal_or_court_record" && hosts.bulk_meter.includes(host) &&
      /^\/departments\/city%20clerk\/Data%20Center%20Webpages\/Google%20Water%20Meter%20Readings[^/]*\.xlsx$/i.test(new URL(f.source.url).pathname) &&
      f.corroboration === "https://www.datacenterpermits.org/reports/or-permit-record-2026-09/#p-" + permit + "-st-01-%C2%B7-standard-acdp";
  }
  if (f.method.startsWith("bulk_")) {
    if (f.scope || f.corroboration || f.projection || f.value <= 0 || f.metric !== "annualWaterMgy") return false;
    const approved = (hosts[f.method] as string[]).includes(host);
    if (!approved && !(f.method === "bulk_catalog" && host.endsWith(".gov"))) return false;
    const { pathname, hash, search } = new URL(f.source.url);
    if (f.method === "bulk_operator") return f.epistemic === "disclosed" && f.source.kind === "operator_disclosure" &&
      f.asOf.endsWith(host.endsWith(".microsoft.com") ? "-06-30" : "-12-31") && /^#page=\d+$/.test(hash);
    if (!f.asOf.endsWith("-12-31")) return false;
    if (f.method === "bulk_utility") return f.epistemic === "reported" && f.source.kind === "public_reporting" &&
      f.source.url === "https://www.datacenterwaterleaks.com/data/wateruse.csv";
    if (f.epistemic !== "filed" || f.source.kind !== "municipal_or_court_record" || !search) return false;
    if (f.method === "bulk_catalog") return /^\/resource\/[a-z0-9]{4}-[a-z0-9]{4}\.json$/.test(pathname);
    return (host === "services.arcgis.com" && pathname.startsWith("/fLeGjb7u4uXqeF9q/arcgis/rest/services/") ||
      host === "maps2.dcgis.dc.gov" && pathname.startsWith("/DCGIS/rest/services/DCGIS_DATA/Environment_Energy_WebMercator/FeatureServer/")) &&
      pathname.endsWith("/query");
  }
  if (!(hosts[f.method] as string[]).includes(host) || f.corroboration) return false;
  if (f.method === "operator") return f.metric === "ratedMw" && f.value > 0 && f.scope === "utility" &&
    !f.projection && f.epistemic === "disclosed" && f.source.kind === "operator_disclosure" &&
    f.source.url.startsWith("https://www.digitalrealty.com/data-centers/");
  if (f.scope || !["annualWaterMgy", "peakOrAvgWaterMgd", "annualElectricityMwh"].includes(f.metric)) return false;
  if (f.method === "reports") {
    // The approved filings cover forecasts and a future municipal limit only.
    if (!f.projection || f.value <= 0 || f.asOf !== f.source.date) return false;
    if (host === "www.elpasotexas.gov") return f.id === "im3-tx-meta-el-paso-data-center" &&
      f.metric === "peakOrAvgWaterMgd" && f.epistemic === "permitted" && f.source.kind === "municipal_or_court_record";
    return f.metric === "annualWaterMgy" && f.epistemic === "filed" &&
      (host === "files.ceqanet.lci.ca.gov" ? f.id === "im3-ca-coresite-sv9" && f.source.kind === "municipal_or_court_record"
        : f.id === "im3-ca-edgecore-silicon-valley" && f.source.kind === "regulatory_filing");
  }
  if (f.projection || f.metric === "peakOrAvgWaterMgd") return false;
  if (bills.includes(host)) return f.asOf === new Date(Date.UTC(Number(f.asOf.slice(0,4)), Number(f.asOf.slice(5,7)), 0)).toISOString().slice(0,10) &&
    f.source.url === "https://www.datacenterwaterleaks.com/data/wateruse.csv" &&
    f.epistemic === "reported" && f.metric === "annualWaterMgy" && f.source.kind === "public_reporting";
  return f.asOf.endsWith("-12-31") && ["filed", "reported", "measured"].includes(f.epistemic) &&
    ["regulatory_filing", "municipal_or_court_record"].includes(f.source.kind);
}

function metricOf(site: FacilityRecord, metric: Finding["metric"]) {
  return metric === "ratedMw" || metric === "annualElectricityMwh" ? site.power[metric] : site.waterAndCooling[metric];
}

const key = (f: Finding) => f.id + "/" + f.metric;
const same = (a: Finding, b: Finding) => a.value === b.value && !!a.projection === !!b.projection && a.scope === b.scope;

export function publish(day: string, prior: Finding[], candidates: Finding[], disputed: Ambiguity[] = []) {
  const current = new Map<string, Finding>();
  const groups = new Map<string, Finding[]>();
  const review = new Map<string, Ambiguity>();
  const changes: Finding[] = [];
  let rejected = 0;
  const disputedPeriods = new Set<string>();
  const disputedDocuments = new Set<string>();
  function flag(issue: Ambiguity) {
    if (!getFacilityRecordById(issue.id) || !text(issue.reason) || !trusted(issue.url)) return;
    review.set([issue.id, issue.metric, issue.asOf, issue.reason, issue.url].join("/"), issue);
    disputedDocuments.add(issue.id + "/" + issue.url);
    if (issue.metric && issue.asOf && isCalendarDate(issue.asOf))
      disputedPeriods.add([issue.id, issue.metric, issue.asOf].join("/"));
  }
  disputed.forEach(flag);
  for (const f of prior) {
    if (!validFinding(f, day)) throw new Error("Invalid prior finding");
    current.set(key(f), f);
  }
  for (const f of candidates) {
    if (!validFinding(f, day)) { rejected++; continue; }
    const rows = groups.get(key(f)) ?? [];
    rows.push(f);
    groups.set(key(f), rows);
  }
  for (const [k, rows] of groups) {
    // Prefer a completed observation over any forecast. Never resolve
    // conflicting claims for the same period by input order.
    rows.sort((a,b) => Number(!!a.projection) - Number(!!b.projection) || b.asOf.localeCompare(a.asOf));
    const f = rows[0];
    // A matching document or an explicit dispute for this metric and period
    // blocks the candidate, even when a different collector also found it.
    if (disputedPeriods.has(k + "/" + f.asOf) || disputedDocuments.has(f.id + "/" + f.source.url)) continue;
    const conflict = (reason: string) => flag({ id: f.id, reason, url: f.source.url });
    const site = getFacilityRecordById(f.id)!;
    const base = metricOf(site, f.metric);
    const old = current.get(k);
    const before = old ?? base;
    if (before?.value != null && !before.projection && (f.projection || before.asOf > f.asOf)) continue;
    if (rows.some(r => r.asOf === f.asOf && !same(r, f))) {
      conflict("Sources disagree on the quantity or scope for " + f.asOf);
      continue;
    }
    if (before?.value != null && !!before.projection === !!f.projection) {
      if (before.asOf > f.asOf) continue;
      if (before.asOf === f.asOf) {
        if (before.value !== f.value) conflict("A published figure differs for " + f.asOf);
        else if (old && same(old,f) && old.method === f.method && old.source.url === f.source.url &&
          old.epistemic === f.epistemic && old.identity !== f.identity) {
          // A better explanation of the same match is not a new measurement.
          current.set(k, { ...old, identity: f.identity });
        }
        continue;
      }
      const previousUrl = old?.source.url ?? site.sources.find(s => s.id === base?.sourceId)?.url;
      if (trusted(previousUrl ?? "") !== trusted(f.source.url) || f.metric === "ratedMw") {
        if (before.value !== f.value) conflict("The source or rating changed for a published figure");
        continue;
      }
    }
    current.set(k, f);
    changes.push(f);
  }
  return { findings: [...current.values()], changes, review: [...review.values()], rejected };
}

const confirmationTitles: Partial<Record<Finding["method"], string>> = {
  bulk_meter: "Oregon permit and service address",
  planning: "Local reporting on the proposal",
  georgia: "Regional planning review",
  utility: "South Jordan council packet",
  agreement: "Developer’s project FAQ",
  supplement: "Chattahoochee Riverkeeper fact sheet",
};

export function applyFindings(findings: Finding[], records = new Map<string, FacilityRecord>()) {
  for (const f of findings) {
    const site = records.get(f.id) ?? structuredClone(getFacilityRecordById(f.id)!);
    const base = metricOf(site, f.metric);
    if (base?.value != null && !base.projection && (f.projection || base.asOf >= f.asOf)) continue;
    addEvidence(site, { ...f, basis: f.basis + " " + f.identity }, "nightly");
    if (f.corroboration) site.sources.push({ id: "confirmation-" + f.metric,
      title: confirmationTitles[f.method] ?? "Supporting source", publisher: trusted(f.corroboration),
      url: f.corroboration, date: f.reviewed, kind: f.method === "bulk_meter" || f.method === "supplement" || f.method === "planning" ? "public_reporting" :
        f.method === "georgia" || trusted(f.corroboration).endsWith(".gov") ? "municipal_or_court_record" : "operator_disclosure" });
    records.set(f.id, site);
  }
  return records;
}
