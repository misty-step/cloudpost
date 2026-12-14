import type {
  CatalogTier,
  EpistemicStatus,
  FacilityIndexItem,
  FacilityRecord,
  FootprintCoverage,
} from "../shared/types.ts";

export function recordToIndexItem(
  f: FacilityRecord,
  footprintCounts?: Map<string, number>,
): FacilityIndexItem {
  const mappedCount =
    f.registryMetadata?.mappedPolygonCount ?? footprintCounts?.get(f.id) ?? 0;
  const footprintCoverage: FootprintCoverage =
    f.footprintCoverage ?? (mappedCount > 0 ? "verified_polygons" : "point_only");
  const catalogTier: CatalogTier = f.catalogTier ?? "flagship";

  const peakWater = f.waterAndCooling.peakOrAvgWaterMgd;
  const annualWater = f.waterAndCooling.annualWaterMgy;
  let waterEpistemic: EpistemicStatus = "undisclosed";
  if (
    peakWater.epistemic !== "undisclosed" &&
    typeof peakWater.value === "number" &&
    Number.isFinite(peakWater.value)
  ) {
    waterEpistemic = peakWater.epistemic;
  } else if (
    annualWater.epistemic !== "undisclosed" &&
    typeof annualWater.value === "number" &&
    Number.isFinite(annualWater.value)
  ) {
    waterEpistemic = annualWater.epistemic;
  }

  return {
    id: f.id,
    name: f.name,
    marketCluster: f.marketCluster,
    city: f.city,
    county: f.county,
    state: f.state,
    isoRegion: f.isoRegion,
    coordinates: f.coordinates,
    lifecycleStatus: f.lifecycleStatus,
    catalogTier,
    footprintCoverage,
    developer: f.stakeholders.developer,
    operator: f.stakeholders.operator,
    utilityProvider: f.power.utilityProvider,
    interconnectionStatus: f.power.interconnectionStatus,
    ...(f.power.ratedMw?.value != null && {
      ratedMw: f.power.ratedMw.value, ratingAsOf: f.power.ratedMw.asOf, ratingScope: f.power.ratedMw.scope, ratingEpistemic: f.power.ratedMw.epistemic,
    }),
    ...(f.power.annualElectricityMwh?.value != null && {
      annualElectricityMwh: f.power.annualElectricityMwh.value,
      electricityAsOf: f.power.annualElectricityMwh.asOf,
      electricityEpistemic: f.power.annualElectricityMwh.epistemic,
    }),
    operationalMw: f.power.operationalMw.value,
    operationalMwEpistemic: f.power.operationalMw.epistemic,
    totalPlannedMw: f.power.totalPlannedMw.value,
    totalPlannedMwEpistemic: f.power.totalPlannedMw.epistemic,
    coolingArchitecture: f.waterAndCooling.coolingArchitecture,
    peakOrAvgWaterMgd:
      waterEpistemic === "undisclosed" ? null : peakWater.value,
    annualWaterMgy:
      waterEpistemic === "undisclosed" ? null : annualWater.value,
    ...(annualWater.value !== null && {
      annualWaterAsOf: annualWater.asOf,
      annualWaterEpistemic: annualWater.epistemic,
      annualWaterProjection: annualWater.projection ?? false,
    }),
    waterEpistemic,
    ...((peakWater.value !== null ? peakWater : annualWater).projection && { waterProjection: true }),
    watershedStress: f.waterAndCooling.watershedStress,
    moratoriumOrLitigationActive: f.regulatory.moratoriumOrLitigationActive,
    usgsGaugeSiteId: f.waterAndCooling.usgsGaugeSiteId,
    nwsStationId: f.waterAndCooling.nwsStationId,
    grossSqFt: f.parcel.grossSqFt.value ?? f.registryMetadata?.im3SqFt ?? null,
    mappedPolygonCount: mappedCount,
    sourceTags:
      f.registryMetadata?.sourceTags ??
      Array.from(new Set(f.sources.map((s) => s.kind))),
    lastVerified: f.lastVerified,
    lastUpdated: f.lastUpdated ?? f.lastVerified,
  };
}
