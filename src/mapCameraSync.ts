import type { TrackProjection } from "./trackGeometry";
import {
  earthCircumferenceMeters,
  getGeographicOffsetMeters,
  getGeographicPointFromOffset,
  getShortestLongitudeDeltaDegrees,
} from "./geography";

type Point3 = Readonly<{ x: number; y: number; z: number }>;

export type RouteCameraState = Readonly<{
  target: Point3;
  alpha: number;
  beta: number;
  radius: number;
  fov: number;
}>;

export type MapCameraView = Readonly<{
  center: readonly [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
}>;

type ViewportSize = Readonly<{ width: number; height: number }>;

export const getCameraFitViewport = (
  activeView: "route" | "map" | "ride",
  routeViewport: ViewportSize,
  mapViewport: ViewportSize,
  rideViewport: ViewportSize,
): ViewportSize => activeView === "map" ? mapViewport : activeView === "ride" ? rideViewport : routeViewport;

export const getCameraSyncViewport = (
  activeView: "route" | "map" | "ride",
  routeViewport: ViewportSize,
  mapViewport: ViewportSize,
): ViewportSize => activeView === "map" ? mapViewport : routeViewport;

const mercatorTileSize = 512;
const maximumMercatorLatitude = 85.05112878;
const maximumMapZoom = 22;
const minimumMapZoom = -2;
const maximumMapPitch = 85;

const isValidProjection = (projection: TrackProjection): boolean =>
  Number.isFinite(projection.centerLatitude) &&
  Number.isFinite(projection.centerLongitude) &&
  Number.isFinite(projection.longitudeScale) &&
  projection.longitudeScale !== 0 &&
  Number.isFinite(projection.sceneUnitsPerMeter) &&
  projection.sceneUnitsPerMeter > 0;

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(maximum, value));

const normalizeBearing = (bearing: number): number => (bearing % 360 + 360) % 360;

export const getWrappedAngleDifference = (left: number, right: number): number =>
  ((left - right + 540) % 360) - 180;

const getMapLatitude = (latitude: number): number => clamp(latitude, -maximumMercatorLatitude, maximumMercatorLatitude);


export const getRouteCameraMetersPerPixel = (
  camera: RouteCameraState,
  viewport: ViewportSize,
  projection: TrackProjection,
): number | null => {
  if (
    !isValidProjection(projection) ||
    !Number.isFinite(camera.radius) ||
    camera.radius <= 0 ||
    !Number.isFinite(viewport.height) ||
    viewport.height <= 0 ||
    !Number.isFinite(camera.fov) ||
    camera.fov <= 0 ||
    camera.fov >= Math.PI
  ) {
    return null;
  }

  const metersPerPixel =
    (2 * camera.radius * Math.tan(camera.fov / 2)) / (viewport.height * projection.sceneUnitsPerMeter);
  return Number.isFinite(metersPerPixel) && metersPerPixel > 0 ? metersPerPixel : null;
};

export const getRouteCameraRadiusForMetersPerPixel = (
  metersPerPixel: number,
  latitude: number,
  viewport: ViewportSize,
  projection: TrackProjection,
  fov: number,
): number | null => {
  if (
    !isValidProjection(projection) ||
    !Number.isFinite(metersPerPixel) ||
    metersPerPixel <= 0 ||
    !Number.isFinite(latitude) ||
    viewport.height <= 0 ||
    fov <= 0 ||
    fov >= Math.PI
  ) {
    return null;
  }

  const latitudeScale = Math.cos((getMapLatitude(latitude) * Math.PI) / 180);
  const metersPerPixelAtMaximumZoom =
    (latitudeScale * earthCircumferenceMeters) / (mercatorTileSize * 2 ** maximumMapZoom);
  const metersPerPixelAtMinimumZoom =
    (latitudeScale * earthCircumferenceMeters) / (mercatorTileSize * 2 ** minimumMapZoom);
  const boundedMetersPerPixel = clamp(
    metersPerPixel,
    metersPerPixelAtMaximumZoom,
    metersPerPixelAtMinimumZoom,
  );
  const radius =
    (boundedMetersPerPixel * projection.sceneUnitsPerMeter * viewport.height) / (2 * Math.tan(fov / 2));
  return Number.isFinite(radius) && radius > 0 ? radius : null;
};

export const getMapCameraView = (
  camera: RouteCameraState,
  viewport: ViewportSize,
  projection: TrackProjection,
): MapCameraView | null => {
  if (
    !isValidProjection(projection) ||
    viewport.height <= 0 ||
    camera.radius <= 0 ||
    camera.fov <= 0 ||
    camera.fov >= Math.PI ||
    !Number.isFinite(camera.alpha) ||
    !Number.isFinite(camera.beta)
  ) {
    return null;
  }

  const center = getGeographicPointFromOffset(
    { latitude: projection.centerLatitude, longitude: projection.centerLongitude },
    {
      east: -camera.target.x / projection.sceneUnitsPerMeter,
      north: camera.target.z / projection.sceneUnitsPerMeter,
    },
  );
  const latitude = getMapLatitude(center.latitude);
  const longitude = center.longitude;
  const metersPerPixel =
    (2 * camera.radius * Math.tan(camera.fov / 2)) / (viewport.height * projection.sceneUnitsPerMeter);
  const zoom = Math.log2(
    (Math.cos((latitude * Math.PI) / 180) * earthCircumferenceMeters) /
      (mercatorTileSize * metersPerPixel),
  );

  if (!Number.isFinite(longitude) || !Number.isFinite(zoom)) {
    return null;
  }

  return Object.freeze({
    center: Object.freeze([longitude, latitude] as const),
    zoom: clamp(zoom, minimumMapZoom, maximumMapZoom),
    bearing: normalizeBearing((Math.atan2(-Math.cos(camera.alpha), -Math.sin(camera.alpha)) * 180) / Math.PI),
    pitch: clamp((camera.beta * 180) / Math.PI, 0, maximumMapPitch),
  });
};

export const getRouteCameraState = (
  mapView: MapCameraView,
  viewport: ViewportSize,
  projection: TrackProjection,
  fov: number,
  targetY: number,
): RouteCameraState | null => {
  if (
    !isValidProjection(projection) ||
    viewport.height <= 0 ||
    fov <= 0 ||
    fov >= Math.PI
  ) {
    return null;
  }

  const latitude = getMapLatitude(mapView.center[1]);
  const longitudeDelta = getShortestLongitudeDeltaDegrees(projection.centerLongitude, mapView.center[0]);
  const longitude = projection.centerLongitude + longitudeDelta;
  const metersPerPixel =
    (Math.cos((latitude * Math.PI) / 180) * earthCircumferenceMeters) /
    (mercatorTileSize * 2 ** clamp(mapView.zoom, minimumMapZoom, maximumMapZoom));
  const radius =
    (metersPerPixel * projection.sceneUnitsPerMeter * viewport.height) / (2 * Math.tan(fov / 2));
  const beta = (clamp(mapView.pitch, 0, maximumMapPitch) * Math.PI) / 180;

  if (!Number.isFinite(radius) || radius <= 0) {
    return null;
  }

  const centerOffset = getGeographicOffsetMeters(
    { latitude: projection.centerLatitude, longitude: projection.centerLongitude },
    { latitude, longitude },
  );
  return Object.freeze({
    target: Object.freeze({
      x: -centerOffset.east * projection.sceneUnitsPerMeter,
      y: targetY,
      z: centerOffset.north * projection.sceneUnitsPerMeter,
    }),
    alpha: (-mapView.bearing * Math.PI) / 180 - Math.PI / 2,
    beta,
    radius,
    fov,
  });
};