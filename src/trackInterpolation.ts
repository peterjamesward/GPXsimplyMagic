import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";

const cumulativeTrackDistances = (points: readonly TrackPoint[]): readonly number[] => {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    const horizontalDistance = getTrackSegmentDistanceMeters(previous, point);
    const elevationDistance = point.elevationMeters - previous.elevationMeters;
    distances.push(distances[index - 1] + Math.hypot(horizontalDistance, elevationDistance));
  }
  return distances;
};

const interpolatePoints = (start: TrackPoint, end: TrackPoint, ratio: number): TrackPoint => {
  if (
    start.latitude === end.latitude &&
    start.longitude === end.longitude &&
    start.elevationMeters === end.elevationMeters
  ) return start;
  const longitudeDelta = ((end.longitude - start.longitude + 540) % 360) - 180;
  const longitude = start.longitude + longitudeDelta * ratio;
  return Object.freeze({
    latitude: start.latitude + (end.latitude - start.latitude) * ratio,
    longitude: ((longitude + 540) % 360) - 180,
    elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * ratio,
  });
};

const getPointAtFraction = (points: readonly TrackPoint[], distances: readonly number[], fraction: number): TrackPoint => {
  const lastIndex = points.length - 1;
  if (fraction <= 0) return points[0];
  if (fraction >= 1) return points[lastIndex];

  const totalDistance = distances[lastIndex] ?? 0;
  if (totalDistance <= 0) {
    const targetIndex = fraction * lastIndex;
    const startIndex = Math.floor(targetIndex);
    return interpolatePoints(points[startIndex], points[Math.min(lastIndex, startIndex + 1)], targetIndex - startIndex);
  }

  const targetDistance = totalDistance * fraction;
  let endIndex = 1;
  while (endIndex < lastIndex && distances[endIndex] < targetDistance) endIndex += 1;
  const startDistance = distances[endIndex - 1];
  const segmentDistance = distances[endIndex] - startDistance;
  const ratio = segmentDistance <= 0 ? 1 : (targetDistance - startDistance) / segmentDistance;
  return interpolatePoints(points[endIndex - 1], points[endIndex], ratio);
};

export const interpolateTrackPoints = (
  baselinePoints: readonly TrackPoint[],
  proposedPoints: readonly TrackPoint[],
  strength: number,
): readonly TrackPoint[] => {
  const amount = Math.max(0, Math.min(1, strength));
  if (amount === 0 || proposedPoints.length === 0) return baselinePoints;
  if (amount === 1 || baselinePoints.length === 0) return proposedPoints;
  if (baselinePoints.length === 1 || proposedPoints.length === 1) return baselinePoints;

  const baselineDistances = cumulativeTrackDistances(baselinePoints);
  const proposedDistances = cumulativeTrackDistances(proposedPoints);
  const getStations = (distances: readonly number[], pointCount: number): readonly number[] => {
    const totalDistance = distances.at(-1) ?? 0;
    return totalDistance > 0
      ? distances.map((distance) => distance / totalDistance)
      : distances.map((_distance, index) => index / Math.max(1, pointCount - 1));
  };
  const fractions = [...getStations(baselineDistances, baselinePoints.length), ...getStations(proposedDistances, proposedPoints.length)]
    .sort((left, right) => left - right)
    .filter((fraction, index, sorted) => index === 0 || fraction - sorted[index - 1] > 1e-10);

  return Object.freeze(fractions.map((fraction) => {
    const baseline = getPointAtFraction(baselinePoints, baselineDistances, fraction);
    const proposed = getPointAtFraction(proposedPoints, proposedDistances, fraction);
    return interpolatePoints(baseline, proposed, amount);
  }));
};