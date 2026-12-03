import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";
import { getShortestLongitudeDeltaDegrees, metersPerDegreeLatitude, normalizeLongitude } from "./geography";
import type { TrackProjection } from "./trackGeometry";

export type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;

export const toLocalPoint = (point: TrackPoint, projection: TrackProjection): LocalPoint => {
  const longitudeDelta = getShortestLongitudeDeltaDegrees(projection.centerLongitude, point.longitude);
  return Object.freeze({
    x: longitudeDelta * projection.longitudeScale * metersPerDegreeLatitude,
    z: (point.latitude - projection.centerLatitude) * metersPerDegreeLatitude,
    elevationMeters: point.elevationMeters ?? 0,
  });
};

export const fromLocalPoint = (point: LocalPoint, projection: TrackProjection): TrackPoint => Object.freeze({
  latitude: projection.centerLatitude + point.z / metersPerDegreeLatitude,
  longitude: normalizeLongitude(projection.centerLongitude + point.x / (projection.longitudeScale * metersPerDegreeLatitude)),
  elevationMeters: point.elevationMeters,
});

export const routeDistances = (points: readonly TrackPoint[]): readonly number[] => {
  const distances = new Array<number>(points.length).fill(0);
  for (let index = 1; index < points.length; index += 1) {
    distances[index] = distances[index - 1] + getTrackSegmentDistanceMeters(points[index - 1], points[index]);
  }
  return Object.freeze(distances);
};