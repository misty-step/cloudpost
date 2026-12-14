import { computeFleetSummary } from "@shared/fleet";
import type { FacilityIndexItem, CatalogTier } from "@shared/types";
import { filterFacilityIndex } from "@shared/query";
import type { FilterState, SortKey } from "./types";
export { isWithinActivityWindow, isUndisclosedWater } from "@shared/query";

const TIER_RANK: Record<CatalogTier, number> = { flagship: 3, registry: 2, provisional: 1 };

export function filterFacilities(sites: FacilityIndexItem[], filters: FilterState) {
  const { items: filtered } = filterFacilityIndex(sites, filterParams(filters));
  return sortSites(filtered, filters.sort);
}

export function awaitingConnection(site: FacilityIndexItem) {
  return site.interconnectionStatus !== "unknown" && site.interconnectionStatus !== "energized";
}

export function sortSites(sites: FacilityIndexItem[], sort: SortKey) {
  return [...sites].sort((a, b) => {
    switch (sort) {
      case "grid":
        return Number(awaitingConnection(b)) - Number(awaitingConnection(a)) ||
          a.isoRegion.localeCompare(b.isoRegion) || a.name.localeCompare(b.name);
      case "planned_mw": {
        const av = a.totalPlannedMw ?? a.operationalMw ?? -1;
        const bv = b.totalPlannedMw ?? b.operationalMw ?? -1;
        if (bv !== av) return bv - av;
        const tierDiff = (TIER_RANK[b.catalogTier] ?? 0) - (TIER_RANK[a.catalogTier] ?? 0);
        if (tierDiff !== 0) return tierDiff;
        return a.name.localeCompare(b.name);
      }
      case "operational_mw": {
        const av = a.operationalMw ?? -1;
        const bv = b.operationalMw ?? -1;
        if (bv !== av) return bv - av;
        const tierDiff = (TIER_RANK[b.catalogTier] ?? 0) - (TIER_RANK[a.catalogTier] ?? 0);
        if (tierDiff !== 0) return tierDiff;
        return a.name.localeCompare(b.name);
      }
      case "water_mgd": {
        const av =
          a.peakOrAvgWaterMgd ??
          (a.annualWaterMgy !== null ? a.annualWaterMgy / 365 : -1);
        const bv =
          b.peakOrAvgWaterMgd ??
          (b.annualWaterMgy !== null ? b.annualWaterMgy / 365 : -1);
        if (bv !== av) return bv - av;
        return a.name.localeCompare(b.name);
      }
      case "updated": {
        const ats = Date.parse(a.lastUpdated || a.lastVerified) || 0;
        const bts = Date.parse(b.lastUpdated || b.lastVerified) || 0;
        if (bts !== ats) return bts - ats;
        const av = a.totalPlannedMw ?? a.operationalMw ?? -1;
        const bv = b.totalPlannedMw ?? b.operationalMw ?? -1;
        if (bv !== av) return bv - av;
        return a.name.localeCompare(b.name);
      }
      case "name":
        return a.name.localeCompare(b.name);
    }
  });
}

export function computeViewportMetrics(sites: FacilityIndexItem[]) {
  const summary = computeFleetSummary(sites);
  return {
    verifiedOperationalMw: summary.verifiedOperationalMwTotal,
    verifiedPlannedMw: summary.verifiedPlannedMwTotal,
    reportedOrProposedMw: summary.reportedOrProposedMwTotal,
  };
}

export function filterParams(filters: FilterState) {
  const params = new URLSearchParams();
  if (filters.hasWater) params.set("hasWater", "1");
  if (filters.hasPower) params.set("hasPower", "1");
  if (filters.statuses.length > 0) {
    params.set("status", filters.statuses.join(","));
  }
  if (filters.proposalsOnly) {
    params.set("proposalsOnly", "1");
  }
  if (filters.tiers.length > 0) {
    params.set("tier", filters.tiers.join(","));
  }
  if (filters.verifiedOnly) {
    params.set("verifiedOnly", "1");
  }
  if (filters.window !== "all") {
    params.set("window", filters.window);
  }
  if (filters.isos.length > 0) {
    params.set("iso", filters.isos.join(","));
  }
  if (filters.states.length > 0) {
    params.set("state", filters.states.join(","));
  }
  if (filters.coolings.length > 0) {
    params.set("cooling", filters.coolings.join(","));
  }
  if (filters.contestedOnly) {
    params.set("contested", "1");
  }
  if (filters.undisclosedWaterOnly) {
    params.set("undisclosedWater", "1");
  }
  if (filters.minMw !== null && Number.isFinite(filters.minMw)) {
    params.set("minMw", String(filters.minMw));
  }
  if (filters.q.trim()) {
    params.set("q", filters.q.trim());
    params.set("scope", "index");
  }
  return params;
}

export function hasActiveFilters(filters: FilterState) {
  return filterParams(filters).size > 0;
}

export function buildFacilityExportUrl(format: "csv" | "geojson", filters: FilterState) {
  const params = filterParams(filters);
  params.set("format", format);
  return `/api/facilities?${params}`;
}
