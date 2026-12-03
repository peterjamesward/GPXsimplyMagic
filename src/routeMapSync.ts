import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import {
  getMapCameraView,
  getRouteCameraState,
  getWrappedAngleDifference,
} from "./mapCameraSync";
import type { RouteCamera } from "./cameraControls";
import type { TrackPoint } from "./gpx";
import type { TrackProjection } from "./trackGeometry";
import { findNearestScreenPointIndex } from "./trackPointFocus";
import { getShortestLongitudeDeltaDegrees } from "./geography";

type CameraViewport = Readonly<{ width: number; height: number }>;
type TerrainMap = Readonly<{ map: MapLibreMap }>;

export type RouteMapSyncOptions = Readonly<{
  map: TerrainMap | null;
  camera: RouteCamera;
  getTrackPoints: () => readonly TrackPoint[];
  getTrackLongitudes: () => readonly number[];
  getProjection: () => TrackProjection | null;
  getActiveView: () => "route" | "map" | "ride";
  getViewport: () => CameraViewport;
  onFocusTrackPoint: (index: number) => void;
  onMapMove: () => void;
}>;

export type RouteMapSyncController = Readonly<{
  syncMapCameraToRoute: () => void;
  syncRouteFromMap: () => void;
  dispose: () => void;
}>;

export const createRouteMapSync = (options: RouteMapSyncOptions): RouteMapSyncController => {
  const { map, camera } = options;
  let syncingMapFromRoute = false;

  const syncRouteFromMap = (): void => {
    const projection = options.getProjection();
    if (map === null || options.getActiveView() === "ride" || projection === null || syncingMapFromRoute) return;

    const viewport = options.getViewport();
    const center = map.map.getCenter();
    const routeCamera = getRouteCameraState(
      {
        center: [center.lng, center.lat],
        zoom: map.map.getZoom(),
        bearing: map.map.getBearing(),
        pitch: map.map.getPitch(),
      },
      viewport,
      projection,
      camera.fov,
      camera.target.y,
    );
    if (routeCamera === null) return;

    camera.target.x = routeCamera.target.x;
    camera.target.z = routeCamera.target.z;
    camera.alpha = routeCamera.alpha;
    camera.beta = routeCamera.beta;
    camera.radius = routeCamera.radius;
    camera.inertialAlphaOffset = 0;
    camera.inertialBetaOffset = 0;
    camera.inertialRadiusOffset = 0;
    camera.inertialPanningX = 0;
    camera.inertialPanningY = 0;
  };

  const syncMapCameraToRoute = (): void => {
    const projection = options.getProjection();
    if (map === null || options.getActiveView() === "ride" || projection === null || !map.map.isStyleLoaded()) return;

    const mapView = getMapCameraView(camera, options.getViewport(), projection);
    if (mapView === null) return;

    const center = map.map.getCenter();
    const longitudeDelta = getShortestLongitudeDeltaDegrees(mapView.center[0], center.lng);
    const cameraChanged =
      Math.abs(longitudeDelta) > 1e-8 ||
      Math.abs(center.lat - mapView.center[1]) > 1e-8 ||
      Math.abs(map.map.getZoom() - mapView.zoom) > 1e-6 ||
      Math.abs(getWrappedAngleDifference(map.map.getBearing(), mapView.bearing)) > 1e-4 ||
      Math.abs(map.map.getPitch() - mapView.pitch) > 1e-4;
    if (!cameraChanged) return;

    syncingMapFromRoute = true;
    try {
      map.map.jumpTo({ ...mapView, center: [mapView.center[0], mapView.center[1]] });
    } finally {
      syncingMapFromRoute = false;
    }
  };

  const onMapMove = (): void => {
    syncRouteFromMap();
    options.onMapMove();
  };
  const onMapLoad = (): void => syncMapCameraToRoute();
  const onMapDoubleClick = (event: MapMouseEvent): void => {
    if (map === null) return;
    const points = options.getTrackPoints();
    if (points.length === 0) return;

    const centerLongitude = map.map.getCenter().lng;
    const longitudes = options.getTrackLongitudes();
    const screenPoints = points.map((point, index) => {
      const continuousLongitude = longitudes[index];
      const longitude = centerLongitude + getShortestLongitudeDeltaDegrees(centerLongitude, continuousLongitude);
      const screenPoint = map.map.project([longitude, point.latitude]);
      return { x: screenPoint.x, y: screenPoint.y };
    });
    const pointIndex = findNearestScreenPointIndex(screenPoints, { x: event.point.x, y: event.point.y }, 18);
    if (pointIndex === null) return;

    event.preventDefault();
    syncRouteFromMap();
    options.onFocusTrackPoint(pointIndex);
  };

  map?.map.on("move", onMapMove);
  map?.map.on("dblclick", onMapDoubleClick);
  map?.map.on("load", onMapLoad);

  return Object.freeze({
    syncMapCameraToRoute,
    syncRouteFromMap,
    dispose: (): void => {
      map?.map.off("move", onMapMove);
      map?.map.off("dblclick", onMapDoubleClick);
      map?.map.off("load", onMapLoad);
    },
  });
};