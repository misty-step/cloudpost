#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  ALL_FOOTPRINTS, ALL_INDEX_ITEMS, BASE_INDEX_ITEMS, withSiteEvidence, FLEET_SUMMARY, getFacilityRecordById,
} from "../src/data/index.ts";
import dossiersJson from "../src/data/flagship-dossiers.json" with { type: "json" };
import { recordToIndexItem } from "../src/data/recordToIndexItem.ts";
import { STATE_NAMES } from "../src/shared/query.ts";
import { computeFleetSummary, hasPowerFigure, hasWaterFigure } from "../src/shared/fleet.ts";
import type { FacilityIndexItem, FacilityRecord } from "../src/shared/types.ts";
import { isCalendarDate, validateFacilities, validateFacilityIndex } from "../src/shared/validate.ts";

// Stable per ID, so adding a site or changing sort order can't move another site's review.
export function nightlySites(index: FacilityIndexItem[], day: number) {
  return index.filter(site => {
    const interval = (site.lifecycleStatus !== "operational" && site.lifecycleStatus !== "unknown") || site.moratoriumOrLitigationActive ? 7 : 90;
    const slot = createHash("sha256").update(site.id).digest().readUInt32BE();
    return slot % interval === day % interval;
  });
}

function calendarDate(value: string) {
  if (!isCalendarDate(value)) {
    throw new Error(`Expected a calendar date (YYYY-MM-DD), got "${value}"`);
  }
  return Date.parse(value);
}

export function syncIndex(index: FacilityIndexItem[], dossiers: FacilityRecord[]) {
  const validation = validateFacilities(dossiers);
  if (!validation.valid) throw new Error(validation.errors.join("\n"));
  const footprintCounts = new Map<string, number>();
  for (const { properties: { facilityId } } of ALL_FOOTPRINTS.features) {
    footprintCounts.set(facilityId, (footprintCounts.get(facilityId) ?? 0) + 1);
  }
  const rows = new Map(index.map(row => [row.id, row]));
  const required = new Set(index
    .filter(row => row.catalogTier !== "registry" || row.sourceTags.includes("curated"))
    .map(row => row.id));
  for (const dossier of dossiers) {
    calendarDate(dossier.lastVerified);
    if (dossier.lastUpdated) calendarDate(dossier.lastUpdated);
    for (const source of dossier.sources) {
      if (!source.publisher?.trim() || !source.title?.trim()) {
        throw new Error(`${dossier.id}: missing publisher or title for ${source.id}`);
      }
      calendarDate(source.date);
    }
    const row = recordToIndexItem(dossier, footprintCounts);
    const previous = rows.get(row.id);
    for (const [tag, field] of [["peeringdb", "peeringDbFacId"], ["epa_echo", "epaRegistryId"]] as const) {
      if (!previous?.sourceTags.includes(tag) && !row.sourceTags.includes(tag)) continue;
      if (!row.sourceTags.includes(tag) || !dossier.registryMetadata?.[field]) {
        throw new Error(`${row.id}: preserve the ${tag} registry link and ${field}`);
      }
    }
    if (!row.sourceTags.includes("curated")) row.sourceTags = [...row.sourceTags, "curated"];
    rows.set(dossier.id, row);
    required.delete(dossier.id);
  }
  if (required.size) throw new Error(`Missing dossiers: ${[...required].join(", ")}`);
  const items = [...rows.values()];
  for (const row of items) {
    const count = footprintCounts.get(row.id) ?? 0;
    if (row.mappedPolygonCount !== count || (row.footprintCoverage === "verified_polygons") !== (count > 0)) {
      throw new Error(`${row.id}: footprint metadata disagrees with ${count} mapped polygons`);
    }
  }
  const check = validateFacilityIndex(items);
  if (!check.valid) throw new Error(check.errors.join("\n"));
  return items;
}

if (import.meta.main) {
  const [arg, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("Usage: bun run research [YYYY-MM-DD | --sync]");
  if (arg === "--sync") {
    const items = syncIndex(BASE_INDEX_ITEMS, dossiersJson as FacilityRecord[]);
    const totals = computeFleetSummary(withSiteEvidence(items), FLEET_SUMMARY.censusGeneratedAt);
    writeFileSync(new URL("../src/data/us-census-index.json", import.meta.url), JSON.stringify(items));
    writeFileSync(new URL("../src/data/fleet-summary.json", import.meta.url), JSON.stringify(totals));
    console.log(JSON.stringify(totals));
  } else {
    const date = arg ?? new Date().toISOString().slice(0, 10);
    console.log(JSON.stringify(worklist(date), null, 2));
  }
}

export function worklist(date: string, index = ALL_INDEX_ITEMS) {
  const day = calendarDate(date) / 86400000;
  const states = Object.keys(STATE_NAMES).sort();
  const cycle = Math.ceil(states.length / 3);
  const discover = states.filter((_, i) => i % cycle === day % cycle);
  const sites = nightlySites(index, day).map(site => ({
    id: site.id,
    query: `${site.name} ${site.city} ${STATE_NAMES[site.state]} data center permit power water`,
    status: site.lifecycleStatus,
    reviewed: site.lastVerified,
    sources: getFacilityRecordById(site.id)!.sources.map(source => source.url),
  }));
  // Sites with one quantity get a separate search for the missing one every two weeks.
  const gaps = [...indexGaps(index, day), ...waterSweep(index, day)].map(site => {
    const need = hasWaterFigure(site) ? "annual electricity MWh or site power capacity MW" :
      "water utility bills, annual water use in gallons, water permit or withdrawal";
    const address = getFacilityRecordById(site.id)!.parcel.parcelNote;
    return { id: site.id + "-gap", query: `${site.name} ${address} ${site.city} ${site.state} data center ${need}` };
  });
  return { date, discover, sites, gaps };
}

export function indexGaps(index: FacilityIndexItem[], day: number) {
  return index.filter(site => hasPowerFigure(site) !== hasWaterFigure(site) &&
    createHash("sha256").update("gap/" + site.id).digest().readUInt32BE() % 14 === day % 14);
}


// Every site missing both resources gets a dedicated water search each cycle.
export function waterSweep(index: FacilityIndexItem[], day: number) {
  return index.filter(site => !hasWaterFigure(site) && !hasPowerFigure(site) &&
    createHash("sha256").update("water/" + site.id).digest().readUInt32BE() % 45 === day % 45);
}
