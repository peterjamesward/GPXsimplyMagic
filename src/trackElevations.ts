import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";

export type ElevationSampler = (latitude: number, longitude: number) => number | null;

export const resolveMissingTrackElevations = (
  points: readonly TrackPoint[],
  elevationAt?: ElevationSampler,
): readonly TrackPoint[] => {
  if (points.every((point) => point.elevationMeters !== null)) return points;

  const elevations = points.map((point) => {
    if (point.elevationMeters !== null) return point.elevationMeters;
    const sample = elevationAt?.(point.latitude, point.longitude);
    return sample !== null && sample !== undefined && Number.isFinite(sample) ? sample : null;
  });
  const knownIndices = elevations.flatMap((elevation, index) => elevation === null ? [] : [index]);
  if (knownIndices.length === 0) return points;

  const previousKnown = new Array<number>(points.length).fill(-1);
  const nextKnown = new Array<number>(points.length).fill(-1);
  let lastKnown = -1;
  for (let index = 0; index < points.length; index += 1) {
    if (elevations[index] !== null) lastKnown = index;
    previousKnown[index] = lastKnown;
  }
  lastKnown = -1;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (elevations[index] !== null) lastKnown = index;
    nextKnown[index] = lastKnown;
  }

  const distances = new Array<number>(points.length).fill(0);
  for (let index = 1; index < points.length; index += 1) {
    distances[index] = distances[index - 1] + getTrackSegmentDistanceMeters(points[index - 1], points[index]);
  }
  const resolved = [...elevations];
  for (let index = 0; index < points.length; index += 1) {
    if (elevations[index] !== null) continue;
    const lower = previousKnown[index];
    const upper = nextKnown[index];
    if (lower === -1) {
      resolved[index] = elevations[upper];
    } else if (upper === -1) {
      resolved[index] = elevations[lower];
    } else {
      const span = distances[upper] - distances[lower];
      const progress = span === 0 ? (index - lower) / (upper - lower) : (distances[index] - distances[lower]) / span;
      resolved[index] = elevations[lower]! + (elevations[upper]! - elevations[lower]!) * progress;
    }
  }

  return Object.freeze(points.map((point, index) => Object.freeze({ ...point, elevationMeters: resolved[index] })));
};

export const getDisplayTrackElevations = (
  points: readonly TrackPoint[],
  elevationAt?: ElevationSampler,
): readonly number[] => {
  const resolved = resolveMissingTrackElevations(points, elevationAt);
  return Object.freeze(resolved.map((point) => point.elevationMeters ?? 0));
};