import type { ActivityWindow, CatalogTier, FacilityIndexItem, FacilityRecord } from "./types.ts";
import { capacityMw, hasPowerFigure, hasWaterFigure, isProposalFacilityItem, isVerifiedFacilityItem } from "./fleet.ts";

export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming"
};

export function isUndisclosedWater(site: FacilityIndexItem) {
  return !hasWaterFigure(site);
}

const WINDOW_MS: Record<Exclude<ActivityWindow, "all">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "90d": 90 * 24 * 60 * 60 * 1000,
};

export const VALID_ACTIVITY_WINDOWS = new Set<ActivityWindow>([
  "24h",
  "7d",
  "30d",
  "90d",
  "all",
]);

export function parseActivityWindow(raw: string | null | undefined): ActivityWindow | null {
  if (!raw || !raw.trim()) return "90d";
  const normalized = raw.trim().toLowerCase() as ActivityWindow;
  return VALID_ACTIVITY_WINDOWS.has(normalized) ? normalized : null;
}

export function isWithinActivityWindow(
  isoOrDate: string | null | undefined,
  window: ActivityWindow,
  nowMs = Date.now(),
): boolean {
  if (window === "all") return true;
  if (!isoOrDate) return false;
  const trimmed = isoOrDate.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00Z`
    : trimmed;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return false;
  return parsed >= nowMs - WINDOW_MS[window];
}

const VALID_CATALOG_TIERS = new Set<CatalogTier>([
  "flagship",
  "registry",
  "provisional",
]);

function splitCsvParam(raw: string | null): Set<string> | null {
  if (!raw) return null;
  const parts = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? new Set(parts) : null;
}

export function isTruthyParam(raw: string | null): boolean {
  return raw === "1" || raw === "true";
}

function buildSearchHaystack(
  item: FacilityIndexItem,
  rec?: FacilityRecord,
): string {
  const parts: Array<string | number | undefined | null> = [
    item.id,
    item.name,
    item.marketCluster,
    item.city,
    item.county,
    item.state,
    STATE_NAMES[item.state],
    item.isoRegion,
    item.developer,
    item.operator,
    item.utilityProvider,
    ...item.sourceTags,
  ];
  if (rec) {
    parts.push(
      rec.waterAndCooling.watershedName,
      rec.registryMetadata?.clli,
      rec.registryMetadata?.epaRegistryId,
      rec.registryMetadata?.airIds,
      rec.registryMetadata?.npdesIds,
      rec.registryMetadata?.peeringDbFacId,
      ...rec.stakeholders.anchorTenants.map((t) => t.name),
      ...rec.regulatory.permits.map(
        (p) => `${p.docketOrPermitId} ${p.agency} ${p.title}`,
      ),
    );
  }
  return parts
    .filter((v) => v !== null && v !== undefined && v !== "")
    .join(" ")
    .toLowerCase();
}

export function filterFacilityIndex(
  items: FacilityIndexItem[],
  params: URLSearchParams,
  resolveRecord?: (id: string) => FacilityRecord | undefined,
): { items: FacilityIndexItem[]; hasFilters: boolean; error?: string } {
  const area = params.get("area");
  const membership = area && localArea(area);
  if (area && !membership) return { items: [], hasFilters: false, error: "Unknown community area" };
  const ids = membership ? new Set(membership.sites) : null;
  const statusFilter = splitCsvParam(params.get("status"));
  const tierRaw = splitCsvParam(params.get("tier"));
  let tierFilter: Set<CatalogTier> | null = null;
  if (tierRaw) {
    const parsedTiers = new Set<CatalogTier>();
    for (const raw of tierRaw) {
      const normalized = raw.toLowerCase() as CatalogTier;
      if (!VALID_CATALOG_TIERS.has(normalized)) {
        return {
          items: [],
          hasFilters: false,
          error: `Invalid tier "${raw}"; expected flagship, registry, or provisional`,
        };
      }
      parsedTiers.add(normalized);
    }
    tierFilter = parsedTiers;
  }

  const verifiedOnly = isTruthyParam(params.get("verifiedOnly"));
  const proposalsOnly = isTruthyParam(params.get("proposalsOnly"));
  const windowRaw = params.get("window");
  let activityWindow: ActivityWindow | null = null;
  if (windowRaw !== null && windowRaw.trim() !== "") {
    const parsedWindow = parseActivityWindow(windowRaw);
    if (!parsedWindow) {
      return {
        items: [],
        hasFilters: false,
        error: `Invalid window "${windowRaw}"; expected 24h, 7d, 30d, 90d, or all`,
      };
    }
    activityWindow = parsedWindow;
  }

  const isoFilter = splitCsvParam(params.get("iso"));
  const stateRaw = splitCsvParam(params.get("state"));
  const stateFilter = stateRaw
    ? new Set(Array.from(stateRaw).map((s) => s.toUpperCase()))
    : null;
  const coolingFilter = splitCsvParam(params.get("cooling"));
  const contestedOnly = isTruthyParam(params.get("contested"));
  const undisclosedWaterOnly = isTruthyParam(params.get("undisclosedWater"));
  const hasWater = isTruthyParam(params.get("hasWater"));
  const hasPower = isTruthyParam(params.get("hasPower"));
  const q = params.get("q")?.trim().toLowerCase() ?? "";

  const minMwRaw = params.get("minMw");
  let minMw: number | null = null;
  if (minMwRaw !== null && minMwRaw.trim() !== "") {
    const parsed = Number(minMwRaw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return {
        items: [],
        hasFilters: false,
        error: `Invalid minMw "${minMwRaw}"`,
      };
    }
    minMw = parsed;
  }

  const bboxRaw = params.get("bbox");
  let bbox: [number, number, number, number] | null = null;
  if (bboxRaw !== null && bboxRaw.trim() !== "") {
    const nums = bboxRaw.split(",").map((part) => Number(part.trim()));
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
      return {
        items: [],
        hasFilters: false,
        error: `Invalid bbox "${bboxRaw}"; expected minLon,minLat,maxLon,maxLat`,
      };
    }
    bbox = [nums[0], nums[1], nums[2], nums[3]];
  }

  const hasFilters = Boolean(
    ids || statusFilter ||
      tierFilter ||
      verifiedOnly ||
      proposalsOnly ||
      (activityWindow && activityWindow !== "all") ||
      isoFilter ||
      stateFilter ||
      coolingFilter ||
      contestedOnly ||
      hasPower || hasWater || undisclosedWaterOnly ||
      minMw !== null ||
      bbox ||
      q,
  );

  const nowMs = Date.now();
  const filtered = items.filter((item) => {
    if (ids && !ids.has(item.id)) return false;
    if (statusFilter && !statusFilter.has(item.lifecycleStatus)) return false;
    if (tierFilter && !tierFilter.has(item.catalogTier)) return false;
    if (verifiedOnly && !isVerifiedFacilityItem(item)) return false;
    if (proposalsOnly && !isProposalFacilityItem(item)) return false;
    if (activityWindow && activityWindow !== "all") {
      if (!isWithinActivityWindow(item.lastUpdated || item.lastVerified, activityWindow, nowMs)) {
        return false;
      }
    }
    if (isoFilter && !isoFilter.has(item.isoRegion)) return false;
    if (stateFilter && !stateFilter.has(item.state.toUpperCase())) return false;
    if (coolingFilter && !coolingFilter.has(item.coolingArchitecture)) return false;
    if (
      contestedOnly &&
      item.lifecycleStatus !== "contested" &&
      item.lifecycleStatus !== "moratorium" &&
      !item.moratoriumOrLitigationActive
    ) {
      return false;
    }
    if (undisclosedWaterOnly && !isUndisclosedWater(item)) return false;
    if (hasPower && !hasPowerFigure(item)) return false;
    if (hasWater && isUndisclosedWater(item)) return false;
    if (minMw !== null) {
      const mw = capacityMw(item);
      if (mw === null || mw < minMw) return false;
    }
    if (bbox) {
      const [lon, lat] = item.coordinates;
      const [minLon, minLat, maxLon, maxLat] = bbox;
      const lonMatch =
        minLon <= maxLon
          ? lon >= minLon && lon <= maxLon
          : lon >= minLon || lon <= maxLon;
      if (!lonMatch || lat < minLat || lat > maxLat) {
        return false;
      }
    }
    if (q) {
      const rec = params.get("scope") === "index" ? undefined : resolveRecord?.(item.id);
      if (!buildSearchHaystack(item, rec).includes(q)) return false;
    }
    return true;
  });

  return { items: filtered, hasFilters };
}

import areas from "./areas.json";
import type { CommunityArea } from "./types.ts";

export const communities: Record<string, CommunityArea> = areas.groups;
export const localArea = (key: string) => Object.hasOwn(communities, key) ? communities[key] : undefined;
export function placeName(key: string) {
  if (key === "US") return "United States";
  const area = localArea(key);
  return area ? area.name + ", " + area.state : Object.hasOwn(STATE_NAMES, key) ? STATE_NAMES[key] : "";
}
export function areaOf(site: FacilityIndexItem): string {
  return Object.keys(communities).find(key => communities[key].sites.includes(site.id)) ?? site.state;
}
export function placeParams(place: string) {
  return new URLSearchParams(place === "US" ? "" : localArea(place) ? { area: place } : { state: place });
}
