#!/usr/bin/env bun
import { mapPool } from "../src/shared/pool.ts";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  ALL_FACILITIES,
  ALL_FOOTPRINTS,
  ALL_INDEX_ITEMS,
  FLEET_SUMMARY,
  ISO_REGIONS,
} from "../src/data/index.ts";
import type { FacilityRecord, IsoRegion } from "../src/shared/types.ts";
import {
  isSafeHttpUrl,
  validateFacilities,
  validateFacilityIndex,
  validateFootprints,
  validateIsoRegions,
} from "../src/shared/validate.ts";
import { fetchRegulatoryFeed } from "../src/worker/regulatory.ts";
import { fetchBatchedBasinHydrology, fetchStationWeather } from "../src/worker/telemetry.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const REQUIRED_ISOS: IsoRegion[] = [
  "PJM",
  "ERCOT",
  "MISO",
  "WECC",
  "CAISO",
  "SERC",
  "SPP",
  "NYISO",
  "ISO-NE",
];

const LEGACY_ZONE_KINDS = new Set([
  "campus_boundary",
  "operational_hall",
  "planned_expansion",
  "substation_yard",
  "cooling_yard",
]);

interface UrlCheckOutcome {
  url: string;
  status: number | null;
  category: "ok" | "bot_guarded" | "broken" | "unavailable";
  detail?: string;
}

function httpOutcome(url: string, status: number): UrlCheckOutcome {
  if (status >= 200 && status < 300) return { url, status, category: "ok" };
  const category = status === 403 || status === 429 ? "bot_guarded"
    : status === 404 || status === 410 ? "broken" : "unavailable";
  return { url, status, category, detail: `HTTP ${status}` };
}

export async function checkSingleUrl(
  url: string, timeoutMs = 8000,
  fetchFn: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<UrlCheckOutcome> {
  if (!isSafeHttpUrl(url)) return { url, status: null, category: "broken", detail: "Invalid URL" };
  const attempt = async (method: "HEAD" | "GET"): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchFn(url, {
        method,
        redirect: "follow",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml,application/json,*/*;q=0.8",
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    // A publisher may reject HEAD even with a 404 or 503 on a working page.
    const head = await attempt("HEAD").catch(() => null);
    await head?.body?.cancel();
    if (head && (head.ok || head.status === 429)) return httpOutcome(url, head.status);
    const res = await attempt("GET");
    await res.body?.cancel();
    return httpOutcome(url, res.status);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    if (msg.includes("TooManyRedirects")) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const manual = await fetchFn(url, {
            method: "GET",
            redirect: "manual",
            headers: { "User-Agent": BROWSER_UA },
            signal: controller.signal,
          });
          await manual.body?.cancel();
          const loc = manual.headers.get("location");
          if (manual.status >= 300 && manual.status < 400 && loc === url) {
            return {
              url,
              status: manual.status,
              category: "bot_guarded",
              detail: "WAF cookie redirect loop",
            };
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Keep the original error below.
      }
    }
    return {
      url,
      status: null,
      category: "unavailable",
      detail: err instanceof Error && err.name === "AbortError" ? `Timeout after ${timeoutMs}ms` : msg,
    };
  }
}

// Some publishers reset the connection or return 404 to Bun but serve the
// same URL in Chrome. Only a direct success can clear the original failure.
async function retryInBrowser(results: UrlCheckOutcome[]) {
  const pending = results.filter(r =>
    (r.category === "unavailable" && r.status === null) || r.status === 404 || r.status === 410,
  );
  const executablePath = process.env.CHROME_PATH || Bun.which("google-chrome") || Bun.which("chromium");
  if (!pending.length || !executablePath) return;
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath });
  try {
    await mapPool(pending, 6, async result => {
      const page = await browser.newPage({ javaScriptEnabled: false, acceptDownloads: false });
      try {
        await page.route("**/*", route => {
          const req = route.request();
          return req.isNavigationRequest() && req.frame() === page.mainFrame() && isSafeHttpUrl(req.url())
            ? route.continue() : route.abort();
        });
        const response = await page.goto(result.url, { waitUntil: "commit", timeout: 8000 });
        if (response?.ok() && !response.request().redirectedFrom()) {
          result.status = response.status();
          result.category = "ok";
          delete result.detail;
          console.log(`  - Chrome HTTP ${result.status} ${result.url}`);
        }
      } catch {
        // A second transport error leaves the original failure in the report.
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const withNetwork = process.argv.includes("--network");
  const rootDir = resolve(dirname(new URL(import.meta.url).pathname), "..");

  if (ALL_INDEX_ITEMS.length === 0 || ALL_FACILITIES.length === 0) {
    console.error("FAIL: census index / ALL_FACILITIES is empty.");
    process.exit(1);
  }

  const indexRes = validateFacilityIndex(ALL_INDEX_ITEMS);
  const facilityRes = validateFacilities(ALL_FACILITIES);
  const footprintResVsIndex = validateFootprints(
    ALL_FOOTPRINTS,
    ALL_INDEX_ITEMS as unknown as FacilityRecord[],
  );
  const footprintResVsFacilities = validateFootprints(ALL_FOOTPRINTS, ALL_FACILITIES);
  const isoRes = validateIsoRegions(ISO_REGIONS);

  const invariantErrors: string[] = [];

  if (FLEET_SUMMARY.totalFacilities < 2200) {
    invariantErrors.push(
      `totalFacilities ${FLEET_SUMMARY.totalFacilities} < 2200 minimum`,
    );
  }
  if (ALL_INDEX_ITEMS.length !== FLEET_SUMMARY.totalFacilities) {
    invariantErrors.push(
      `ALL_INDEX_ITEMS.length (${ALL_INDEX_ITEMS.length}) !== FLEET_SUMMARY.totalFacilities (${FLEET_SUMMARY.totalFacilities})`,
    );
  }
  if (ALL_FACILITIES.length !== ALL_INDEX_ITEMS.length) {
    invariantErrors.push(
      `ALL_FACILITIES.length (${ALL_FACILITIES.length}) !== ALL_INDEX_ITEMS.length (${ALL_INDEX_ITEMS.length})`,
    );
  }
  if (FLEET_SUMMARY.statesCovered !== 51) {
    invariantErrors.push(`statesCovered ${FLEET_SUMMARY.statesCovered} !== 51`);
  }

  for (const iso of REQUIRED_ISOS) {
    const count = FLEET_SUMMARY.byIso[iso] ?? 0;
    if (count < 1) {
      invariantErrors.push(`ISO region ${iso} has 0 facilities`);
    }
  }
  if ((FLEET_SUMMARY.byIso["ISO-NE"] ?? 0) < 10) {
    invariantErrors.push(
      `ISO-NE facility count (${FLEET_SUMMARY.byIso["ISO-NE"] ?? 0}) < 10`,
    );
  }
  if ((FLEET_SUMMARY.byStatus.proposed ?? 0) < 18) {
    invariantErrors.push(
      `proposed facility count (${FLEET_SUMMARY.byStatus.proposed ?? 0}) < 18`,
    );
  }
  if (ALL_FOOTPRINTS.features.length < 1500) {
    invariantErrors.push(
      `real footprint polygons (${ALL_FOOTPRINTS.features.length}) < 1500`,
    );
  }

  if (existsSync(resolve(rootDir, "src/data/footprints-east.json"))) {
    invariantErrors.push("legacy synthetic file src/data/footprints-east.json still exists");
  }
  if (existsSync(resolve(rootDir, "src/data/footprints-west.json"))) {
    invariantErrors.push("legacy synthetic file src/data/footprints-west.json still exists");
  }

  for (const feat of ALL_FOOTPRINTS.features) {
    if (
      LEGACY_ZONE_KINDS.has(feat.properties.zoneKind) &&
      feat.geometry.coordinates[0].length <= 5
    ) {
      invariantErrors.push(
        `synthetic <=5-vertex legacy box found on ${feat.properties.facilityId} (${feat.properties.zoneKind})`,
      );
    }
  }

  const publicFootprintsPath = resolve(rootDir, "public/data/footprints-us.geojson");
  const srcFootprintsPath = resolve(rootDir, "src/data/footprints-us.json");
  if (!existsSync(publicFootprintsPath)) {
    invariantErrors.push("missing public/data/footprints-us.geojson");
  } else if (
    readFileSync(publicFootprintsPath, "utf8") !== readFileSync(srcFootprintsPath, "utf8")
  ) {
    invariantErrors.push(
      "public/data/footprints-us.geojson does not match src/data/footprints-us.json",
    );
  }

  const flagshipCount = ALL_FACILITIES.filter(f => (f.catalogTier ?? "flagship") === "flagship").length;
  if (flagshipCount !== FLEET_SUMMARY.byTier.flagship) {
    invariantErrors.push("Dossier count differs from the published summary");
  }

  const allErrors = [
    ...indexRes.errors,
    ...facilityRes.errors,
    ...footprintResVsIndex.errors,
    ...footprintResVsFacilities.errors,
    ...isoRes.errors,
    ...invariantErrors,
  ];

  console.log(
    `Schema summary: ${FLEET_SUMMARY.totalFacilities} records across ${FLEET_SUMMARY.statesCovered} jurisdictions (${flagshipCount} flagships, ${FLEET_SUMMARY.byTier.provisional} provisional, ${FLEET_SUMMARY.byTier.registry} registry), ${ALL_FOOTPRINTS.features.length} real polygons, ${ISO_REGIONS.features.length} ISO regions`,
  );
  console.log(
    `Capacity totals: ${FLEET_SUMMARY.verifiedOperationalMwTotal} MW verified operational, ${FLEET_SUMMARY.verifiedPlannedMwTotal} MW verified planned, ${FLEET_SUMMARY.reportedOrProposedMwTotal} MW reported/proposed | ${FLEET_SUMMARY.undisclosedWaterFacilityCount} undisclosed-water campuses`,
  );
  console.log(`ISOs: ${JSON.stringify(FLEET_SUMMARY.byIso)}`);
  console.log(`Statuses: ${JSON.stringify(FLEET_SUMMARY.byStatus)}`);

  if (allErrors.length > 0) {
    console.error(`Validation failed with ${allErrors.length} error(s):`);
    for (const err of allErrors.slice(0, 50)) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log("Static schema & invariant checks PASSED.");

  if (!withNetwork) {
    return;
  }

  console.log("\nRunning live network verification (--network)...");

  const curatedFacilities = ALL_FACILITIES.filter(
    (f) => f.catalogTier === "flagship" || f.catalogTier === "provisional",
  );
  const uniqueStations = Array.from(
    new Set(curatedFacilities.map((f) => f.waterAndCooling.nwsStationId)),
  );
  const uniqueGauges = Array.from(
    new Set(curatedFacilities.map((f) => f.waterAndCooling.usgsGaugeSiteId)),
  );
  const uniqueUrls = Array.from(
    new Set(
      ALL_FACILITIES.flatMap(f => f.catalogTier === "registry"
        ? f.sources.filter(s => s.id.startsWith("evidence-")).map(s => s.url)
        : [...f.sources.map(s => s.url), ...f.regulatory.permits.map(p => p.url)]
      ).map(url => url.split("#")[0]),
    ),
  );

  const weatherResults = await mapPool(uniqueStations, 6, (id) =>
    fetchStationWeather(id, { refresh: true, timeoutMs: 8000 }),
  );
  const weatherFailures = weatherResults.filter((w) => w.status !== "live");
  console.log(
    `NOAA NWS curated stations: ${weatherResults.length - weatherFailures.length}/${weatherResults.length} live, ${weatherResults.filter(w => w.status === "stale").length} stale, ${weatherResults.filter(w => w.status === "degraded").length} unavailable`,
  );
  for (const w of weatherFailures) {
    console.error(`  - NOAA ${w.stationId} ${w.status}: ${[w.observedAt, w.error].filter(Boolean).join(" · ")}`);
  }

  const gauges = await fetchBatchedBasinHydrology(uniqueGauges, { refresh: true, timeoutMs: 8000 });
  const gaugeResults = uniqueGauges.map(id => gauges[id]);
  const gaugeRateLimited = gaugeResults.filter(
    (g) => g.status !== "live" && g.error?.includes("HTTP 429"),
  );
  const gaugeFailures = gaugeResults.filter(
    (g) => g.status !== "live" && !g.error?.includes("HTTP 429"),
  );
  const gaugeLiveCount = gaugeResults.length - gaugeRateLimited.length - gaugeFailures.length;
  console.log(
    `USGS curated gauges: ${gaugeLiveCount}/${gaugeResults.length} live, ${gaugeRateLimited.length} rate-limited (HTTP 429), ${gaugeFailures.filter(g => g.status === "stale").length} stale, ${gaugeFailures.filter(g => g.status === "degraded").length} unavailable`,
  );
  for (const g of gaugeFailures) {
    console.error(`  - USGS ${g.siteId} ${g.status}: ${[g.observedAt, g.error].filter(Boolean).join(" · ")}`);
  }

  const regFeed = await fetchRegulatoryFeed({ refresh: true, timeoutMs: 8000 });
  console.log(
    `Federal Register feed: ${regFeed.status} (${regFeed.items.length} items)${regFeed.error ? ` — ${regFeed.error}` : ""}`,
  );

  const urlResults = await mapPool(uniqueUrls, 10, (url) => checkSingleUrl(url, 8000));
  await retryInBrowser(urlResults).catch(err => {
    console.warn("Chrome retry failed. Keeping unresolved link failures.", err.message);
  });
  const unavailableUrls = urlResults.filter(r => r.category === "unavailable");
  const okUrls = urlResults.filter((r) => r.category === "ok");
  const guardedUrls = urlResults.filter((r) => r.category === "bot_guarded");
  const brokenUrls = urlResults.filter((r) => r.category === "broken");
  console.log(
    `Provenance & permit URLs (${uniqueUrls.length} unique curated): ${okUrls.length} OK (2xx), ${guardedUrls.length} bot-guarded (403/429), ${brokenUrls.length} broken, ${unavailableUrls.length} unavailable`,
  );
  for (const b of unavailableUrls) {
    console.error(`  - UNAVAILABLE [${b.detail}] ${b.url}`);
  }
  for (const b of brokenUrls) {
    console.error(`  - BROKEN [${b.detail ?? "error"}] ${b.url}`);
  }

  if (
    weatherFailures.length > 0 ||
    gaugeFailures.length > 0 ||
    regFeed.status !== "live" ||
    unavailableUrls.length > 0 ||
    brokenUrls.length > 0
  ) {
    process.exit(1);
  }
  console.log("Live network verification PASSED.");
}

if (import.meta.main) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
