import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "./gpx";
import { getContinuousLongitudes } from "./trackGeometry";
import { normalizeLongitude } from "./geography";

type SampledTrack = Readonly<{
  points: readonly TrackPoint[];
  longitudes: readonly number[];
  stations: readonly number[];
}>;

const interpolateElevation = (start: number | null, end: number | null, progress: number): number | null => {
  if (start === null) return end;
  if (end === null) return start;
  return start + (end - start) * progress;
};

export type TrackBlendPlan = Readonly<{
  baseline: Track;
  optimized: Track;
  baselineSamples: SampledTrack;
  optimizedSamples: SampledTrack;
  stations: readonly number[];
  optimizedLongitudeOffset: number;
}>;

const createSampledTrack = (track: Track): SampledTrack => {
  if (track.points.length < 2) {
    throw new RangeError("Route blending requires at least two points in each track.");
  }

  const cumulativeDistances = new Array<number>(track.points.length).fill(0);
  for (let index = 1; index < track.points.length; index += 1) {
    cumulativeDistances[index] = cumulativeDistances[index - 1] +
      getTrackSegmentDistanceMeters(track.points[index - 1], track.points[index]);
  }
  const totalDistance = cumulativeDistances[cumulativeDistances.length - 1];
  const stations = totalDistance > 0
    ? cumulativeDistances.map((distance) => distance / totalDistance)
    : track.points.map((_point, index) => index / (track.points.length - 1));

  return Object.freeze({
    points: track.points,
    longitudes: getContinuousLongitudes(track.points),
    stations: Object.freeze(stations),
  });
};

const sampleAtStations = (
  track: SampledTrack,
  stations: readonly number[],
): readonly (TrackPoint & Readonly<{ unwrappedLongitude: number }>)[] => {
  let low = 0;
  const lastIndex = track.points.length - 1;
  return Object.freeze(stations.map((station) => {
    if (station <= 0 || lastIndex === 0) {
      return Object.freeze({ ...track.points[0], unwrappedLongitude: track.longitudes[0] });
    }
    if (station >= 1) {
      return Object.freeze({ ...track.points[lastIndex], unwrappedLongitude: track.longitudes[lastIndex] });
    }
    while (low + 1 < lastIndex && track.stations[low + 1] <= station) low += 1;

    const high = low + 1;
    const start = track.points[low];
    const end = track.points[high];
    const interval = track.stations[high] - track.stations[low];
    const progress = interval === 0 ? 0 : (station - track.stations[low]) / interval;
    const unwrappedLongitude = track.longitudes[low] +
      (track.longitudes[high] - track.longitudes[low]) * progress;

    return Object.freeze({
      latitude: start.latitude + (end.latitude - start.latitude) * progress,
      longitude: unwrappedLongitude,
      unwrappedLongitude,
      elevationMeters: interpolateElevation(start.elevationMeters, end.elevationMeters, progress),
    });
  }));
};


export const createTrackBlendPlan = (baseline: Track, optimized: Track): TrackBlendPlan => {
  const baselineSamples = createSampledTrack(baseline);
  const optimizedSamples = createSampledTrack(optimized);
  const optimizedLongitudeOffset = Math.round(
    (baselineSamples.longitudes[0] - optimizedSamples.longitudes[0]) / 360,
  ) * 360;
  const stations = [...baselineSamples.stations, ...optimizedSamples.stations]
    .sort((left, right) => left - right)
    .filter((station, index, values) => index === 0 || station !== values[index - 1]);

  return Object.freeze({
    baseline,
    optimized,
    baselineSamples,
    optimizedSamples,
    stations: Object.freeze(stations),
    optimizedLongitudeOffset,
  });
};

export const interpolateTrackPlan = (plan: TrackBlendPlan, strengthPercent: number): Track => {
  if (!Number.isFinite(strengthPercent) || strengthPercent < 0 || strengthPercent > 100) {
    throw new RangeError("Route correction strength must be between 0 and 100 percent.");
  }
  if (strengthPercent === 0) return plan.baseline;
  if (strengthPercent === 100) return plan.optimized;

  const strength = strengthPercent / 100;
  const baselinePoints = sampleAtStations(plan.baselineSamples, plan.stations);
  const optimizedPoints = sampleAtStations(plan.optimizedSamples, plan.stations);
  const points = plan.stations.map((_station, index): TrackPoint => {
    const source = baselinePoints[index];
    const target = optimizedPoints[index];
    const longitude = source.unwrappedLongitude +
      (target.unwrappedLongitude + plan.optimizedLongitudeOffset - source.unwrappedLongitude) * strength;
    return Object.freeze({
      latitude: source.latitude + (target.latitude - source.latitude) * strength,
      longitude: normalizeLongitude(longitude),
      elevationMeters: interpolateElevation(source.elevationMeters, target.elevationMeters, strength),
    });
  });

  return Object.freeze({ name: plan.baseline.name, points: Object.freeze(points) });
};

export const interpolateTracks = (baseline: Track, optimized: Track, strengthPercent: number): Track =>
  interpolateTrackPlan(createTrackBlendPlan(baseline, optimized), strengthPercent);