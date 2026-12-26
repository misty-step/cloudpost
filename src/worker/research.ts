import type { D1Database } from "@cloudflare/workers-types";
import type { FacilityRecord, RatingScope } from "../shared/types.ts";
import { isCalendarDate } from "../shared/validate.ts";
import { getFacilityRecordById } from "../data/catalog.ts";
import { recordToIndexItem } from "../data/recordToIndexItem.ts";

import { applyFindings, publish, type Ambiguity, type Finding } from "../data/publication.ts";

const endpoint = "https://raw.githubusercontent.com/misty-step/cloudpost/codex/nightly-evidence/latest.json";
interface Observation { id: string; scope: RatingScope; url: string; value: number }
interface Receipt { day: string; run: string; counts: Record<string, number>; ratings: Observation[]; findings?: Finding[]; review?: Ambiguity[] }
interface Confirmed extends Observation { day: string }
interface Snapshot extends Receipt { confirmed: Confirmed[] }

function approved(row: Observation) {
  const site = getFacilityRecordById(row.id);
  const rating = site?.power.ratedMw;
  if (!site || !rating?.value || rating.scope !== row.scope || rating.epistemic !== "disclosed") return false;
  const source = site.sources.find(s => s.id === rating.sourceId);
  if (!source || source.url !== row.url || source.kind !== "operator_disclosure") return false;
  if (!(row.scope === "it" && row.url.startsWith("https://www.databank.com/data-centers/")) &&
      !(row.scope === "utility" && row.url.startsWith("https://www.digitalrealty.com/data-centers/"))) return false;
  // Large changes, unit shifts and missing values require manual review.
  return Number.isFinite(row.value) && Math.abs(row.value / rating.value - 1) <= 0.25;
}

export function nextSnapshot(receipt: Receipt, previous?: Snapshot): Snapshot {
  const { day, run, counts, ratings } = receipt;
  if (!isCalendarDate(day) || !/^\d{1,15}$/.test(run) ||
      !Array.isArray(ratings) || ratings.length > 1000 || counts?.matched !== ratings.length ||
      Object.values(counts).some(n => !Number.isSafeInteger(n) || n < 0) ||
      new Set(ratings.map(r => r.id)).size !== ratings.length) throw new Error("Invalid nightly receipt");

  const confirmed = new Map(previous?.confirmed.map(row => [row.id, row]));
  // Only independently repeated observations on successive UTC days qualify.
  if (previous && Date.parse(day) - Date.parse(previous.day) === 86400000) {
    const prior = new Map(previous.ratings.map(row => [row.id, row]));
    for (const row of ratings) {
      const old = prior.get(row.id);
      if (!old || old.url !== row.url || old.scope !== row.scope || old.value !== row.value || !approved(row)) continue;
      const base = getFacilityRecordById(row.id)!.power.ratedMw!;
      const current = confirmed.get(row.id);
      if (current && Math.abs(row.value / current.value - 1) > 0.25) continue;
      if (row.value === base.value) confirmed.delete(row.id);
      else if (confirmed.get(row.id)?.value !== row.value) confirmed.set(row.id, { ...row, day });
    }
  }
  const { findings = [], review = [] } = receipt;
  if (!Array.isArray(findings) || findings.length > 10000 || !Array.isArray(review) || review.length > 5000 ||
      new Set(findings.map(f => f.id + "/" + f.metric)).size !== findings.length) throw new Error("Invalid findings list");
  const verified = publish(day, previous?.findings ?? [], findings, review);
  if (verified.rejected) throw new Error("Untrusted research findings");
  return { day, run, counts, ratings, confirmed: [...confirmed.values()], findings: verified.findings, review: verified.review };
}

async function readSnapshot(db: D1Database): Promise<Snapshot | undefined> {
  const json = await db.prepare(
    "SELECT snapshot_json FROM research_snapshots ORDER BY day DESC, run_id DESC LIMIT 1",
  ).first<string>("snapshot_json");
  return json ? JSON.parse(json) : undefined;
}

export async function importResearch(db: D1Database) {
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(12000), redirect: "manual" });
  if (!response.ok) throw new Error("Research receipt HTTP " + response.status);
  const receipt = await response.json() as Receipt;
  const age = Date.now() - Date.parse(receipt.day);
  if (age < 0 || age > 48 * 3600000) throw new Error("Research receipt out of date");
  const latest = await readSnapshot(db);
  if (latest && (receipt.day < latest.day || Number(receipt.run) <= Number(latest.run))) return;
  const snapshot = nextSnapshot(receipt, latest);
  await db.prepare("INSERT OR IGNORE INTO research_snapshots (run_id, day, snapshot_json) VALUES (?, ?, ?)")
    .bind(Number(snapshot.run), snapshot.day, JSON.stringify(snapshot)).run();
  cached = undefined;
}

export function confirmedRecords(snapshot: Snapshot) {
  const records = new Map<string, FacilityRecord>();
  for (const row of snapshot.confirmed) {
    if (!approved(row)) continue;
    const site = structuredClone(getFacilityRecordById(row.id)!);
    const rating = site.power.ratedMw!;
    if (rating.asOf >= row.day) continue;
    const source = site.sources.find(s => s.id === rating.sourceId)!;
    const label = row.scope === "it" ? "critical IT load" : "utility capacity";
    rating.value = row.value;
    rating.basis = `${source.publisher} lists ${row.value} MW of ${label} for ${source.title.split(" | ")[0]}. Confirmed on two consecutive days.`;
    rating.asOf = source.date = row.day;
    if ((site.lastUpdated ?? "") < row.day) site.lastUpdated = row.day;
    records.set(row.id, site);
  }
  return applyFindings(snapshot.findings ?? [], records);
}

async function load(db: D1Database) {
  const snapshot = await readSnapshot(db);
  if (!snapshot) return undefined;
  const { day, run, counts } = snapshot;
  const records = confirmedRecords(snapshot);
  const index = new Map([...records].map(([id, site]) => [id, recordToIndexItem(site)]));
  return { records, index, report: { day, counts, run: "https://github.com/misty-step/cloudpost/actions/runs/" + run,
    updatedRatings: snapshot.confirmed.filter(r => records.has(r.id)).map(r => r.id),
    findings: (snapshot.findings ?? []).filter(f => records.get(f.id)?.sources.some(s => s.id === "nightly-" + f.metric))
      .map(f => {
        const { name, county, state } = records.get(f.id)!;
        return { ...f, name, county, state };
      }), review: snapshot.review ?? [] } };
}

// Cache data only, never a pending operation from another Worker request.
let cached: { until: number; data: Awaited<ReturnType<typeof load>> } | undefined;

export async function liveResearch(db: D1Database) {
  if (cached && cached.until > Date.now()) return cached.data;
  try {
    const data = await load(db);
    cached = { until: Date.now() + 300000, data };
    return data;
  } catch {
    return cached?.data;
  }
}
