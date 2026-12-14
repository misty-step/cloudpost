import type {
  ActivityWindow,
  CatalogTier,
  CoolingArchitecture,
  IsoRegion,
  LifecycleStatus,
} from "@shared/types";

export type ThemeMode = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";
export type BasemapMode = "vector" | "satellite" | "usgs";
export type AnalyticalLens = "capacity" | "water" | "grid" | "activity";
export type SortKey =
  | "planned_mw"
  | "operational_mw"
  | "grid"
  | "water_mgd"
  | "updated"
  | "name";

export interface FilterState {
  area?: string;
  q: string;
  statuses: LifecycleStatus[];
  tiers: CatalogTier[];
  hasWater: boolean;
  hasPower: boolean;
  verifiedOnly: boolean;
  proposalsOnly: boolean;
  window: ActivityWindow;
  isos: IsoRegion[];
  states: string[];
  coolings: CoolingArchitecture[];
  contestedOnly: boolean;
  undisclosedWaterOnly: boolean;
  minMw: number | null;
  sort: SortKey;
}

export interface MapViewState {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}
