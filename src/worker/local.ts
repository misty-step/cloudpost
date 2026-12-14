import { communities, localArea } from "../shared/query.ts";
import { isCalendarDate, isSafeHttpUrl } from "../shared/validate.ts";
import type { LocalEdition, LocalFinding } from "../shared/types.ts";
import snapshot from "../shared/localSnapshot.json";

const hosts = new Set(["www.peeringdb.com","datacenters.google","datacenters.atmeta.com","www.tml.org","www.mwraadvisoryboard.com","github.com"]);
const topics = new Set(["buildings","tax","jobs","noise","water-price"]);
const kinds = new Set(["registry","reported","tariff","projection","plan","estimate","observed","reference"]);
function finding(row: LocalFinding, day: string): boolean {
  if (!row || !topics.has(row.topic) || !kinds.has(row.kind)) return false;
  const area = localArea(row.place);
  if (!area || (row.site != null && !area.sites.includes(row.site))) return false;
  if (![row.title, row.text, row.source, row.url, row.checked, row.date].every(x =>
    typeof x === "string" && !!x.trim() && x.length <= 1200 && !/\p{Cc}/u.test(x))) return false;
  const stamp = row.date + (row.date.length === 4 ? "-01-01" : row.date.length === 7 ? "-01" : "");
  if (!isCalendarDate(stamp) || !isCalendarDate(row.checked) || stamp > row.checked || row.checked > day) return false;
  if (row.value !== undefined || row.unit !== undefined) {
    if (typeof row.value !== "number" || !(row.value > 0 && row.value <= 1e11) ||
        typeof row.unit !== "string" || !row.unit.trim() || row.unit.length > 45) return false;
  }
  if (row.title.length>100 || row.source.length>140 || row.text.length>450 || !isSafeHttpUrl(row.url)) return false;
  const url = new URL(row.url);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.hostname === "github.com") return url.pathname.startsWith("/mjbommar/moratorium-data-2026/blob/main/states/");
  return hosts.has(url.hostname) || url.hostname.endsWith(".gov");
}

export function decodeLocal(input: unknown): LocalEdition | null {
  const data = input as LocalEdition;
  if (typeof data?.day !== "string" || !isCalendarDate(data.day) || Date.parse(data.day) > Date.now() ||
      !Array.isArray(data.records) || !data.records.length || data.records.length > 25000 ||
      !data.coverage || data.summary?.areas !== Object.keys(communities).length ||
      !Object.keys(communities).every(k=>Object.hasOwn(data.coverage,k)) ||
      !data.records.every(r=>finding(r,data.day))) return null;
  return data;
}

const initial = decodeLocal(snapshot);
let cache = initial;
let next = 0;
let pending: Promise<LocalEdition | null> | undefined;

async function load() {
  try {
    const res = await fetch("https://raw.githubusercontent.com/misty-step/cloudpost/codex/local-evidence/latest.json",
      {redirect:"manual",signal:AbortSignal.timeout(4500)});
    if (res.ok) {
      const update = decodeLocal(await res.json());
      if (update && (!cache || (update.day >= cache.day && update.records.length >= cache.records.length))) cache = update;
    }
  } catch { /* The existing snapshot retains its original dates. */ }
  next = Date.now() + 10 * 60_000;
  return cache;
}

export async function localEdition(live: boolean) {
  if (!live) return initial;
  if (Date.now() < next) return cache;
  pending ??= load().finally(() => { pending = undefined; });
  return pending;
}
