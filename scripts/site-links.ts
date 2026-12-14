import { gunzipSync } from "node:zlib";
import { isSafeHttpUrl } from "../src/shared/validate.ts";
import type { CaseFile } from "./site-sweep.ts";

// An auxiliary search can contribute a link and its query. A link alone
// cannot count as a read or carry a claim. Retrieve it via the same reader
// used for search results, never from the runner's own network.
export function siteLinks(payload: string, sweep: string, files: Map<string, CaseFile>) {
  if (payload.length > 65000 || !/^[A-Za-z0-9+/]+=*$/.test(payload)) throw Error("Bad search supplement");
  const bundle = JSON.parse(gunzipSync(Buffer.from(payload, "base64"), {maxOutputLength: 1_000_000}).toString());
  if (!Array.isArray(bundle) || bundle.length !== 2 || bundle[0] !== sweep ||
      !Array.isArray(bundle[1]) || bundle[1].length > files.size) throw Error("Unexpected search run");
  const seen = new Set<string>();
  return (bundle[1] as unknown[]).map(row => {
    if (!Array.isArray(row) || row.length < 2 || row.length > 3) throw Error("Unexpected search result");
    const [id, url, query = files.get(id)?.searches[0].query] = row;
    if (!files.has(id) || seen.has(id) || typeof query !== "string" || !query.trim() || query.length > 800 ||
        typeof url !== "string" || url.length > 900 || !isSafeHttpUrl(url)) throw Error("Invalid external search");
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port ||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(parsed.hostname) || /\.(?:local|internal|test|invalid|localhost)$/.test(parsed.hostname))
      throw Error("Invalid result host");
    seen.add(id);
    return {id: String(id), url: String(url), query: String(query)};
  });
}
