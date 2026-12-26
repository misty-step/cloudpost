import type { ObservationStatus } from "./freshness.ts";

export type LifecycleStatus =
  | "unknown"
  | "operational"
  | "expanding"
  | "under_construction"
  | "permitted"
  | "proposed"
  | "contested"
  | "moratorium";

export type EpistemicStatus =
  | "measured"
  | "permitted"
  | "filed"
  | "disclosed"
  | "estimated"
  | "reported"
  | "undisclosed";

export type CatalogTier = "flagship" | "registry" | "provisional";

export type FootprintCoverage = "verified_polygons" | "point_only";

export type ActivityWindow = "24h" | "7d" | "30d" | "90d" | "all";

export type IsoRegion =
  | "PJM"
  | "ERCOT"
  | "MISO"
  | "WECC"
  | "CAISO"
  | "SERC"
  | "SPP"
  | "NYISO"
  | "ISO-NE";

export type CoolingArchitecture =
  | "closed_loop_liquid"
  | "air_chiller_zero_evap"
  | "adiabatic_hybrid"
  | "evaporative_tower"
  | "hybrid_liquid_evap"
  | "undisclosed";

export type WatershedStress =
  | "low"
  | "low_medium"
  | "medium_high"
  | "high"
  | "extremely_high";

export interface MetricValue {
  projection?: boolean;
  value: number | null;
  unit: string;
  epistemic: EpistemicStatus;
  asOf: string;
  basis: string;
  sourceId: string;
}

export interface AnchorTenant {
  name: string;
  role:
    | "hyperscale_owner"
    | "anchor_tenant"
    | "ai_compute_tenant"
    | "colocation_platform"
    | "reported_tenant";
  epistemic: EpistemicStatus;
  sourceId: string;
}

export interface PermitFiling {
  title: string;
  agency: string;
  docketOrPermitId: string;
  date: string;
  status: string;
  url: string;
}

export interface PerspectivePoint {
  claim: string;
  evidence: string;
  sourceId: string;
}

export interface FacilitySource {
  id: string;
  title: string;
  publisher: string;
  date: string;
  kind:
    | "regulatory_filing"
    | "environmental_permit"
    | "operator_disclosure"
    | "utility_iso_record"
    | "municipal_or_court_record"
    | "registry_census"
    | "public_reporting";
  url: string;
}

export interface RegistryMetadata {
  peeringDbFacId?: number | null;
  peeringDbCampusId?: number | null;
  netCount?: number | null;
  ixCount?: number | null;
  carrierCount?: number | null;
  clli?: string | null;
  epaRegistryId?: string | null;
  airIds?: string | null;
  npdesIds?: string | null;
  im3SqFt?: number | null;
  mappedPolygonCount?: number;
  sourceTags?: string[];
}

export type RatingScope = "it" | "utility" | "site";

export interface FacilityRecord {
  id: string;
  name: string;
  marketCluster: string;
  city: string;
  county: string;
  state: string;
  isoRegion: IsoRegion;
  coordinates: [number, number]; // [lon, lat] WGS84
  lifecycleStatus: LifecycleStatus;
  catalogTier?: CatalogTier;
  footprintCoverage?: FootprintCoverage;
  registryMetadata?: RegistryMetadata;
  summary: string;
  parcel: {
    acreage: MetricValue;
    grossSqFt: MetricValue;
    dataHallCount: number | null;
    zoningDesignation: string;
    parcelNote: string;
  };
  stakeholders: {
    developer: string;
    operator: string;
    anchorTenants: AnchorTenant[];
  };
  power: {
    ratedMw?: MetricValue & { scope: RatingScope };
    annualElectricityMwh?: MetricValue;
    operationalMw: MetricValue;
    totalPlannedMw: MetricValue;
    utilityProvider: string;
    interconnectionStatus:
      | "unknown"
      | "energized"
      | "phased_energization"
      | "interconnection_queue"
      | "ferc_or_puc_contested"
      | "transmission_upgrade_pending";
    substationVoltage: string;
    backupGeneratorsPermitted: number | null;
    backupFuelNote: string;
    cleanPowerAndTariffSummary: string;
  };
  waterAndCooling: {
    coolingArchitecture: CoolingArchitecture;
    peakOrAvgWaterMgd: MetricValue;
    annualWaterMgy: MetricValue;
    pue: MetricValue;
    waterSource: string;
    watershedName: string;
    watershedStress: WatershedStress;
    usgsGaugeSiteId: string;
    nwsStationId: string;
  };
  regulatory: {
    permittingStage: string;
    moratoriumOrLitigationActive: boolean;
    communityAndLegalSummary: string;
    permits: PermitFiling[];
  };
  perspectives: {
    proponent: PerspectivePoint[];
    critic: PerspectivePoint[];
  };
  sources: FacilitySource[];
  lastVerified: string;
  lastUpdated?: string;
}

export interface FacilityIndexItem {
  id: string;
  name: string;
  marketCluster: string;
  city: string;
  county: string;
  state: string;
  isoRegion: IsoRegion;
  coordinates: [number, number]; // [lon, lat] WGS84
  lifecycleStatus: LifecycleStatus;
  catalogTier: CatalogTier;
  footprintCoverage: FootprintCoverage;
  developer: string;
  operator: string;
  utilityProvider: string;
  interconnectionStatus: FacilityRecord["power"]["interconnectionStatus"];
  ratedMw?: number;
  ratingAsOf?: string;
  annualWaterAsOf?: string;
  annualWaterEpistemic?: EpistemicStatus;
  annualWaterProjection?: boolean;
  electricityAsOf?: string;
  ratingScope?: RatingScope;
  ratingEpistemic?: EpistemicStatus;
  annualElectricityMwh?: number;
  electricityEpistemic?: EpistemicStatus;
  operationalMw: number | null;
  operationalMwEpistemic: EpistemicStatus;
  totalPlannedMw: number | null;
  totalPlannedMwEpistemic: EpistemicStatus;
  coolingArchitecture: CoolingArchitecture;
  peakOrAvgWaterMgd: number | null;
  annualWaterMgy: number | null;
  waterEpistemic: EpistemicStatus;
  waterProjection?: boolean;
  watershedStress: WatershedStress;
  moratoriumOrLitigationActive: boolean;
  usgsGaugeSiteId: string;
  nwsStationId: string;
  grossSqFt: number | null;
  mappedPolygonCount: number;
  sourceTags: string[];
  lastVerified: string;
  lastUpdated: string;
}

export interface FleetSummaryMetadata {
  totalFacilities: number;
  statesCovered: number;
  byTier: Record<CatalogTier, number>;
  byFootprintCoverage: Record<FootprintCoverage, number>;
  byIso: Partial<Record<IsoRegion, number>>;
  byStatus: Partial<Record<LifecycleStatus, number>>;
  verifiedOperationalMwTotal: number;
  verifiedPlannedMwTotal: number;
  reportedOrProposedMwTotal: number;
  powerFacilityCount: number;
  bothFacilityCount: number;
  disclosedWaterFacilityCount: number;
  undisclosedWaterFacilityCount: number;
  contestedOrMoratoriumCount: number;
  censusGeneratedAt: string;
}

export interface CampusFootprintProps {
  facilityId: string;
  zoneKind:
    | "campus_boundary"
    | "operational_hall"
    | "planned_expansion"
    | "substation_yard"
    | "cooling_yard"
    | "building"
    | "campus";
  label: string;
  mwLabel?: string;
  sqft?: number | null;
  status: LifecycleStatus;
}

export interface IsoRegionProps {
  id: IsoRegion;
  name: IsoRegion;
  fullName: string;
  queueNote: string;
  gridStressLevel: "elevated" | "high" | "severe" | "moderate";
}

export interface LiveStationWeather {
  stationId: string;
  observedAt: string | null;
  tempC: number | null;
  tempF: number | null;
  relativeHumidityPct: number | null;
  wetBulbC: number | null;
  wetBulbF: number | null;
  thermalRegime:
    | "free_economizer"
    | "adiabatic_assist"
    | "peak_chiller_evap"
    | "unavailable";
  sourceUrl: string;
  status: ObservationStatus;
  error?: string;
}

export interface LiveBasinHydrology {
  siteId: string;
  siteName: string | null;
  observedAt: string | null;
  dischargeCfs: number | null;
  unit: "ft3/s";
  sourceUrl: string;
  status: ObservationStatus;
  error?: string;
}

export interface LiveFacilityTelemetry {
  facilityId: string;
  fetchedAt: string;
  weather: LiveStationWeather;
  hydrology: LiveBasinHydrology;
}

export type GridFuelCategory =
  | "nuclear"
  | "gas"
  | "coal"
  | "wind"
  | "solar"
  | "hydro"
  | "other";

export interface GridFuelMixItem {
  fuel: GridFuelCategory;
  label: string;
  mw: number;
  sharePct: number;
}

export interface LiveIsoGridSnapshot {
  isoRegion: IsoRegion;
  eiaRespondent: string;
  observedAt: string | null;
  demandMw: number | null;
  netGenerationMw: number | null;
  interchangeMw: number | null;
  fuelMix: GridFuelMixItem[];
  sourceUrl: string;
  status: ObservationStatus;
  error?: string;
}

export interface LiveGridFeed {
  fetchedAt: string;
  status: "live" | "stale" | "degraded";
  sourceUrl: string;
  regions: Partial<Record<IsoRegion, LiveIsoGridSnapshot>>;
  error?: string;
}

export interface LiveRegulatoryItem {
  documentNumber: string;
  title: string;
  agencies: string[];
  publicationDate: string;
  type: string;
  abstract: string;
  htmlUrl: string;
  pdfUrl: string | null;
}

export interface LiveRegulatoryFeed {
  fetchedAt: string;
  status: "live" | "degraded";
  sourceUrl: string;
  items: LiveRegulatoryItem[];
  error?: string;
}

export type PulseStream = "federal_register" | "sec_edgar" | "peeringdb";

export interface LivePulseSignal {
  id: string;
  stream: PulseStream;
  title: string;
  publisher: string;
  publishedAt: string;
  summary: string;
  url: string;
  pdfUrl?: string | null;
  isoRegions?: IsoRegion[];
  states?: string[];
  matchedFacilityIds?: string[];
  epistemic: EpistemicStatus;
  documentNumber?: string;
  tickerOrCik?: string;
  peeringDbFacId?: number | null;
}

export interface LivePulseFeed {
  fetchedAt: string;
  window: ActivityWindow;
  status: "live" | "stale" | "degraded";
  streamStatus: Record<PulseStream, "live" | "stale" | "degraded">;
  items: LivePulseSignal[];
  error?: string;
}

export interface FacilitiesApiResponse {
  facilities: FacilityRecord[];
  footprints: GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
  isoRegions: GeoJSON.FeatureCollection<
    GeoJSON.Polygon | GeoJSON.MultiPolygon,
    IsoRegionProps
  >;
}

export interface FacilitiesIndexApiResponse {
  facilities: FacilityIndexItem[];
  summary: FleetSummaryMetadata;
  isoRegions: GeoJSON.FeatureCollection<
    GeoJSON.Polygon | GeoJSON.MultiPolygon,
    IsoRegionProps
  >;
}

export type FacilitySummaryPin = [state: string, lng: number, lat: number];

export interface FacilitiesSummaryApiResponse {
  summary: FleetSummaryMetadata;
  pins: FacilitySummaryPin[];
}

export interface FacilityDetailApiResponse {
  facility: FacilityRecord;
  footprints: GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
  telemetry: LiveFacilityTelemetry;
  gridSnapshot?: LiveIsoGridSnapshot | null;
}

export interface TelemetrySummaryApiResponse {
  fetchedAt: string;
  stations: Record<string, LiveStationWeather>;
  gauges: Record<string, LiveBasinHydrology>;
}

export type ImpactTopic = "water" | "electricity" | "water-price" | "electricity-price" | "jobs" | "tax" | "buildings";
export interface ImpactSeries {
  id: string;
  place: string; // "US", a state abbreviation, or a local place slug
  topic: ImpactTopic;
  label: string;
  scope: string;
  unit: string;
  kind: "observed" | "estimate" | "projection" | "tariff";
  note: string;
  source: string;
  url: string;
  points: { period: string; value: number; url?: string }[];
}
export interface ProjectMilestone {
  site: string;
  date: string; // YYYY, YYYY-MM or YYYY-MM-DD
  event: "proposed" | "permitted" | "construction" | "opened" | "expanded" | "completed" | "update";
  topic: "water" | "electricity" | "noise" | "jobs" | "tax" | "development";
  kind: "plan" | "reported" | "observed";
  text: string;
  source: string;
  url: string;
}

export interface LocalFinding {
  place: string;
  date: string;
  checked: string;
  topic: "jobs" | "tax" | "buildings" | "water-price" | "noise";
  kind: "registry" | "reported" | "tariff" | "projection" | "plan" | "estimate" | "observed" | "reference";
  title: string;
  text: string;
  source: string;
  url: string;
  value?: number;
  unit?: string;
  site?: string;
}

export interface LocalEdition {
  day: string;
  records: LocalFinding[];
  summary: {areas: number; original: number; matched: number; originalMatched: number; held: number};
  coverage: Record<string, {
    counts: Partial<Record<LocalFinding["topic"], number>>;
    payrollYears: number;
    search: { day: string; web: string; pendingSince?: string; sitemaps: number; pages: number } | null;
  }>;
}

export interface ImpactResponse {
  local?: Pick<LocalEdition, "day" | "records">;
  series: ImpactSeries[];
  milestones: ProjectMilestone[];
  refreshed: string | null;
  scope?: "home" | "place";
  /** National overview only. Computed before removing site and local details. */
  visit?: import("./visit.ts").Visit;
}

export interface CommunityArea {
  bounds: number[]; // west, south, east, north. Unwrap longitude across the date line.
  name: string;
  state: string;
  fips: string;
  sites: string[];
}

export interface StoryEdition {
  version: 1;
  day: string;
  run: string | null;
  localDay: string | null;
  annualDay: string | null;
  places: string[];
  stories: import("./storyEngine.ts").VisualStory[];
  commitments: import("./commitmentEngine.ts").Commitment[];
  scope?: "home" | "place";
  localStoryCount?: number;
}

// Every assertion stays attached to the document and scope that supports it.
export type RecordKind = "lead"|"contract"|"plan"|"reported"|"observed"|"account"|"policy"|"context";
export type Medium = "government"|"company"|"utility"|"news"|"social"|"video"|"community"|"registry"|"research";
export type EvidenceEntry = {
  collection?:"awards"|"sources"|"national"|"leads";
  references?:string[];
  scope?:"program";
  dataset?:string;
  checked?:string;
  places?:string[]; // additional overlapping geographies, counted once
  id:string; // stable identifier
  place:string; // community key, state code when a locality cannot be assigned safely, or US
  project:string; // contract or subject name
  site?:string; // only for an exact site match
  topic: ImpactTopic|"noise"|"investment"|"community";
  kind: RecordKind;
  medium: Medium;
  date:string; // YYYY, YYYY-MM or YYYY-MM-DD, evidence period or publication date
  title:string; // short finding
  text:string;
  limit:string; // material caveat
  value:number|null;
  unit:string|null;
  source:string; // issuer or attributed speaker
  url:string;
  locator:string; // page, award ID, section, timestamp, post or similar
  due?:string;
  deal?:string; // shared identifier across comparable claims
  stage?:"historical"|"projected"|"contracted"|"progress"|"final";
  outcome?:"met"|"missed"; // independent determinations only
  pilot?:number; // 1-10 as frozen in docs/pilot.json
};
export type EvidenceBook = {day:string; run:string|null; records:EvidenceEntry[]};
