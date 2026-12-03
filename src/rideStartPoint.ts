import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";
import { earthRadiusMeters, getShortestLongitudeDeltaDegrees } from "./geography";

export type RideStartLocation = Readonly<Pick<TrackPoint, "latitude" | "longitude">>;

const degreesToRadians = Math.PI / 180;

export const getTrackDistanceAtLocation = (
  points: readonly TrackPoint[],
  location: RideStartLocation,
  preferredDistanceMeters = 0,
): number => {
  if (points.length < 2) return 0;

  const longitudeScale = Math.cos(location.latitude * degreesToRadians);
  const project = (point: TrackPoint): Readonly<{ x: number; y: number }> => {
    const longitudeDelta = getShortestLongitudeDeltaDegrees(location.longitude, point.longitude);
    return {
      x: longitudeDelta * degreesToRadians * earthRadiusMeters * longitudeScale,
      y: (point.latitude - location.latitude) * degreesToRadians * earthRadiusMeters,
    };
  };

  let distanceAlongTrack = 0;
  let nearestDistanceSquared = Number.POSITIVE_INFINITY;
  let nearestTrackDistance = 0;
  let nearestPreferredDistanceDelta = Number.POSITIVE_INFINITY;

  for (let index = 1; index < points.length; index += 1) {
    const start = project(points[index - 1]);
    const end = project(points[index]);
    const segmentX = end.x - start.x;
    const segmentY = end.y - start.y;
    const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;
    const ratio = segmentLengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, -(start.x * segmentX + start.y * segmentY) / segmentLengthSquared));
    const nearestX = start.x + segmentX * ratio;
    const nearestY = start.y + segmentY * ratio;
    const distanceSquared = nearestX * nearestX + nearestY * nearestY;
    const segmentLength = getTrackSegmentDistanceMeters(points[index - 1], points[index]);
    const candidateTrackDistance = distanceAlongTrack + segmentLength * ratio;
    const preferredDistanceDelta = Math.abs(candidateTrackDistance - preferredDistanceMeters);

    if (
      distanceSquared < nearestDistanceSquared - 1e-8 ||
      (Math.abs(distanceSquared - nearestDistanceSquared) <= 1e-8 && preferredDistanceDelta < nearestPreferredDistanceDelta)
    ) {
      nearestDistanceSquared = distanceSquared;
      nearestTrackDistance = candidateTrackDistance;
      nearestPreferredDistanceDelta = preferredDistanceDelta;
    }
    distanceAlongTrack += segmentLength;
  }

  return nearestTrackDistance;
};