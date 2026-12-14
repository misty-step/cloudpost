import type { SiteEvidence } from "../src/data/evidence.ts";
import facts from "../src/data/site-evidence.json" with { type: "json" };

export function digitalRealty(html: string) {
  const json = html.match(/<script [^>]*id="__NEXT_DATA__"[^>]*>([\s\S]+?)<\/script>/)?.[1];
  if (!json) throw new Error("Missing Digital Realty directory");
  const facilities = JSON.parse(json).props.pageProps.data.facilities;
  const found = new Map<string, number>();
  for (const site of facilities) {
    const capacity = site.field_utility_power_capacity;
    if (site.country !== "USA" || capacity?.length !== 1 || !/^\d+(\.\d+)?$/.test(capacity[0].value)) continue;
    const key = site.title + "|https://www.digitalrealty.com" + site["url-alias"];
    if (found.has(key)) throw new Error("Ambiguous Digital Realty building");
    found.set(key, Number(capacity[0].value) / 1000);
  }
  return found;
}

function visible(html: string) {
  return html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

export function dataBank(html: string, code: string, address: string) {
  const street = visible(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const headings = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].slice(0, 3).map(m => visible(m[1])).join(" ");
  if (street !== address || !headings.split(/\W+/).includes(code)) return undefined;
  const loads = [...visible(html).matchAll(/\b(\d+(?:\.\d+)?)\s*(MW|kW)\s+Critical IT Load/gi)];
  if (loads.length !== 1) return undefined;
  return Number(loads[0][1]) / (loads[0][2].toLowerCase() === "kw" ? 1000 : 1);
}

async function page(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": "Cloudpost/3.0 (+https://cloudpost.mistystep.io)" }, redirect: "error", signal: AbortSignal.timeout(18000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}

export async function checkOperators() {
  const rows = (facts as SiteEvidence[]).filter(f => f.metric === "ratedMw" &&
    ((f.source.publisher === "DataBank" && f.scope === "it" && f.source.url.startsWith("https://www.databank.com/data-centers/")) ||
     (f.source.publisher === "Digital Realty" && f.scope === "utility")));
  const directory = await page("https://www.digitalrealty.com/data-centers").then(digitalRealty)
    .catch((e: unknown) => e instanceof Error ? e : new Error("Directory unavailable"));
  const results = [];
  for (let i = 0; i < rows.length; i += 3) {
    results.push(...await Promise.all(rows.slice(i, i + 3).map(async ({ id, source, scope, value: baseline }) => {
      const [code, address] = source.title.split(" | ");
      const { url } = source;
      try {
        if (scope === "utility" && directory instanceof Error) throw directory;
        const value = scope === "utility" && directory instanceof Map ? directory.get(code + "|" + url) : dataBank(await page(url), code, address);
        if (!value || !Number.isFinite(value)) throw new Error("No unambiguous building match");
        return { id, url, scope, baseline, value };
      } catch (e) {
        return { id, url, scope, baseline, error: String(e).slice(0, 140) };
      }
    })));
    await Bun.sleep(300);
  }
  return results;
}
