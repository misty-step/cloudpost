import type {
  CatalogTier,
  FacilityIndexItem,
  FleetSummaryMetadata,
  FootprintCoverage,
  IsoRegion,
  LifecycleStatus,
} from "./types.ts";

export function capacityMw(item: FacilityIndexItem) {
  return item.totalPlannedMw ?? item.operationalMw ?? item.ratedMw ?? null;
}

export function hasPowerFigure(item: FacilityIndexItem) {
  return capacityMw(item) !== null || item.annualElectricityMwh != null;
}

export function hasWaterFigure(item: FacilityIndexItem) {
  return item.waterEpistemic !== "undisclosed" &&
    (item.peakOrAvgWaterMgd !== null || item.annualWaterMgy !== null);
}

/**
 * Returns true when a campus is strictly verified (excluding provisional sites,
 * unpermitted proposed entries, and campuses carrying press-reported MW).
 */
export function isVerifiedFacilityItem(item: FacilityIndexItem): boolean {
  return (
    item.lifecycleStatus !== "unknown" &&
    item.catalogTier !== "provisional" &&
    item.lifecycleStatus !== "proposed" &&
    item.operationalMwEpistemic !== "reported" &&
    item.totalPlannedMwEpistemic !== "reported"
  );
}

/**
 * Returns true when a campus belongs to the unpermitted / speculative
 * proposal pipeline (`provisional` tier or `proposed` lifecycle status).
 */
export function isProposalFacilityItem(item: FacilityIndexItem): boolean {
  return item.catalogTier === "provisional" || item.lifecycleStatus === "proposed";
}

// Full build-out can include operating power. Only use a reported operating
// value for the pipeline when no build-out value has been published.
export function classifyFacilityMwSplit(item: FacilityIndexItem) {
  const proposal = isProposalFacilityItem(item);
  const operating = Number.isFinite(item.operationalMw) ? item.operationalMw : null;
  const planned = Number.isFinite(item.totalPlannedMw) ? item.totalPlannedMw : null;
  const speculativeOperating = proposal || item.operationalMwEpistemic === "reported";
  const speculativePlan = proposal || item.totalPlannedMwEpistemic === "reported";
  return {
    verifiedOperationalMw: speculativeOperating ? null : operating,
    verifiedPlannedMw: speculativePlan ? null : planned,
    reportedOrProposedMw: planned === null && speculativeOperating ? operating : speculativePlan ? planned : null,
  };
}

/**
 * Computes canonical FleetSummaryMetadata across a FacilityIndexItem[] slice.
 */
export function computeFleetSummary(
  items: FacilityIndexItem[],
  censusGeneratedAt = new Date().toISOString(),
): FleetSummaryMetadata {
  const states = new Set<string>();
  const byTier: Record<CatalogTier, number> = {
    flagship: 0,
    registry: 0,
    provisional: 0,
  };
  const byFootprintCoverage: Record<FootprintCoverage, number> = {
    verified_polygons: 0,
    point_only: 0,
  };
  const byIso: Partial<Record<IsoRegion, number>> = {};
  const byStatus: Partial<Record<LifecycleStatus, number>> = {};

  let verifiedOperationalMwTotal = 0;
  let verifiedPlannedMwTotal = 0;
  let reportedOrProposedMwTotal = 0;
  let powerFacilityCount = 0;
  let bothFacilityCount = 0;
  let disclosedWaterFacilityCount = 0;
  let undisclosedWaterFacilityCount = 0;
  let contestedOrMoratoriumCount = 0;

  for (const item of items) {
    if (item.state) {
      states.add(item.state.trim().toUpperCase());
    }
    byTier[item.catalogTier] += 1;
    byFootprintCoverage[item.footprintCoverage] += 1;
    byIso[item.isoRegion] = (byIso[item.isoRegion] ?? 0) + 1;
    byStatus[item.lifecycleStatus] = (byStatus[item.lifecycleStatus] ?? 0) + 1;

    const split = classifyFacilityMwSplit(item);
    if (split.verifiedOperationalMw !== null) verifiedOperationalMwTotal += split.verifiedOperationalMw;
    if (split.verifiedPlannedMw !== null) verifiedPlannedMwTotal += split.verifiedPlannedMw;
    if (split.reportedOrProposedMw !== null) reportedOrProposedMwTotal += split.reportedOrProposedMw;

    const power = hasPowerFigure(item);
    if (power) powerFacilityCount++;
    if (hasWaterFigure(item)) {
      if (power) bothFacilityCount++;
      disclosedWaterFacilityCount += 1;
    } else {
      undisclosedWaterFacilityCount += 1;
    }

    if (
      item.lifecycleStatus === "contested" ||
      item.lifecycleStatus === "moratorium" ||
      item.moratoriumOrLitigationActive
    ) {
      contestedOrMoratoriumCount += 1;
    }
  }

  return {
    totalFacilities: items.length,
    statesCovered: states.size,
    byTier,
    byFootprintCoverage,
    byIso,
    byStatus,
    verifiedOperationalMwTotal: Math.round(verifiedOperationalMwTotal),
    verifiedPlannedMwTotal: Math.round(verifiedPlannedMwTotal),
    reportedOrProposedMwTotal: Math.round(reportedOrProposedMwTotal),
    powerFacilityCount,
    bothFacilityCount,
    disclosedWaterFacilityCount,
    undisclosedWaterFacilityCount,
    contestedOrMoratoriumCount,
    censusGeneratedAt,
  };
}
