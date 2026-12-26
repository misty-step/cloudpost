import type {
  ActivityWindow, CampusFootprintProps, FacilitiesIndexApiResponse,
  FacilityDetailApiResponse,
  LiveGridFeed, LivePulseFeed, PulseStream,
} from "@shared/types";

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) detail = `${detail} (${body.error})`;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    throw new Error("Unexpected HTML response for JSON endpoint");
  }
  return (await res.json()) as T;
}

export function getResearch(signal: AbortSignal) {
  return getJson<{ run: string; day: string; status: string; counts: Record<string, number>;
    findings?: Array<{ id: string; name: string; county: string; state: string; metric: string;
      reviewed: string; asOf: string; value: number; projection?: boolean;
      source: { url: string; publisher: string } }>;
  }>("/api/research", signal);
}

export function fetchFacilitiesIndex(signal: AbortSignal) {
  return getJson<FacilitiesIndexApiResponse>("/api/facilities?view=index", signal);
}

export async function fetchFacilityDetail(
  facilityId: string,
  refresh = false,
  signal?: AbortSignal,
): Promise<FacilityDetailApiResponse> {
  const qs = refresh ? "?refresh=1" : "";
  return getJson<FacilityDetailApiResponse>(
    `/api/facilities/${encodeURIComponent(facilityId)}${qs}`,
    signal,
  );
}

export async function fetchLiveGrid(
  refresh = false,
  signal?: AbortSignal,
): Promise<LiveGridFeed | null> {
  const url = refresh ? "/api/grid/live?refresh=1" : "/api/grid/live";
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (res.status === 404 || !res.ok) {
      return null;
    }
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("text/html")) return null;
    return (await res.json()) as LiveGridFeed;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return null;
  }
}

export async function fetchLivePulse(
  opts: {
    stream?: PulseStream | "all";
    window?: ActivityWindow;
    refresh?: boolean;
  } = {},
  signal?: AbortSignal,
): Promise<LivePulseFeed> {
  const windowParam = opts.window ?? "30d";
  const params = new URLSearchParams();
  if (opts.stream && opts.stream !== "all") params.set("stream", opts.stream);
  params.set("window", windowParam);
  if (opts.refresh) params.set("refresh", "1");

  return getJson<LivePulseFeed>(`/api/pulse/live?${params}`, signal);
}

type Outlines = GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
let outlines: Promise<Outlines | null> | undefined;

export function fetchNationalFootprints() {
  return outlines ??= getJson<Outlines>("/data/footprints-us.geojson").catch(() => {
    outlines = undefined;
    return null;
  });
}
