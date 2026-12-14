export { isWithinActivityWindow, parseActivityWindow } from "../shared/query.ts";

export const OBSERVATORY_USER_AGENT = "Cloudpost/3.0 (ops@mistystep.io)";
export const ATLAS_USER_AGENT = "(Cloudpost, contact@mistystep.io)";
export const DEFAULT_TIMEOUT_MS = 4500;

interface CfCacheStorage {
  default?: Cache;
}

export function getEdgeCache(): Cache | undefined {
  try {
    return (globalThis as unknown as { caches?: CfCacheStorage }).caches?.default;
  } catch {
    return undefined;
  }
}

export async function readCachedJson<T>(cacheKey: string): Promise<T | null> {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const match = await cache.match(new Request(cacheKey));
    if (!match) return null;
    return (await match.json()) as T;
  } catch {
    return null;
  }
}

export async function writeCachedJson<T>(
  cacheKey: string,
  payload: T,
  ttlSeconds: number,
): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    const res = new Response(JSON.stringify(payload), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttlSeconds}`,
      },
    });
    await cache.put(new Request(cacheKey), res);
  } catch {
    // Cache writes are best-effort; ignore local/test runtime cache failures.
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchFn: typeof fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeDateIso(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00Z`;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : trimmed;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
