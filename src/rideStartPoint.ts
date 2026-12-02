import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";

export type RideStartLocation = Readonly<Pick<TrackPoint, "latitude" | "longitude">>;

const earthRadiusMeters = 6_371_000;
const degreesToRadians = Math.PI / 180;

export const getTrackLocationAtDistance = (
  points: readonly TrackPoint[],
  requestedDistanceMeters: number,
): RideStartLocation | null => {
  const firstPoint = points[0];
  if (firstPoint === undefined) return null;

  const targetDistanceMeters = Math.max(0, requestedDistanceMeters);
  let distanceAlongTrackMeters = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const segmentLengthMeters = getTrackSegmentDistanceMeters(start, end);
    if (targetDistanceMeters <= distanceAlongTrackMeters + segmentLengthMeters || index === points.length - 1) {
      const ratio = segmentLengthMeters === 0
        ? 0
        : Math.max(0, Math.min(1, (targetDistanceMeters - distanceAlongTrackMeters) / segmentLengthMeters));
      const longitudeDelta = ((end.longitude - start.longitude + 540) % 360) - 180;
      const longitude = start.longitude + longitudeDelta * ratio;
      return Object.freeze({
        latitude: start.latitude + (end.latitude - start.latitude) * ratio,
        longitude: ((longitude + 540) % 360) - 180,
      });
    }
    distanceAlongTrackMeters += segmentLengthMeters;
  }

  const lastPoint = points[points.length - 1] ?? firstPoint;
  return Object.freeze({ latitude: lastPoint.latitude, longitude: lastPoint.longitude });
};

export const getTrackDistanceAtLocation = (
  points: readonly TrackPoint[],
  location: RideStartLocation,
  preferredDistanceMeters = 0,
): number => {
  if (points.length < 2) return 0;

  const longitudeScale = Math.cos(location.latitude * degreesToRadians);
  const project = (point: TrackPoint): Readonly<{ x: number; y: number }> => {
    const longitudeDelta = ((point.longitude - location.longitude + 540) % 360) - 180;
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