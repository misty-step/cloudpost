import type { FacilityRecord } from "../shared/types.ts";
import { ALL_INDEX_ITEMS, getFacilityRecordById } from "./catalog.ts";
export * from "./catalog.ts";

// Bulk validation and publication use the complete set. Request handlers
// import catalog.ts directly so a summary does not hydrate every dossier.
export const ALL_FACILITIES: FacilityRecord[] = ALL_INDEX_ITEMS.map((item) => {
  const record = getFacilityRecordById(item.id);
  if (!record) {
    throw new Error(`Failed to hydrate facility record for "${item.id}"`);
  }
  return record;
});
