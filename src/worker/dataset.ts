import {
  classifyFacilityMwSplit,
  computeFleetSummary,
  isProposalFacilityItem,
  isVerifiedFacilityItem,
} from "../shared/fleet.ts";
import type { CampusFootprintProps } from "../shared/types.ts";
export { recordToIndexItem } from "../data/recordToIndexItem.ts";

export {
  ALL_FACILITIES, ALL_FOOTPRINTS, ALL_INDEX_ITEMS, ISO_REGIONS, FLEET_SUMMARY,
  getFacilityRecordById, getFootprintsForFacility,
} from "../data/index.ts";

export function countFootprintsByFacility(
  footprints: GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const feat of footprints.features) {
    const fid = feat?.properties?.facilityId;
    if (fid) {
      counts.set(fid, (counts.get(fid) ?? 0) + 1);
    }
  }
  return counts;
}

export {
  classifyFacilityMwSplit,
  computeFleetSummary,
  isProposalFacilityItem,
  isVerifiedFacilityItem,
};
