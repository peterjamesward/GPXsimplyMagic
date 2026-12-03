import "maplibre-gl/dist/maplibre-gl.css";
import { Map as MapLibreMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { TrackPoint } from "./gpx";
import { getContinuousLongitudes } from "./trackGeometry";
import { getMapErrorMessage } from "./mapErrorMessage";
import { terrainSourceOptions } from "./terrainSource";

const terrainSourceId = "route-terrain-dem";
const routeSourceId = "gpx-route";
const comparisonSourceId = "gpx-route-comparison";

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
  let pendingComparison: Readonly<{ points: readonly TrackPoint[]; color: string }> | null = null;

  const updateRoute = (points: readonly TrackPoint[]): void => {
    const source = map.getSource(routeSourceId) as GeoJSONSource | undefined;
    if (source !== undefined) {
      void source.setData(createRouteFeature(points));
    }
  };

  const updateRouteComparison = (comparison: typeof pendingComparison): void => {
    const source = map.getSource(comparisonSourceId) as GeoJSONSource | undefined;
    if (source !== undefined) {
      void source.setData(createRouteFeature(comparison?.points ?? []));
      map.setPaintProperty("gpx-route-comparison-line", "line-color", comparison?.color ?? "#ffd166");
    }
  };

  map.once("load", () => {
    map.addSource(terrainSourceId, { ...terrainSourceOptions, tiles: [...terrainSourceOptions.tiles] });
    map.setTerrain({ source: terrainSourceId, exaggeration: 1 });
    map.addSource(routeSourceId, { type: "geojson", data: createRouteFeature(pendingRoute) });
    map.addSource(comparisonSourceId, { type: "geojson", data: createRouteFeature(pendingComparison?.points ?? []) });
    map.addLayer({
      id: "gpx-route-line",
      type: "line",
      source: routeSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#e45c38", "line-width": 4, "line-opacity": 0.96 },
    });
    map.addLayer({
      id: "gpx-route-comparison-line",
      type: "line",
      source: comparisonSourceId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": pendingComparison?.color ?? "#ffd166", "line-width": 4, "line-opacity": 0.96 },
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
    setRouteComparison: (points: readonly TrackPoint[] | null, color = "#ffd166"): void => {
      pendingComparison = points === null ? null : Object.freeze({ points, color });
      if (styleLoaded) updateRouteComparison(pendingComparison);
    },
  });
};