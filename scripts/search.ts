import { isSafeHttpUrl } from "../src/shared/validate.ts";

export interface Assignment { id: string; query: string }

function publicUrl(raw: string) {
  if (!isSafeHttpUrl(raw)) return false;
  const url = new URL(raw);
  return !url.username && !url.password && !url.port && /\.[a-z]{2,}$/i.test(url.hostname) &&
    !/\.(?:local|internal|localhost|test|invalid)$/i.test(url.hostname);
}

// The MCP endpoint can respond with JSON or a stream of server-sent events.
export function toolText(body: string) {
  const events = body.startsWith("{") ? [body] : body.split(/\r?\n/).filter(s => s.startsWith("data:")).map(s => s.slice(5));
  for (const event of events) {
    const { result, error } = JSON.parse(event);
    if (error || result?.isError) throw new Error("Exa tool error");
    if (result?.content) return result.content.map((block: { text?: string }) => block.text ?? "").join("\n") as string;
  }
  throw new Error("Missing Exa response");
}

let retryAt = 0;
async function exa(name: string, args: Record<string, unknown>) {
  if (retryAt > Date.now()) throw Error("Exa quota unavailable until " + new Date(retryAt).toISOString());
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch("https://mcp.exa.ai/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        signal: AbortSignal.timeout(30000),
      });
      if (res.status === 429 && !attempt) {
        const retry = Number(res.headers.get("retry-after")) || 20;
        if (retry > 90) {
          retryAt = Date.now() + retry * 1000;
          return Promise.reject(new Error("Rate limited for " + retry + " seconds"));
        }
        await Bun.sleep(Math.max(20, retry) * 1000);
        continue;
      }
      if (!res.ok) throw new Error("Exa HTTP " + res.status);
      return toolText((await res.text()).trim());
    } catch (e) {
      if (attempt) throw e;
      await Bun.sleep(3500);
    }
  }
}

export function extractLeads(body: string) {
  return body.split(/\n(?=Title: )/).flatMap(doc => {
    const url = doc.match(/^URL: (\S+)/m)?.[1];
    if (!url || !publicUrl(url)) return [];
    const title = doc.match(/^Title: (.*)/m)?.[1]?.slice(0, 180);
    const published = doc.match(/^Published: (\d{4}-\d\d-\d\d)/m)?.[1];
    return [{ url, title, published, priority: Number(/\.gov(?:\/|$)/i.test(new URL(url).hostname)) * 2 +
      Number(/\.pdf\b/i.test(url)) + Number(figures(doc).length > 0) }];
  }).sort((a,b) => b.priority - a.priority);
}

// Never convert excerpts to metrics. A source may describe a generator, whole
// campus, or city supply even when the result matches the project's name.
export function figures(text: string) {
  const flat = text.replace(/\s+/g, " ");
  const re = /[\d,.]+\s*(?:(?:m|k|g)w(?:h)?\b|megawatts?|(?:million |billion )?gallons?|mg[dy]\b|acre.feet)/gi;
  return Array.from(flat.matchAll(re), m => flat.slice(Math.max(0, m.index - 85), m.index + 115)).slice(0, 5);
}

export interface Original { url: string; body: string; published?: string }
export async function investigate(assignments: Assignment[], originals = new Map<string, Original[]>(),
  objective = "Find original site-specific water records, operator specifications, planning filings or public utility decisions. Prioritize dated primary documents with an address, MW, MWh or gallons.", allPages = false) {
  const tasks = assignments.slice();
  const results = new Map<string, { hits: ReturnType<typeof extractLeads>; error?: string }>();
  const worker = async () => {
    for (let job; (job = tasks.shift());) {
      try {
        const text = await exa("web_search_exa", { query: job.query, numResults: 4,
          objective });
        const hits = extractLeads(text);
        results.set(job.id, hits.length ? { hits } : { hits, error: "No usable search results" });
      } catch (e) {
        results.set(job.id, { hits: [], error: String(e).slice(0, 140) });
      }
      if (Date.now() >= retryAt) await Bun.sleep(900);
    }
  };
  await Promise.all([worker(), worker()]);
  return readResults(assignments, results, originals, allPages);
}

export function readLinks(links: (Assignment & {url:string})[], originals: Map<string, Original[]>) {
  const results = new Map(links.map(({id,url})=>[id,{hits:[{url, title:undefined, published:undefined, priority:0}]}]));
  return readResults(links.map(({id,query})=>({id,query})),results,originals,true);
}

async function readResults(assignments: Assignment[],
  results: Map<string, {hits: ReturnType<typeof extractLeads>; error?:string}>,
  originals: Map<string, Original[]>, allPages: boolean) {
  const selected = (hits: ReturnType<typeof extractLeads>) => hits.filter((h, i) =>
    allPages || i === 0 || (h.url.startsWith("https:") && new URL(h.url).hostname.endsWith(".gov")));
  const urls = [...new Set([...results.values()].flatMap(r => selected(r.hits).map(h => h.url)))];
  const bodies = new Map<string, string>();
  const documents = new Map<string, { excerpts?: string[]; error?: string }>();
  const read = async (batch:string[]) => {
    try {
      const text = await exa("web_fetch_exa", { urls: batch, maxCharacters: allPages ? 18000 : 9500 });
      for (const doc of text.split(/\n(?=# [^\n]+\nURL: )/)) {
        const url = doc.match(/^URL: (\S+)/m)?.[1];
        if (url && batch.includes(url) && doc.length > 300) {
          documents.set(url, { excerpts: figures(doc) });
          bodies.set(url, doc);
        }
      }
    } catch { /* Mark each missing document below. */ }
    for (const url of batch) if (!documents.has(url)) documents.set(url, { error: "Document unavailable or incomplete" });
  };
  const size = allPages ? 8 : 4;
  for (let i = 0; i < urls.length; i += size) {
    const tasks = [read(urls.slice(i, i + 4))];
    if (allPages && i + 4 < urls.length) tasks.push(read(urls.slice(i + 4, i + 8)));
    await Promise.all(tasks);
  }
  return assignments.map(task => {
    const { hits, error } = results.get(task.id)!;
    const pages = selected(hits).map(({ url }) => ({ url, ...documents.get(url) }));
    const site = task.id.replace(/-gap$/, "");
    const retrieved = selected(hits).flatMap(({ url, published }) => {
      const body = bodies.get(url);
      return body ? [{ url, published, body }] : [];
    });
    originals.set(site, [...(originals.get(site) ?? []), ...retrieved]);
    return { ...task, hits, error, pages };
  });
}
