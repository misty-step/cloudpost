import type {
  ActivityWindow,
  CatalogTier,
  CoolingArchitecture,
  IsoRegion,
  LifecycleStatus,
} from "@shared/types";
import type {
  AnalyticalLens,
  BasemapMode,
  FilterState,
  MapViewState,
  SortKey,
} from "./types";

export const ESRI_WORLD_IMAGERY_TILES =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
export const USGS_IMAGERY_TILES =
  "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";

export const US_CONTIGUOUS_BOUNDS: [number, number, number, number] = [
  -124.8,
  24.4,
  -66.9,
  49.4,
];

export const DEFAULT_VIEW: MapViewState = {
  lng: -96.4,
  lat: 38.5,
  zoom: 3.9,
  pitch: 0,
  bearing: 0,
};

export const DEFAULT_FILTERS: FilterState = {
  q: "",
  statuses: [],
  tiers: [],
  verifiedOnly: false,
  hasPower: false,
  hasWater: false,
  proposalsOnly: false,
  window: "all",
  isos: [],
  states: [],
  coolings: [],
  contestedOnly: false,
  undisclosedWaterOnly: false,
  minMw: null,
  sort: "planned_mw",
};

export const LIFECYCLE_ORDER: LifecycleStatus[] = [
  "operational",
  "unknown",
  "expanding",
  "under_construction",
  "permitted",
  "proposed",
  "contested",
  "moratorium",
];

export const CATALOG_TIER_ORDER: CatalogTier[] = [
  "flagship",
  "registry",
  "provisional",
];

export const ACTIVITY_WINDOW_OPTIONS: { id: ActivityWindow; label: string }[] = [
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "90d", label: "90d" },
  { id: "all", label: "All" },
];

export const ISO_ORDER: IsoRegion[] = [
  "PJM",
  "ERCOT",
  "WECC",
  "SERC",
  "MISO",
  "SPP",
  "CAISO",
  "NYISO",
  "ISO-NE",
];

export const COOLING_ORDER: CoolingArchitecture[] = [
  "closed_loop_liquid",
  "air_chiller_zero_evap",
  "adiabatic_hybrid",
  "hybrid_liquid_evap",
  "evaporative_tower",
  "undisclosed",
];

export const LENS_OPTIONS: { id: AnalyticalLens; label: string }[] = [
  { id: "capacity", label: "Power" }, { id: "water", label: "Water" },
  { id: "grid", label: "Grid" }, { id: "activity", label: "Updates" },
];

export const BASEMAP_OPTIONS: { id: BasemapMode; label: string }[] = [
  { id: "vector", label: "Atlas" }, { id: "satellite", label: "Satellite" },
  { id: "usgs", label: "USGS imagery" },
];

export const SORT_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "planned_mw", label: "Build-out" },
  { id: "operational_mw", label: "Operating" },
  { id: "water_mgd", label: "Water" },
  { id: "grid", label: "Grid" },
  { id: "updated", label: "Updated" },
  { id: "name", label: "Name" },
];
