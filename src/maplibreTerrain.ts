import "maplibre-gl/dist/maplibre-gl.css";
import { Map as MapLibreMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { TrackPoint } from "./gpx";
import { analysisSelectionColor, type AnalysisRouteOverlay } from "./analysisOverlay";
import { getContinuousLongitudes } from "./trackGeometry";
import { getMapErrorMessage } from "./mapErrorMessage";
import { terrainSourceOptions } from "./terrainSource";

const terrainSourceId = "route-terrain-dem";
const routeSourceId = "gpx-route";
const analysisSourceId = "route-analysis-overlay";
const selectedSectionSourceId = "route-analysis-selection";

setWorkerUrl(maplibreWorkerUrl);

const createRouteFeature = (points: readonly TrackPoint[]) => {
  const longitudes = getContinuousLongitudes(points);
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "LineString" as const,
      coordinates: points.map((point, index) => [longitudes[index], point.latitude]),
    },
  };
};

const createAnalysisFeatures = (overlays: readonly AnalysisRouteOverlay[]) => ({
  type: "FeatureCollection" as const,
  features: overlays.filter(({ points }) => points.length >= 2).map(({ id, color, points }) => {
    const longitudes = getContinuousLongitudes(points);
    return {
      type: "Feature" as const,
      properties: { id, color },
      geometry: {
        type: "LineString" as const,
        coordinates: points.map((point, index) => [longitudes[index], point.latitude]),
      },
    };
  }),
});

const createSelectionFeatures = (points: readonly TrackPoint[]) => {
  if (points.length < 2) return { type: "FeatureCollection" as const, features: [] };
  const longitudes = getContinuousLongitudes(points);
  return {
    type: "FeatureCollection" as const,
    features: [{
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates: points.map((point, index) => [longitudes[index], point.latitude]),
      },
    }],
  };
};

export const createTerrainMap = (container: HTMLElement, errorMessage: HTMLElement) => {
  const map = new MapLibreMap({
    container,
    style: "https://tiles.openfreemap.org/styles/liberty",
    center: [0, 0],
    zoom: 2,
    pitch: 45,
    maxPitch: 85,
    minZoom: -2,
    maxZoom: 22,
  });
  map.addControl(new NavigationControl({ showCompass: true, showZoom: true, visualizePitch: true }));

  let styleLoaded = false;
  let pendingRoute: readonly TrackPoint[] = [];
  let pendingOverlays: readonly AnalysisRouteOverlay[] = [];
  let pendingSelection: readonly TrackPoint[] = [];

  const updateRoute = (points: readonly TrackPoint[]): void => {
    const source = map.getSource(routeSourceId) as GeoJSONSource | undefined;
    if (source !== undefined) {
      void source.setData(createRouteFeature(points));
    }
  };
  const updateAnalysis = (): void => {
    const overlaySource = map.getSource(analysisSourceId) as GeoJSONSource | undefined;
    const selectionSource = map.getSource(selectedSectionSourceId) as GeoJSONSource | undefined;
    if (overlaySource !== undefined) void overlaySource.setData(createAnalysisFeatures(pendingOverlays));
    if (selectionSource !== undefined) {
      void selectionSource.setData(createSelectionFeatures(pendingSelection));
    }
  };

  map.once("load", () => {
    map.addSource(terrainSourceId, { ...terrainSourceOptions, tiles: [...terrainSourceOptions.tiles] });
    map.setTerrain({ source: terrainSourceId, exaggeration: 1 });
    map.addSource(routeSourceId, { type: "geojson", data: createRouteFeature(pendingRoute) });
    map.addLayer({
      id: "gpx-route-line",
      type: "line",
      source: routeSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#e45c38", "line-width": 4, "line-opacity": 0.96 },
    });
    map.addSource(analysisSourceId, { type: "geojson", data: createAnalysisFeatures(pendingOverlays) });
    map.addLayer({
      id: "route-analysis-overlay-line",
      type: "line",
      source: analysisSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.95 },
    });
    map.addSource(selectedSectionSourceId, { type: "geojson", data: createSelectionFeatures(pendingSelection) });
    map.addLayer({
      id: "route-analysis-selection-casing",
      type: "line",
      source: selectedSectionSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#10231f", "line-width": 14, "line-opacity": 0.98 },
    });
    map.addLayer({
      id: "route-analysis-selection-line",
      type: "line",
      source: selectedSectionSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": analysisSelectionColor, "line-width": 8, "line-opacity": 1 },
    });
    styleLoaded = true;
  });
  map.on("error", (event) => {
    errorMessage.hidden = false;
    errorMessage.textContent = getMapErrorMessage(event.error.message);
  });
  map.on("load", () => {
    errorMessage.hidden = true;
  });

  return Object.freeze({
    map,
    setRoute: (points: readonly TrackPoint[]): void => {
      pendingRoute = points;
      if (styleLoaded) {
        updateRoute(points);
      }
    },
    setAnalysisOverlays: (overlays: readonly AnalysisRouteOverlay[], selectedSection: readonly TrackPoint[]): void => {
      pendingOverlays = overlays;
      pendingSelection = selectedSection;
      if (styleLoaded) updateAnalysis();
    },
  });
};