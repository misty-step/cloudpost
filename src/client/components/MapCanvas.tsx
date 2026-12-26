import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ChevronUp, Info, Maximize, Minus, Plus } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CampusFootprintProps, FacilitiesIndexApiResponse, FacilityIndexItem } from "@shared/types";
import { localArea } from "@shared/query";
import { hasPowerFigure } from "@shared/fleet";
import { isSafeHttpUrl } from "@shared/validate";
import { fetchNationalFootprints } from "../lib/api";
import { ESRI_WORLD_IMAGERY_TILES, US_CONTIGUOUS_BOUNDS, USGS_IMAGERY_TILES } from "../lib/constants";
import { awaitingConnection, isUndisclosedWater, isWithinActivityWindow } from "../lib/filters";
import type { AnalyticalLens, BasemapMode, MapViewState, ResolvedTheme } from "../lib/types";
import "../styles/map.css";

interface MapProps {
  facilities: FacilityIndexItem[];
  filtered?: boolean;
  area?: string;
  selected: FacilityIndexItem | null;
  theme: ResolvedTheme;
  lens: AnalyticalLens;
  basemap: BasemapMode;
  initialView?: MapViewState;
  isoRegions: FacilitiesIndexApiResponse["isoRegions"];
  onSelect: (id: string) => void;
  onMove: (view: MapViewState) => void;
}

type Footprints = GeoJSON.FeatureCollection<GeoJSON.Polygon, CampusFootprintProps>;
const EMPTY: Footprints = { type: "FeatureCollection", features: [] };
const PARCEL_ZOOM = 12;
const STREET_ZOOM = 7;
const USGS_TOPO_TILES = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}";
const COUNT_EXPR: maplibregl.ExpressionSpecification = ["get", "point_count"];
const FOOTPRINT_ACTIVE: maplibregl.ExpressionSpecification = ["boolean", ["feature-state", "selected"], false];
const BASEMAP_LAYERS: Record<BasemapMode, string> = {
  vector: "tiles-vector",
  satellite: "tiles-satellite",
  usgs: "tiles-usgs",
};

const keyFor = {
  capacity: {
    label: "Power figures",
    count: "with power figures",
    note: "Power figures include proposed capacity, equipment ratings and annual use.",
  },
  water: {
    label: "Water figures",
    count: "with water figures",
    note: "Water figures include daily rates and annual volumes. Some describe plans.",
  },
  grid: {
    label: "Grid pending",
    count: "awaiting full connection",
    note: "Grid connections can be queued, contested, phased or awaiting an upgrade. Dashed lines show grid regions.",
  },
  activity: {
    label: "Last 30 days",
    count: "updated in the last 30 days",
    note: "Updates refer to changes in the atlas. The event itself may have happened earlier.",
  },
};

function highlighted(site: FacilityIndexItem, lens: AnalyticalLens) {
  switch (lens) {
    case "capacity":
      return hasPowerFigure(site);
    case "water":
      return !isUndisclosedWater(site);
    case "grid":
      return awaitingConnection(site);
    case "activity":
      return isWithinActivityWindow(site.lastUpdated, "30d");
  }
}

function points(sites: FacilityIndexItem[], lens: AnalyticalLens): GeoJSON.FeatureCollection<GeoJSON.Point> {
  // Supercluster uses insertion order. Sorting the index must never move a group.
  const stable = [...sites].sort((a, b) => a.id.localeCompare(b.id, "en"));
  return {
    type: "FeatureCollection",
    features: stable.map(site => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: site.coordinates },
      properties: { id: site.id, matches: Number(highlighted(site, lens)) },
    })),
  };
}

// Resolve Manaburn's light-dark() colors through the browser before sending them to WebGL.
function mapColors(container: HTMLElement, theme: ResolvedTheme) {
  const sample = document.createElement("span");
  sample.style.colorScheme = theme;
  container.append(sample);
  function color(name: string) {
    sample.style.color = "var(--mb-" + name + ")";
    return getComputedStyle(sample).color;
  }
  const palette = {
    paper: color("surface"), ink: color("ink"), muted: color("muted"),
    accent: color("accent-text"), selection: color("accent-secondary"),
  };
  sample.remove();
  return palette;
}

function Credit({ name, url }: { name: string; url: string }) {
  return isSafeHttpUrl(url) ? <a href={url} target="_blank" rel="noopener noreferrer">{name}</a> : name;
}

function radiusExpr(compact: boolean): maplibregl.ExpressionSpecification {
  const groupSize: maplibregl.ExpressionSpecification = compact
    ? ["step", COUNT_EXPR, 9, 10, 11, 50, 13, 100, 15, 300, 17]
    : ["step", COUNT_EXPR, 11, 10, 14, 50, 17, 100, 20, 300, 23];
  return ["case", ["has", "point_count"], groupSize, 4];
}

function highlightRadiusExpr(compact: boolean, detailZoom: number): maplibregl.ExpressionSpecification {
  return ["step", ["zoom"], ["+", radiusExpr(compact), 1.5], detailZoom, 8.5];
}

function dotRadiusExpr(compact: boolean, detailZoom: number): maplibregl.ExpressionSpecification {
  return ["step", ["zoom"], radiusExpr(compact), detailZoom, 7];
}

function labelSizeExpr(compact: boolean): number | maplibregl.ExpressionSpecification {
  return compact ? 11 : ["step", COUNT_EXPR, 12, 50, 13, 100, 14];
}

function createMapStyle(
  { basemap, theme, lens, isoRegions, selected }: Pick<MapProps, "basemap" | "theme" | "lens" | "isoRegions" | "selected">,
  { paper, ink, muted, accent, selection }: ReturnType<typeof mapColors>,
  sites: ReturnType<typeof points>,
  outlines: Footprints,
  compact: boolean,
): maplibregl.StyleSpecification {
  const streets = basemap === "vector";
  const darkTopo = streets && theme === "dark";
  // Large campuses can span several miles. At phone width their full outline
  // and individual pins need to appear before the usual street-level cutoff.
  const detailZoom = selected ? 9 : PARCEL_ZOOM;
  const printOnly = streets ? STREET_ZOOM : 1;
  const gridOnly = lens === "grid" ? "visible" : "none";

  return {
    version: 8,
    sources: {
      geography: { type: "geojson", data: "/data/us-map.geojson" },
      // The National Map has gaps above z16. Magnify the last available tile
      // at street zoom while traced parcel geometry continues to resolve.
      "detail-vector": { type: "raster", tiles: [USGS_TOPO_TILES], tileSize: 256, maxzoom: 16 },
      "detail-satellite": { type: "raster", tiles: [ESRI_WORLD_IMAGERY_TILES], tileSize: 256, maxzoom: 18 },
      "detail-usgs": { type: "raster", tiles: [USGS_IMAGERY_TILES], tileSize: 256, maxzoom: 16 },
      regions: { type: "geojson", data: isoRegions },
      footprints: { type: "geojson", data: outlines, promoteId: "facilityId" },
      sites: {
        type: "geojson", data: sites, cluster: true, clusterRadius: compact ? 42 : 64, clusterMaxZoom: detailZoom - 1,
        clusterProperties: { matches: ["+", ["get", "matches"]] },
      },
    },
    layers: [
      { id: "paper", type: "fill", source: "geography", maxzoom: printOnly, paint: { "fill-color": paper } },
      { id: "borders", type: "line", source: "geography", maxzoom: printOnly,
        paint: { "line-color": ink, "line-width": 1, "line-opacity": 0.32 } },
      { id: "tiles-vector", type: "raster", source: "detail-vector", minzoom: STREET_ZOOM,
        layout: { visibility: basemap === "vector" ? "visible" : "none" },
        paint: {
          "raster-opacity": 0.85,
          "raster-saturation": -0.65,
          "raster-brightness-min": darkTopo ? 0.91 : 0,
          "raster-brightness-max": darkTopo ? 0.07 : 1,
        } },
      { id: "tiles-satellite", type: "raster", source: "detail-satellite", minzoom: 1,
        layout: { visibility: basemap === "satellite" ? "visible" : "none" },
        paint: { "raster-opacity": 1, "raster-saturation": -0.12 } },
      { id: "tiles-usgs", type: "raster", source: "detail-usgs", minzoom: 1,
        layout: { visibility: basemap === "usgs" ? "visible" : "none" },
        paint: { "raster-opacity": 1, "raster-saturation": -0.12 } },
      { id: "states", type: "symbol", source: "geography", maxzoom: printOnly,
        filter: ["has", "state"],
        layout: { "text-field": ["get", "state"], "text-font": ["IBM Plex Mono"], "text-size": compact ? 10 : 11,
          "text-letter-spacing": 0.16, "text-padding": 10 },
        paint: { "text-color": ink, "text-opacity": 0.74 } },
      { id: "cities", type: "symbol", source: "geography", minzoom: 2.8, maxzoom: STREET_ZOOM,
        filter: ["all", ["has", "city"], ["<=", ["get", "rank"], ["step", ["zoom"], 0, 3, 1, 4, 2, 5, 4, 6, 7]]],
        layout: { visibility: streets ? "visible" : "none", "text-field": ["get", "city"], "text-font": ["IBM Plex Sans"], "text-size": 12,
          "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 1.8,
          "symbol-sort-key": ["get", "rank"], "text-padding": 3 },
        paint: { "text-color": ink, "text-halo-color": paper, "text-halo-width": 2 } },
      { id: "grid-lines", type: "line", source: "regions", layout: { visibility: gridOnly },
        paint: { "line-color": accent, "line-dasharray": [4, 2], "line-width": 1.2, "line-opacity": 0.42 } },
      { id: "lots", type: "fill", source: "footprints", minzoom: detailZoom,
        paint: { "fill-color": ["case", FOOTPRINT_ACTIVE, accent, ink], "fill-opacity": ["case", FOOTPRINT_ACTIVE, 0.22, 0.12] } },
      { id: "lot-edge", type: "line", source: "footprints", minzoom: detailZoom,
        paint: { "line-color": ["case", FOOTPRINT_ACTIVE, accent, ink], "line-width": ["case", FOOTPRINT_ACTIVE, 2, 1] } },
      { id: "highlight", type: "circle", source: "sites", filter: [">", ["get", "matches"], 0],
        paint: {
          "circle-radius": highlightRadiusExpr(compact, detailZoom),
          "circle-color": accent, "circle-stroke-color": accent, "circle-stroke-width": 1.25,
        } },
      { id: "dots", type: "circle", source: "sites",
        paint: {
          "circle-radius": dotRadiusExpr(compact, detailZoom),
          "circle-color": ["case", [">", ["get", "matches"], 0], accent, muted],
          "circle-stroke-color": paper, "circle-stroke-width": 1.5,
        } },
      { id: "labels", type: "symbol", source: "sites", filter: ["has", "point_count"],
        layout: { "text-field": ["to-string", COUNT_EXPR], "text-font": ["IBM Plex Mono"], "text-allow-overlap": true,
          "text-size": labelSizeExpr(compact), "text-padding": compact ? 7 : 10 },
        paint: { "text-color": paper } },
      { id: "selected", type: "circle", source: "sites", filter: ["==", ["get", "id"], selected?.id ?? ""],
        paint: { "circle-radius": 13, "circle-opacity": 0, "circle-stroke-color": selection, "circle-stroke-width": 2.5 } },
    ],
  };
}

function overview(map: maplibregl.Map, facilities?: FacilityIndexItem[], duration = 420, area?: string) {
  const bounds = new maplibregl.LngLatBounds();
  const box = area ? localArea(area)?.bounds : undefined;
  if (facilities?.length) {
    for (const site of facilities) bounds.extend(site.coordinates);
  } else if (box?.length === 4) {
    bounds.extend([box[0], box[1]]);
    bounds.extend([box[2], box[3]]);
  } else {
    bounds.extend(US_CONTIGUOUS_BOUNDS);
  }
  const { clientWidth, clientHeight } = map.getContainer();
  const gutter = Math.min(clientWidth * 0.07, 64);
  const vertical = Math.min(clientHeight * 0.27, 74);
  map.fitBounds(bounds, {
    padding: { top: vertical, left: gutter, right: gutter, bottom: vertical },
    maxZoom: 14, duration, linear: true,
  });
}

function frameSite(map: maplibregl.Map, site: FacilityIndexItem, outlines: Footprints | null, duration: number) {
  const bounds = new maplibregl.LngLatBounds(site.coordinates, site.coordinates);
  for (const shape of outlines?.features ?? []) {
    if (shape.properties.facilityId !== site.id) continue;
    for (const [lng, lat] of shape.geometry.coordinates[0]) bounds.extend([lng, lat]);
  }
  map.resize();
  const { clientWidth, clientHeight } = map.getContainer();
  const vertical = Math.min(clientHeight * 0.29, 85);
  const gutter = Math.min(clientWidth * 0.12, 95);
  map.fitBounds(bounds, {
    padding: { top: vertical, left: gutter, right: gutter, bottom: vertical },
    duration, maxZoom: outlines ? 16 : 14,
  });
}

function hits(map: maplibregl.Map, point: maplibregl.Point, margin = 0) {
  if (!map.getLayer("dots")) return [];
  const { x, y } = point;
  const features = map.queryRenderedFeatures(
    margin ? [[x - margin, y - margin], [x + margin, y + margin]] : point, { layers: ["dots", "lots"] },
  );
  // A traced parcel and its pin can both be under the pointer.
  return [...new Map(features.map(f => [f.properties.id ?? f.properties.facilityId ?? f.properties.cluster_id, f])).values()];
}

interface AppliedMapState {
  sites: ReturnType<typeof points>;
  isoRegions: FacilitiesIndexApiResponse["isoRegions"];
  filteredOutlines: Footprints;
  selectedId: string | null;
  detailZoom: number;
  lens: AnalyticalLens;
  theme: ResolvedTheme;
  basemap: BasemapMode;
  compact: boolean;
}

export function MapCanvas(props: MapProps) {
  const { facilities, filtered, selected, basemap, theme, lens, isoRegions } = props;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReady = useRef(false);
  const appliedRef = useRef<AppliedMapState | null>(null);
  const firstView = useRef(true);
  const previous = useRef<maplibregl.CameraOptions | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [mapNotice, setMapNotice] = useState("");
  const [outlines, setOutlines] = useState<Footprints>(EMPTY);
  const [compact, setCompact] = useState(() => window.innerWidth < 620);
  const [credits, setCredits] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [nearby, setNearby] = useState<FacilityIndexItem[]>([]);
  const sites = useMemo(() => points(facilities, lens), [facilities, lens]);
  const count = useMemo(() => sites.features.reduce((n, f) => n + Number(f.properties?.matches), 0), [sites]);
  const byId = useMemo(() => new Map(facilities.map(f => [f.id, f])), [facilities]);
  const filteredOutlines = useMemo(
    () => !filtered || outlines === EMPTY
      ? outlines
      : { ...outlines, features: outlines.features.filter(f => byId.has(f.properties.facilityId)) },
    [filtered, outlines, byId],
  );
  const selectedId = selected?.id ?? null;
  const detailZoom = selectedId ? 9 : PARCEL_ZOOM;

  const select = useEffectEvent((id: string) => props.onSelect(id));
  const moved = useEffectEvent((map: maplibregl.Map) => {
    const { lng, lat } = map.getCenter();
    const zoom = map.getZoom();
    props.onMove({ lng, lat, zoom, pitch: map.getPitch(), bearing: map.getBearing() });
    if (zoom >= PARCEL_ZOOM && outlines === EMPTY) {
      void fetchNationalFootprints().then(data => {
        if (data) setOutlines(data);
        else if (mapRef.current === map && map.getZoom() >= PARCEL_ZOOM) setMapNotice("Site outlines unavailable");
      });
    }
  });
  const siteFor = useEffectEvent((feature: maplibregl.MapGeoJSONFeature) =>
    byId.get(feature.properties.id ?? feature.properties.facilityId));
  const groupLabel = useEffectEvent((total: number, matches: number) =>
    total + " sites · " + matches + " " + keyFor[lens].count);

  const syncMapState = useEffectEvent((map: maplibregl.Map, forceFeatureState = false) => {
    const applied = appliedRef.current;
    if (!applied || !styleReady.current) return;

    if (applied.sites !== sites) {
      map.getSource<maplibregl.GeoJSONSource>("sites")?.setData(sites);
      applied.sites = sites;
    }

    if (applied.isoRegions !== isoRegions) {
      map.getSource<maplibregl.GeoJSONSource>("regions")?.setData(isoRegions);
      applied.isoRegions = isoRegions;
    }

    let footprintsUpdated = false;
    if (applied.filteredOutlines !== filteredOutlines) {
      map.getSource<maplibregl.GeoJSONSource>("footprints")?.setData(filteredOutlines);
      applied.filteredOutlines = filteredOutlines;
      footprintsUpdated = true;
    }

    if (applied.selectedId !== selectedId || forceFeatureState || footprintsUpdated) {
      if (applied.selectedId && applied.selectedId !== selectedId) {
        map.removeFeatureState({ source: "footprints", id: applied.selectedId }, "selected");
      }
      if (selectedId) {
        map.setFeatureState({ source: "footprints", id: selectedId }, { selected: true });
      }
      if (applied.selectedId !== selectedId) {
        map.setFilter("selected", ["==", ["get", "id"], selectedId ?? ""]);
        applied.selectedId = selectedId;
      }
    }

    if (applied.lens !== lens) {
      map.setLayoutProperty("grid-lines", "visibility", lens === "grid" ? "visible" : "none");
      applied.lens = lens;
    }

    if (applied.theme !== theme || applied.basemap !== basemap) {
      const { paper, ink, muted, accent, selection } = mapColors(map.getContainer(), theme);
      const streets = basemap === "vector";
      const darkTopo = streets && theme === "dark";
      const printOnly = streets ? STREET_ZOOM : 1;

      if (applied.theme !== theme) {
        map.setPaintProperty("paper", "fill-color", paper);
        map.setPaintProperty("borders", "line-color", ink);
        map.setPaintProperty("states", "text-color", ink);
        map.setPaintProperty("cities", "text-color", ink);
        map.setPaintProperty("cities", "text-halo-color", paper);
        map.setPaintProperty("grid-lines", "line-color", accent);
        map.setPaintProperty("lots", "fill-color", ["case", FOOTPRINT_ACTIVE, accent, ink]);
        map.setPaintProperty("lot-edge", "line-color", ["case", FOOTPRINT_ACTIVE, accent, ink]);
        map.setPaintProperty("highlight", "circle-color", accent);
        map.setPaintProperty("highlight", "circle-stroke-color", accent);
        map.setPaintProperty("dots", "circle-color", ["case", [">", ["get", "matches"], 0], accent, muted]);
        map.setPaintProperty("dots", "circle-stroke-color", paper);
        map.setPaintProperty("labels", "text-color", paper);
        map.setPaintProperty("selected", "circle-stroke-color", selection);
      }

      if (applied.basemap !== basemap) {
        setMapNotice("");
        map.setLayerZoomRange("paper", 0, printOnly);
        map.setLayerZoomRange("borders", 0, printOnly);
        map.setLayerZoomRange("states", 0, printOnly);
        map.setLayoutProperty("cities", "visibility", streets ? "visible" : "none");
        for (const [mode, layerId] of Object.entries(BASEMAP_LAYERS)) {
          map.setLayoutProperty(layerId, "visibility", mode === basemap ? "visible" : "none");
        }
      }

      map.setPaintProperty("tiles-vector", "raster-brightness-min", darkTopo ? 0.91 : 0);
      map.setPaintProperty("tiles-vector", "raster-brightness-max", darkTopo ? 0.07 : 1);
      applied.theme = theme;
      applied.basemap = basemap;
    }

    if (applied.detailZoom !== detailZoom || applied.compact !== compact) {
      if (applied.detailZoom !== detailZoom) {
        map.setLayerZoomRange("lots", detailZoom, 24);
        map.setLayerZoomRange("lot-edge", detailZoom, 24);
      }
      if (applied.compact !== compact) {
        map.setLayoutProperty("states", "text-size", compact ? 10 : 11);
        map.setLayoutProperty("labels", "text-size", labelSizeExpr(compact));
        map.setLayoutProperty("labels", "text-padding", compact ? 7 : 10);
      }
      map.setPaintProperty("highlight", "circle-radius", highlightRadiusExpr(compact, detailZoom));
      map.setPaintProperty("dots", "circle-radius", dotRadiusExpr(compact, detailZoom));
      map.getSource<maplibregl.GeoJSONSource>("sites")?.setClusterOptions({
        cluster: true,
        clusterRadius: compact ? 42 : 64,
        clusterMaxZoom: detailZoom - 1,
      });
      applied.detailZoom = detailZoom;
      applied.compact = compact;
    }
  });

  useEffect(() => {
    if (!nearby.length && !credits && !keyOpen) return;
    function dismiss(e: Event) {
      if (!(e.target instanceof Element && e.target.closest(".legend"))) setKeyOpen(false);
      if (!(e.target instanceof Element && e.target.closest(".atlas-nearby"))) setNearby([]);
      if (!(e.target instanceof Element && e.target.closest(".atlas-places, .atlas-info"))) setCredits(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setCredits(false);
        setKeyOpen(false);
        setNearby([]);
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [nearby, credits, keyOpen]);

  useEffect(() => {
    const el = container.current!;
    const initialStyle = createMapStyle(
      { basemap, theme, lens, isoRegions, selected },
      mapColors(el, theme),
      sites,
      filteredOutlines,
      compact,
    );
    appliedRef.current = {
      sites,
      isoRegions,
      filteredOutlines,
      selectedId,
      detailZoom,
      lens,
      theme,
      basemap,
      compact,
    };

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el, style: initialStyle, attributionControl: false, renderWorldCopies: false,
        minZoom: 1, maxZoom: 19, dragRotate: false, touchPitch: false, fadeDuration: 130,
      });
    } catch {
      setUnavailable(true);
      return;
    }
    mapRef.current = map;
    styleReady.current = false;
    map.touchZoomRotate.disableRotation();
    const hover = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 18, className: "site-tip" });
    function clear() {
      hover.remove();
      map.getCanvas().style.cursor = "";
      setNearby([]);
    }
    map.on("style.load", () => {
      styleReady.current = true;
      syncMapState(map, true);
    });
    map.on("error", e => {
      if ("sourceId" in e && typeof e.sourceId === "string" && e.sourceId.startsWith("detail-")) {
        setMapNotice("Some map tiles are unavailable");
      } else {
        console.error(e.error);
      }
    });
    map.on("movestart", () => {
      clear();
      setMapNotice("");
    });
    map.on("moveend", () => moved(map));
    map.on("mousemove", e => {
      if (map.isMoving()) return;
      const [hit] = hits(map, e.point);
      if (!hit) {
        hover.remove();
        map.getCanvas().style.cursor = "";
        return;
      }
      map.getCanvas().style.cursor = "pointer";
      const { point_count: count, matches } = hit.properties;
      const label = count ? groupLabel(count, matches) : siteFor(hit)?.name;
      if (label) {
        hover.setLngLat(e.lngLat).setText(label);
        if (!hover.isOpen()) hover.addTo(map);
      }
    });
    map.on("mouseout", () => hover.remove());
    map.on("click", async e => {
      clear();
      const found = hits(map, e.point, 5);
      const first = found[0];
      if (!first) return;
      if (first.properties.cluster && first.geometry.type === "Point") {
        const source = map.getSource<maplibregl.GeoJSONSource>("sites");
        const zoom = await source?.getClusterExpansionZoom(first.properties.cluster_id).catch(() => null);
        if (mapRef.current === map && zoom) {
          map.easeTo({ center: first.geometry.coordinates as [number, number], zoom, duration: 420 });
        }
        return;
      }
      const choices = found.map(siteFor).filter(f => f !== undefined);
      if (choices.length > 1) setNearby(choices);
      else if (choices[0]) select(choices[0].id);
    });
    const observer = new ResizeObserver(() => {
      map.resize();
      setCompact(map.getContainer().clientWidth < 800);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      styleReady.current = false;
      appliedRef.current = null;
      map.remove();
      mapRef.current = null;
      firstView.current = true;
      previous.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady.current) return;
    syncMapState(map);
  }, [sites, isoRegions, filteredOutlines, selectedId, detailZoom, lens, theme, basemap, compact]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const first = firstView.current;
    firstView.current = false;
    const view = first && props.initialView;
    // On phones the index has a taller map than a record. MapLibre captures
    // the pixel center at the start of a flight, before ResizeObserver runs.
    if (!first && !selected) map.resize();
    if (selected) {
      if (!first) previous.current ??= { center: map.getCenter(), zoom: map.getZoom() };
      if (selected.footprintCoverage === "verified_polygons") {
        let cancelled = false;
        if (view) map.jumpTo({ center: [view.lng, view.lat], zoom: view.zoom, pitch: view.pitch });
        void fetchNationalFootprints().then(data => {
          if (cancelled) return;
          if (data) setOutlines(data);
          if (!view) frameSite(map, selected, data, first ? 0 : 620);
          if (!data) setMapNotice("Site outlines unavailable");
        });
        return () => { cancelled = true; };
      }
      if (!view) frameSite(map, selected, null, first ? 0 : 620);
    } else if (!first && previous.current) {
      map.flyTo({ ...previous.current, duration: 480 });
      previous.current = null;
    } else if (!view) {
      overview(map, filtered ? facilities : undefined, first ? 0 : 360, props.area);
    }
    if (view) map.jumpTo({ center: [view.lng, view.lat], zoom: view.zoom, pitch: view.pitch });
  }, [facilities, selected, filtered, props.area]);

  function jumpToState(state: string) {
    setCredits(false);
    overview(mapRef.current!, facilities.filter(site => site.state === state));
  }

  if (unavailable) return <div className="atlas-map atlas-unavailable">Map unavailable. Browse sites in the index.</div>;
  return (
    <div className="atlas-map">
      <div className="atlas-surface" ref={container} />
      {mapNotice && <p className="atlas-notice" role="status">{mapNotice}</p>}
      {nearby.length > 0 && (
        <div className="atlas-nearby" aria-label="Sites here" role="group">
          {nearby.map(site => <button key={site.id} onClick={() => {
            setNearby([]);
            props.onSelect(site.id);
          }}>{site.name}</button>)}
          <button onClick={() => setNearby([])}>Cancel</button>
        </div>
      )}
      <div className="legend">
        <button aria-expanded={keyOpen} title="How to read the map" onClick={() => setKeyOpen(open => !open)}>
          <span className="legend-count">
            <span>{keyFor[lens].label}</span>
            <b>{count.toLocaleString("en-US")}<small> / {facilities.length.toLocaleString("en-US")}</small></b>
            <span>Other sites</span>
            <b>{(facilities.length - count).toLocaleString("en-US")}</b>
          </span>
          <ChevronUp size={15} aria-hidden/>
        </button>
        {keyOpen && <div className="legend-guide">
          <strong>{facilities.length.toLocaleString("en-US")} {facilities.length === 1 ? "site" : "sites"} in the results</strong>
          <p>Each number counts every site in a group. Blue rings mark at least one site {keyFor[lens].count}.</p>
          <p>{keyFor[lens].note}</p>
        </div>}
      </div>
      <div className="atlas-nav">
        <div className="atlas-places">
          <button title="Show Alaska" aria-label="Show Alaska" onClick={() => jumpToState("AK")}
            hidden={!facilities.some(s => s.state === "AK")}>AK</button>
          <button title="Show Hawaii" aria-label="Show Hawaii" onClick={() => jumpToState("HI")}
            hidden={!facilities.some(s => s.state === "HI")}>HI</button>
          {credits && <div className="atlas-credits">
            US Census Bureau · Natural Earth<br/>
            {basemap === "satellite"
              ? "Esri, Maxar, Earthstar Geographics"
              : <Credit name="USGS The National Map" url={basemap === "usgs"
                ? "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer"
                : "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer"}/>}
          </div>}
        </div>
        <button title="Reset map" aria-label="Reset map" onClick={() => overview(mapRef.current!, filtered ? facilities : undefined, 420, props.area)}><Maximize size={16} /></button>
        <button title="Zoom in" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus size={18} /></button>
        <button title="Zoom out" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus size={18} /></button>
        <button className="atlas-info" title="Map credits" aria-label="Map credits" aria-expanded={credits}
          onClick={() => setCredits(open => !open)}><Info size={17} /></button>
      </div>
    </div>
  );
}
