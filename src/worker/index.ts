import { snapshot } from "../shared/visit.ts";
import { filmResponse, filmSizes } from "./film.ts";
import { submitFeedback } from "./feedback.ts";
import { retryFeedbackMail } from "./feedback-mail.ts";
import { authFor, signInStatus } from "./auth.ts";
import { handleWatches, sendDueDigests } from "./watches.ts";
import type {
  ExecutionContext,
  Fetcher,
  ScheduledController,
} from "@cloudflare/workers-types";
import type {
  CampusFootprintProps,
  FacilitiesApiResponse,
  FacilitiesIndexApiResponse,
  FacilitiesSummaryApiResponse,
  FacilityDetailApiResponse,
  FacilityIndexItem,
  FacilityRecord,
  FleetSummaryMetadata,
  LiveGridFeed,
  LivePulseFeed,
  PulseStream,
  TelemetrySummaryApiResponse,
} from "../shared/types.ts";
import {
  ALL_FOOTPRINTS,
  ALL_INDEX_ITEMS,
  FLEET_SUMMARY,
  ISO_REGIONS,
  computeFleetSummary,
  countFootprintsByFacility,
  getFacilityRecordById,
  getFootprintsForFacility,
  isVerifiedFacilityItem,
  recordToIndexItem,
} from "./dataset.ts";
import type { DatasetBundle, Env, TelemetryFetchOptions } from "./env.ts";
import { fetchLiveGridFeed, getGridSnapshotForIso } from "./grid.ts";
import { filterFacilityIndex, isTruthyParam, parseActivityWindow } from "../shared/query.ts";
export { filterFacilityIndex } from "../shared/query.ts";
import { ALL_PULSE_STREAMS, fetchLivePulseFeed } from "./pulse.ts";
import { localEdition } from "./local.ts";
import { handleRecords } from "./records.ts";
import { scopeStoryEdition, storyEdition } from "./stories.ts";
import { communityReport, liveCommunity, normalizeImpactPlace, scopeImpactResponse } from "./impact.ts";
import { importResearch, liveResearch } from "./research.ts";
import { fetchRegulatoryFeed } from "./regulatory.ts";
import {
  fetchFacilityTelemetry,
  fetchTelemetrySummary,
  type TelemetryFacilityLike,
} from "./telemetry.ts";

export type { DatasetBundle, Env } from "./env.ts";

export interface WorkerRuntimeOptions extends TelemetryFetchOptions {
  dataset?: DatasetBundle;
  waitUntil?: (task: Promise<void>) => void;
}

const VALID_PULSE_STREAMS = new Set<string>(["all", ...ALL_PULSE_STREAMS]);
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function citations(site?: FacilityRecord) {
  const link = (id?: string) => site?.sources.find(source => source.id === id)?.url ?? "";
  return {
    ratingSource: link(site?.power.ratedMw?.sourceId),
    electricitySource: link(site?.power.annualElectricityMwh?.sourceId),
    annualWaterSource: site?.waterAndCooling.annualWaterMgy.value != null ? link(site.waterAndCooling.annualWaterMgy.sourceId) : "",
    dailyWaterSource: site?.waterAndCooling.peakOrAvgWaterMgd.value != null ? link(site.waterAndCooling.peakOrAvgWaterMgd.sourceId) : "",
  };
}

function toFacilitiesCsv(
  items: FacilityIndexItem[],
  resolveRecord?: (id: string) => FacilityRecord | undefined,
): string {
  const headers = [
    "id",
    "name",
    "catalogTier",
    "footprintCoverage",
    "marketCluster",
    "city",
    "county",
    "state",
    "isoRegion",
    "lifecycleStatus",
    "lon",
    "lat",
    "ratingAsOf",
    "electricityAsOf",
    "annualWaterAsOf",
    "annualWaterEpistemic",
    "annualWaterProjection",
    "ratedMw",
    "ratingScope",
    "ratingEpistemic",
    "annualElectricityMwh",
    "electricityEpistemic",
    "operationalMw",
    "operationalMwEpistemic",
    "totalPlannedMw",
    "totalPlannedMwEpistemic",
    "verifiedCapacity",
    "utilityProvider",
    "interconnectionStatus",
    "coolingArchitecture",
    "peakOrAvgWaterMgd",
    "annualWaterMgy",
    "waterEpistemic",
    "waterProjection",
    "watershedStress",
    "usgsGaugeSiteId",
    "nwsStationId",
    "moratoriumOrLitigationActive",
    "developer",
    "operator",
    "grossSqFt",
    "mappedPolygonCount",
    "sourceTags",
    "peeringDbFacId",
    "epaRegistryId",
    "lastVerified",
    "lastUpdated",
    ...Object.keys(citations()),
  ];

  const rows = items.map((item) => {
    const rec = resolveRecord?.(item.id);
    return [
      item.id,
      item.name,
      item.catalogTier,
      item.footprintCoverage,
      item.marketCluster,
      item.city,
      item.county,
      item.state,
      item.isoRegion,
      item.lifecycleStatus,
      item.coordinates[0],
      item.coordinates[1],
      item.ratingAsOf,
      item.electricityAsOf,
      item.annualWaterAsOf,
      item.annualWaterEpistemic,
      item.annualWaterProjection,
      item.ratedMw,
      item.ratingScope,
      item.ratingEpistemic,
      item.annualElectricityMwh,
      item.electricityEpistemic,
      item.operationalMw,
      item.operationalMwEpistemic,
      item.totalPlannedMw,
      item.totalPlannedMwEpistemic,
      isVerifiedFacilityItem(item),
      item.utilityProvider,
      item.interconnectionStatus,
      item.coolingArchitecture,
      item.peakOrAvgWaterMgd,
      item.annualWaterMgy,
      item.waterEpistemic,
      item.waterProjection,
      item.watershedStress,
      item.usgsGaugeSiteId,
      item.nwsStationId,
      item.moratoriumOrLitigationActive,
      item.developer,
      item.operator,
      item.grossSqFt,
      item.mappedPolygonCount,
      item.sourceTags.join(";"),
      rec?.registryMetadata?.peeringDbFacId ?? "",
      rec?.registryMetadata?.epaRegistryId ?? "",
      item.lastVerified,
      item.lastUpdated,
      ...Object.values(citations(rec)),
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  return [headers.join(","), ...rows].join("\n");
}

function toFacilitiesGeoJson(
  items: FacilityIndexItem[],
  resolveRecord?: (id: string) => FacilityRecord | undefined,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: items.map((item) => {
      const rec = resolveRecord?.(item.id);
      return {
        type: "Feature",
        id: item.id,
        geometry: {
          type: "Point",
          coordinates: item.coordinates,
        },
        properties: {
          id: item.id,
          name: item.name,
          catalogTier: item.catalogTier,
          footprintCoverage: item.footprintCoverage,
          marketCluster: item.marketCluster,
          city: item.city,
          county: item.county,
          state: item.state,
          isoRegion: item.isoRegion,
          lifecycleStatus: item.lifecycleStatus,
          ratingAsOf: item.ratingAsOf,
          electricityAsOf: item.electricityAsOf,
          annualWaterAsOf: item.annualWaterAsOf,
          annualWaterEpistemic: item.annualWaterEpistemic,
          annualWaterProjection: item.annualWaterProjection,
          ratedMw: item.ratedMw,
          ratingScope: item.ratingScope,
          ratingEpistemic: item.ratingEpistemic,
          annualElectricityMwh: item.annualElectricityMwh,
          electricityEpistemic: item.electricityEpistemic,
          operationalMw: item.operationalMw,
          operationalMwEpistemic: item.operationalMwEpistemic,
          totalPlannedMw: item.totalPlannedMw,
          totalPlannedMwEpistemic: item.totalPlannedMwEpistemic,
          verifiedCapacity: isVerifiedFacilityItem(item),
          utilityProvider: item.utilityProvider,
          interconnectionStatus: item.interconnectionStatus,
          coolingArchitecture: item.coolingArchitecture,
          peakOrAvgWaterMgd: item.peakOrAvgWaterMgd,
          annualWaterMgy: item.annualWaterMgy,
          waterEpistemic: item.waterEpistemic,
          waterProjection: item.waterProjection,
          watershedStress: item.watershedStress,
          moratoriumOrLitigationActive: item.moratoriumOrLitigationActive,
          usgsGaugeSiteId: item.usgsGaugeSiteId,
          nwsStationId: item.nwsStationId,
          developer: item.developer,
          operator: item.operator,
          grossSqFt: item.grossSqFt,
          mappedPolygonCount: item.mappedPolygonCount,
          sourceTags: item.sourceTags,
          peeringDbFacId: rec?.registryMetadata?.peeringDbFacId ?? null,
          epaRegistryId: rec?.registryMetadata?.epaRegistryId ?? null,
          lastVerified: item.lastVerified,
          lastUpdated: item.lastUpdated,
          ...citations(rec),
        },
      };
    }),
  };
}

export function filterFacilities(
  facilities: FacilityRecord[],
  params: URLSearchParams,
): { facilities: FacilityRecord[]; error?: string } {
  const byId = new Map<string, FacilityRecord>(facilities.map((f) => [f.id, f]));
  const indexItems = facilities.map((f) => recordToIndexItem(f));
  const { items, error } = filterFacilityIndex(indexItems, params, (id) =>
    byId.get(id),
  );
  if (error) {
    return { facilities: [], error };
  }
  return {
    facilities: items
      .map((item) => byId.get(item.id))
      .filter((f): f is FacilityRecord => Boolean(f)),
  };
}

function resolveDatasetContext(runtimeOpts: WorkerRuntimeOptions): {
  indexItems: FacilityIndexItem[];
  baseSummary: FleetSummaryMetadata;
  footprints: GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
  isoRegions: DatasetBundle["isoRegions"];
  resolveRecord: (id: string) => FacilityRecord | undefined;
  resolveFootprints: (
    id: string,
  ) => GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
  isCustomDataset: boolean;
} {
  if (!runtimeOpts.dataset) {
    return {
      indexItems: ALL_INDEX_ITEMS,
      baseSummary: FLEET_SUMMARY,
      footprints: ALL_FOOTPRINTS,
      isoRegions: ISO_REGIONS,
      resolveRecord: (id) => getFacilityRecordById(id),
      resolveFootprints: (id) => getFootprintsForFacility(id),
      isCustomDataset: false,
    };
  }

  const ds = runtimeOpts.dataset;
  const recordById = new Map<string, FacilityRecord>(
    ds.facilities.map((f) => [f.id, f]),
  );
  const fpCounts = countFootprintsByFacility(ds.footprints);
  const indexItems =
    ds.indexItems ?? ds.facilities.map((f) => recordToIndexItem(f, fpCounts));
  const baseSummary = ds.summary ?? computeFleetSummary(indexItems);

  return {
    indexItems,
    baseSummary,
    footprints: ds.footprints,
    isoRegions: ds.isoRegions,
    resolveRecord: (id) => recordById.get(id),
    resolveFootprints: (id) => ({
      type: "FeatureCollection",
      features: ds.footprints.features.filter(
        (feat) => feat.properties.facilityId === id,
      ),
    }),
    isCustomDataset: true,
  };
}

export async function handleRequest(
  request: Request,
  env: Env = {},
  runtimeOpts: WorkerRuntimeOptions = {},
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith("/api/")) {
    if (env.ASSETS) {
      const asset = await env.ASSETS.fetch(
        request as unknown as Parameters<Fetcher["fetch"]>[0],
      ) as unknown as Response;
      return Object.hasOwn(filmSizes,path)
        ? filmResponse(request, asset) : asset;
    }
    return new Response("Not Found", { status: 404 });
  }

  if (path === "/api/feedback") return submitFeedback(request, env, runtimeOpts.waitUntil);
  if (path.startsWith("/api/auth/")) {
    if (!signInStatus(env).on) {
      return jsonResponse({ error: "sign_in_unavailable", message: "Sign-in is not configured here." }, 503);
    }
    return authFor(request, env).handler(request);
  }
  if (path === "/api/watches" || path.startsWith("/api/watches/")) {
    return handleWatches(request, env, path.slice("/api/watches".length));
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  if (["/api/records","/api/records.sqlite","/api/coverage","/api/pilot"].includes(path)) return handleRecords(url,!!env.DB);
  if (path === "/api/local-evidence") {
    const local = await localEdition(!!env.DB);
    return local ? jsonResponse(local) : jsonResponse({error:"no_local_snapshot"}, 503);
  }
  if (path === "/api/stories" || path === "/api/impact") {
    const scope = url.searchParams.get("scope")?.trim().toLowerCase();
    const rawPlace = url.searchParams.get("place");
    const place = rawPlace === null ? "US" : normalizeImpactPlace(rawPlace);
    if (!place) return jsonResponse({error:"invalid_place"}, 400);
    if ((scope && scope !== "home" && scope !== "place") || (scope === "home" && place !== "US")) {
      return jsonResponse({error:"invalid_scope"}, 400);
    }
    if (path === "/api/stories") {
      const edition = await storyEdition(!!env.DB);
      return jsonResponse(scopeStoryEdition(edition, { scope: scope === "home" ? "home" : "place", place }));
    }

    const [impact, local] = await Promise.all([env.DB ? liveCommunity() : communityReport(), localEdition(!!env.DB)]);
    const full = local ? { ...impact, local: { day: local.day, records: local.records } } : impact;
    if (!scope && rawPlace === null) return jsonResponse(full);
    if (scope === "home") {
      // Preserve the same change notices as the full response without sending
      // every site, milestone and local record to every returning reader.
      const {indexItems} = resolveDatasetContext(runtimeOpts);
      const research = env.DB && !runtimeOpts.dataset ? await liveResearch(env.DB) : undefined;
      const sites = research ? indexItems.map(site => research.index.get(site.id) ?? site) : indexItems;
      return jsonResponse({...scopeImpactResponse(full, place, "home"), visit:snapshot(place, full, sites)});
    }
    const stateSiteIds = place.length === 2 && place !== "US"
      ? new Set(resolveDatasetContext(runtimeOpts).indexItems.filter(item => item.state === place).map(item => item.id))
      : undefined;
    return jsonResponse(scopeImpactResponse(full, place, "place", stateSiteIds, url.searchParams.get("against")));
  }
  const ctx = resolveDatasetContext(runtimeOpts);
  const research = env.DB && !runtimeOpts.dataset && (path === "/api/research" || path === "/api/health" || path.startsWith("/api/facilities"))
    ? await liveResearch(env.DB) : undefined;
  if (path === "/api/research") {
    if (!research) return jsonResponse({ error: "no_receipt" }, 503);
    const { day, counts } = research.report;
    const stale = Date.now() - Date.parse(day) > 48 * 3600000;
    const partial = counts.individualRetries || counts.bulkFailures || counts.discoveryFailures || counts.rejected || counts.benchmarkFailures || counts.matched < counts.inventory || counts.searched < counts.assigned || counts.liveFeeds < 3;
    return jsonResponse({ ...research.report, status: stale ? "stale" : partial ? "partial" : "current" });
  }
  if (research?.records.size) {
    ctx.indexItems = ctx.indexItems.map(site => research.index.get(site.id) ?? site);
    ctx.resolveRecord = id => research.records.get(id) ?? getFacilityRecordById(id);
    ctx.baseSummary = computeFleetSummary(ctx.indexItems, ctx.baseSummary.censusGeneratedAt);
  }
  const refresh = isTruthyParam(url.searchParams.get("refresh"));
  const fetchOpts: TelemetryFetchOptions = {
    refresh,
    fetchFn: runtimeOpts.fetchFn,
    timeoutMs: runtimeOpts.timeoutMs,
  };

  if (path === "/api/health") {
    const summary = ctx.baseSummary;
    return jsonResponse({
      status: "ok",
      service: "cloudpost",
      environment: env.ENVIRONMENT ?? "production",
      release: env.RELEASE ?? "3.1.0",
      censusGeneratedAt: summary.censusGeneratedAt,
      facilityCount: summary.totalFacilities,
      powerFacilityCount: summary.powerFacilityCount,
      waterFacilityCount: summary.disclosedWaterFacilityCount,
      bothFacilityCount: summary.bothFacilityCount,
      statesCovered: summary.statesCovered,
      verifiedOperationalMwTotal: summary.verifiedOperationalMwTotal,
      verifiedPlannedMwTotal: summary.verifiedPlannedMwTotal,
      reportedOrProposedMwTotal: summary.reportedOrProposedMwTotal,
      operationalMwTotal: summary.verifiedOperationalMwTotal,
      plannedMwTotal: summary.verifiedPlannedMwTotal,
      d1Bound: Boolean(env.DB),
      signIn: signInStatus(env),
      timestamp: new Date().toISOString(),
    });
  }

  if (path === "/api/facilities") {
    const { items: filteredItems, hasFilters, error } = filterFacilityIndex(
      ctx.indexItems,
      url.searchParams,
      ctx.resolveRecord,
    );
    if (error) {
      return jsonResponse({ error: "invalid_query", message: error }, 400);
    }

    const format = (url.searchParams.get("format") ?? "json").toLowerCase();
    if (format === "csv") {
      return new Response(toFacilitiesCsv(filteredItems, ctx.resolveRecord), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="cloudpost-campuses.csv"',
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    }
    if (format === "geojson") {
      return new Response(
        JSON.stringify(toFacilitiesGeoJson(filteredItems, ctx.resolveRecord)),
        {
          status: 200,
          headers: {
            "Content-Type": "application/geo+json; charset=utf-8",
            "Content-Disposition": 'attachment; filename="cloudpost-campuses.geojson"',
            "Cache-Control": "no-store",
            ...CORS_HEADERS,
          },
        },
      );
    }
    if (format !== "json") {
      return jsonResponse(
        { error: "invalid_format", message: `Unsupported format "${format}"` },
        400,
      );
    }

    const viewParam = url.searchParams.get("view")?.trim().toLowerCase() ?? "";
    const fullParam = isTruthyParam(url.searchParams.get("full"));
    if (viewParam && viewParam !== "index" && viewParam !== "legacy" && viewParam !== "summary") {
      return jsonResponse(
        {
          error: "invalid_view",
          message: `Unsupported view "${viewParam}"; expected index, summary, or legacy`,
        },
        400,
      );
    }

    if (viewParam === "legacy" || fullParam) {
      const facilities = filteredItems
        .map((item) => ctx.resolveRecord(item.id))
        .filter((f): f is FacilityRecord => Boolean(f));
      const visibleIds = new Set(facilities.map((f) => f.id));
      const footprints: GeoJSON.FeatureCollection<
        GeoJSON.Polygon,
        CampusFootprintProps
      > = {
        type: "FeatureCollection",
        features: ctx.footprints.features.filter((feat) =>
          visibleIds.has(feat.properties.facilityId),
        ),
      };
      const legacyPayload: FacilitiesApiResponse = {
        facilities,
        footprints,
        isoRegions: ctx.isoRegions,
      };
      return jsonResponse(legacyPayload);
    }

    const summary =
      !hasFilters && !ctx.isCustomDataset
        ? ctx.baseSummary
        : computeFleetSummary(filteredItems, ctx.baseSummary.censusGeneratedAt);

    if (viewParam === "summary") {
      const summaryPayload: FacilitiesSummaryApiResponse = {
        summary,
        pins: filteredItems.map((item) => [
          item.state,
          Math.round(item.coordinates[0] * 1000) / 1000,
          Math.round(item.coordinates[1] * 1000) / 1000,
        ]),
      };
      return jsonResponse(summaryPayload);
    }

    const omitRegions = url.searchParams.get("omit")?.trim().toLowerCase() === "regions";
    const indexPayload: FacilitiesIndexApiResponse = {
      facilities: filteredItems,
      summary,
      isoRegions: omitRegions ? { type: "FeatureCollection", features: [] } : ctx.isoRegions,
    };
    return jsonResponse(indexPayload);
  }

  if (path.startsWith("/api/facilities/")) {
    const rawId = path.slice("/api/facilities/".length);
    if (!rawId || rawId.includes("/")) {
      return jsonResponse({ error: "not_found", path }, 404);
    }
    let id: string;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      return jsonResponse({ error: "invalid_id", rawId }, 400);
    }
    const facility = ctx.resolveRecord(id);
    if (!facility) {
      return jsonResponse({ error: "facility_not_found", id }, 404);
    }
    const footprints = ctx.resolveFootprints(id);
    const [telemetry, gridSnapshot] = await Promise.all([
      fetchFacilityTelemetry(facility, fetchOpts),
      getGridSnapshotForIso(facility.isoRegion, env, fetchOpts),
    ]);

    const detailPayload: FacilityDetailApiResponse = {
      facility,
      footprints,
      telemetry,
      gridSnapshot,
    };
    return jsonResponse(detailPayload);
  }

  if (path === "/api/grid/live") {
    const feed = await fetchLiveGridFeed(env, fetchOpts);
    return jsonResponse(feed);
  }

  if (path === "/api/pulse/live") {
    const rawStream = url.searchParams.get("stream")?.trim().toLowerCase() ?? "all";
    if (!VALID_PULSE_STREAMS.has(rawStream)) {
      return jsonResponse(
        {
          error: "invalid_query",
          message: `Invalid stream "${rawStream}"; expected federal_register, sec_edgar, peeringdb, or all`,
        },
        400,
      );
    }
    const window = parseActivityWindow(url.searchParams.get("window"));
    if (!window) {
      return jsonResponse(
        {
          error: "invalid_query",
          message: `Invalid window "${url.searchParams.get("window")}"; expected 24h, 7d, 30d, 90d, or all`,
        },
        400,
      );
    }
    const feed = await fetchLivePulseFeed(env, {
      ...fetchOpts,
      stream: rawStream as PulseStream | "all",
      window,
      facilities: ctx.indexItems,
    });
    return jsonResponse(feed);
  }

  if (path === "/api/telemetry/summary") {
    const summary = await fetchTelemetrySummary(ctx.indexItems, fetchOpts);
    return jsonResponse(summary);
  }

  if (path === "/api/telemetry/live") {
    const facilityId = url.searchParams.get("facilityId")?.trim();
    if (!facilityId) {
      return jsonResponse({ error: "missing_facility_id" }, 400);
    }
    const target: TelemetryFacilityLike | undefined =
      ctx.resolveRecord(facilityId) ??
      ctx.indexItems.find((item) => item.id === facilityId);
    if (!target) {
      return jsonResponse({ error: "facility_not_found", facilityId }, 404);
    }
    const telemetry = await fetchFacilityTelemetry(target, fetchOpts);
    return jsonResponse(telemetry);
  }

  if (path === "/api/regulatory/live") {
    const feed = await fetchRegulatoryFeed(fetchOpts);
    return jsonResponse(feed);
  }

  return jsonResponse({ error: "not_found", path }, 404);
}

export async function runScheduledIngest(
  env: Env = {},
  opts: TelemetryFetchOptions = {},
): Promise<{
  ranAt: string;
  status: string;
  summary: Record<string, unknown>;
}> {
  const ranAt = new Date().toISOString();
  const refreshOpts: TelemetryFetchOptions = { ...opts, refresh: true };
  const itemsForTelemetry: TelemetryFacilityLike[] = ALL_INDEX_ITEMS;

  const [gridSettled, pulseSettled, telemetrySettled] = await Promise.allSettled([
    fetchLiveGridFeed(env, refreshOpts),
    fetchLivePulseFeed(env, {
      ...refreshOpts,
      window: "all",
      facilities: itemsForTelemetry,
    }),
    fetchTelemetrySummary(itemsForTelemetry, refreshOpts),
  ]);

  const gridFeed: LiveGridFeed | null =
    gridSettled.status === "fulfilled" ? gridSettled.value : null;
  const pulseFeed: LivePulseFeed | null =
    pulseSettled.status === "fulfilled" ? pulseSettled.value : null;
  const telemetrySummary: TelemetrySummaryApiResponse | null =
    telemetrySettled.status === "fulfilled" ? telemetrySettled.value : null;

  const gridRegionsLive = gridFeed
    ? Object.values(gridFeed.regions).filter((r) => r?.status === "live").length
    : 0;
  const stationsLive = telemetrySummary
    ? Object.values(telemetrySummary.stations).filter((s) => s.status === "live").length
    : 0;
  const gaugesLive = telemetrySummary
    ? Object.values(telemetrySummary.gauges).filter((g) => g.status === "live").length
    : 0;

  const stationCount = Object.keys(telemetrySummary?.stations ?? {}).length;
  const gaugeCount = Object.keys(telemetrySummary?.gauges ?? {}).length;
  const allCurrent = stationCount > 0 && gaugeCount > 0 &&
    stationsLive === stationCount && gaugesLive === gaugeCount;
  const overallStatus =
    allCurrent && gridFeed?.status === "live" && pulseFeed?.status === "live"
      ? "live"
      : gridRegionsLive > 0 || (pulseFeed?.items.length ?? 0) > 0 || stationsLive > 0 || gaugesLive > 0
        ? "partial"
        : "degraded";

  const summary = {
    gridStatus: gridFeed?.status ?? "degraded",
    gridRegionsLive,
    pulseStatus: pulseFeed?.status ?? "degraded",
    pulseItemsCount: pulseFeed?.items.length ?? 0,
    pulseStreamStatus: pulseFeed?.streamStatus ?? null,
    telemetryStationsCount: stationCount,
    telemetryStationsLive: stationsLive,
    telemetryGaugesCount: gaugeCount,
    telemetryGaugesLive: gaugesLive,
  };

  if (env.DB) {
    try {
      await env.DB.prepare(
        "INSERT INTO ingest_runs (ran_at, status, summary_json) VALUES (?, ?, ?)",
      )
        .bind(ranAt, overallStatus, JSON.stringify(summary))
        .run();
    } catch {
      // Audit log insert is best-effort.
    }
  }

  return { ranAt, status: overallStatus, summary };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handleRequest(request, env, {waitUntil: task => ctx.waitUntil(task)});
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (controller.cron === "0 * * * *") {
      ctx.waitUntil(runScheduledIngest(env));
      if (env.DB) ctx.waitUntil(sendDueDigests(env).then(() => {}));
    }
    if (env.DB) ctx.waitUntil(importResearch(env.DB));
    ctx.waitUntil(retryFeedbackMail(env));
  },
};
