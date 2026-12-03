import type { TrackPoint } from "./gpx";
import type { OpenStreetMapRoad } from "./openStreetMap";
import { createRouteConstraintIndex, type RouteConstraintIndex } from "./routeConstraints";
import { createTrackMeshData, getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import { measureRouteRoadCrossings } from "./routeRoadCrossings";
import { createRoadSpatialIndex } from "./trackSmoothing";

export type RouteFitDiagnosticsOptions = Readonly<{
  projection: TrackProjection;
  roads?: readonly OpenStreetMapRoad[];
  elevationAt?: (latitude: number, longitude: number) => number | null;
  roadHalfWidthMeters?: number;
  repeatedPassToleranceMeters?: number;
  repeatedPassMinimumSeparationMeters?: number;
  sampleSpacingMeters?: number;
}>;

export type RouteFitDiagnostics = Readonly<{
  pointCount: number;
  sourceDistanceMeters: number;
  candidateDistanceMeters: number;
  lengthChangePercent: number | null;
  sourceDeviationRmsMeters: number;
  sourceDeviationMaximumMeters: number;
  sourceElevationRmsDifferenceMeters: number;
  sourceElevationMaximumDifferenceMeters: number;
  meanPointSpacingMeters: number;
  maximumPointSpacingMeters: number;
  minimumTurnRadiusMeters: number | null;
  curvatureVariationPerKm: number | null;
  meanAbsoluteGradeChangePercent: number | null;
  maximumGradeChangePercent: number | null;
  roadCorridorCoveragePercent: number | null;
  meanRoadCenterlineOffsetMeters: number | null;
  maximumRoadCenterlineOffsetMeters: number | null;
  atGradeRoadCrossingCount: number | null;
  gradeSeparatedRoadCrossingCount: number | null;
  maximumRepeatedPassElevationDifferenceMeters: number | null;
  demSampleCoveragePercent: number | null;
  medianCandidateDemElevationDifferenceMeters: number | null;
  demResidualRmsAfterMedianMeters: number | null;
}>;

type MetricPoint = Readonly<{
  x: number;
  z: number;
  distanceMeters: number;
  elevationMeters: number;
  latitude: number;
  longitude: number;
}>;
type MetricRoute = Readonly<{ points: readonly MetricPoint[]; index: RouteConstraintIndex }>;
type Deviation = Readonly<{ rmsMeters: number; maximumMeters: number }>;
type ElevationDeviation = Readonly<{ rmsMeters: number; maximumMeters: number }>;
type RoadMetrics = Readonly<{
  coveragePercent: number;
  meanOffsetMeters: number;
  maximumOffsetMeters: number;
}>;
type DemMetrics = Readonly<{
  coveragePercent: number;
  medianDifferenceMeters: number;
  residualRmsAfterMedianMeters: number;
}>;

const defaultSampleSpacingMeters = 5;
const defaultRoadHalfWidthMeters = 3;
const defaultRepeatedPassToleranceMeters = 1;
const defaultRepeatedPassMinimumSeparationMeters = 20;

const toMetricRoute = (points: readonly TrackPoint[], projection: TrackProjection): MetricRoute => {
  const geometry = createTrackMeshData(points, projection);
  const continuousLongitudes = getContinuousLongitudes(points);
  const scale = projection.sceneUnitsPerMeter;
  return Object.freeze({
    points: Object.freeze(geometry.routePoints.map((point, index) => Object.freeze({
      x: point.x / scale,
      z: point.z / scale,
      distanceMeters: point.distanceMeters,
      elevationMeters: point.altitudeMeters,
      latitude: points[index].latitude,
      longitude: continuousLongitudes[index],
    }))),
    index: createRouteConstraintIndex(geometry.routePoints),
  });
};

const stationsAlong = (
  points: readonly MetricPoint[],
  spacingMeters: number,
  includeVertices: boolean,
): readonly number[] => {
  const totalDistance = points.at(-1)!.distanceMeters;
  const stations = new Set<number>([0, totalDistance]);
  if (includeVertices) points.forEach(({ distanceMeters }) => stations.add(distanceMeters));
  for (let distance = spacingMeters; distance < totalDistance; distance += spacingMeters) {
    stations.add(distance);
  }
  return Object.freeze(Array.from(stations).sort((left, right) => left - right));
};

const pointAtDistance = (points: readonly MetricPoint[], distanceMeters: number): MetricPoint => {
  if (distanceMeters <= points[0].distanceMeters) return points[0];
  if (distanceMeters >= points.at(-1)!.distanceMeters) return points.at(-1)!;
  let low = 1;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].distanceMeters < distanceMeters) low = middle + 1;
    else high = middle;
  }
  const start = points[low - 1];
  const end = points[low];
  const segmentDistance = end.distanceMeters - start.distanceMeters;
  const ratio = segmentDistance === 0 ? 0 : (distanceMeters - start.distanceMeters) / segmentDistance;
  return Object.freeze({
    x: start.x + (end.x - start.x) * ratio,
    z: start.z + (end.z - start.z) * ratio,
    distanceMeters,
    elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * ratio,
    latitude: start.latitude + (end.latitude - start.latitude) * ratio,
    longitude: start.longitude + (end.longitude - start.longitude) * ratio,
  });
};

const measureDeviation = (
  points: readonly MetricPoint[],
  index: RouteConstraintIndex,
  projection: TrackProjection,
  spacingMeters: number,
): Deviation => {
  const stations = stationsAlong(points, spacingMeters, true);
  const errors = stations.map((station) => {
    const point = pointAtDistance(points, station);
    return index(point.x * projection.sceneUnitsPerMeter, point.z * projection.sceneUnitsPerMeter, Number.POSITIVE_INFINITY)
      .nearest.distance / projection.sceneUnitsPerMeter;
  });
  const maximumMeters = errors.reduce((maximum, error) => Math.max(maximum, error), 0);
  const totalDistance = points.at(-1)!.distanceMeters;
  if (totalDistance === 0) return Object.freeze({ rmsMeters: errors[0], maximumMeters });
  let squaredErrorIntegral = 0;
  for (let index = 1; index < stations.length; index += 1) {
    const interval = stations[index] - stations[index - 1];
    squaredErrorIntegral += ((errors[index - 1] ** 2 + errors[index] ** 2) / 2) * interval;
  }
  return Object.freeze({ rmsMeters: Math.sqrt(squaredErrorIntegral / totalDistance), maximumMeters });
};

const measureSourceDeviation = (
  source: MetricRoute,
  candidate: MetricRoute,
  projection: TrackProjection,
  spacingMeters: number,
): Deviation => {
  const sourceToCandidate = measureDeviation(source.points, candidate.index, projection, spacingMeters);
  const candidateToSource = measureDeviation(candidate.points, source.index, projection, spacingMeters);
  const sourceLength = source.points.at(-1)!.distanceMeters;
  const candidateLength = candidate.points.at(-1)!.distanceMeters;
  const combinedLength = sourceLength + candidateLength;
  const rmsMeters = combinedLength === 0
    ? Math.max(sourceToCandidate.rmsMeters, candidateToSource.rmsMeters)
    : Math.sqrt(
      (sourceToCandidate.rmsMeters ** 2 * sourceLength + candidateToSource.rmsMeters ** 2 * candidateLength) /
      combinedLength,
    );
  return Object.freeze({
    rmsMeters,
    maximumMeters: Math.max(sourceToCandidate.maximumMeters, candidateToSource.maximumMeters),
  });
};

const measureSourceElevationDeviation = (
  source: readonly MetricPoint[],
  candidate: readonly MetricPoint[],
  spacingMeters: number,
): ElevationDeviation => {
  const sourceLength = source.at(-1)!.distanceMeters;
  const candidateLength = candidate.at(-1)!.distanceMeters;
  const stations = stationsAlong(candidate, spacingMeters, true);
  const differences = stations.map((station) => {
    const candidatePoint = pointAtDistance(candidate, station);
    const progress = candidateLength === 0 ? 0 : station / candidateLength;
    const sourcePoint = pointAtDistance(source, progress * sourceLength);
    return Math.abs(candidatePoint.elevationMeters - sourcePoint.elevationMeters);
  });
  const maximumMeters = differences.reduce((maximum, difference) => Math.max(maximum, difference), 0);
  if (candidateLength === 0) return Object.freeze({ rmsMeters: differences[0], maximumMeters });
  let squaredDifferenceIntegral = 0;
  for (let index = 1; index < stations.length; index += 1) {
    const interval = stations[index] - stations[index - 1];
    squaredDifferenceIntegral += ((differences[index - 1] ** 2 + differences[index] ** 2) / 2) * interval;
  }
  return Object.freeze({ rmsMeters: Math.sqrt(squaredDifferenceIntegral / candidateLength), maximumMeters });
};

const normalizeLongitude = (longitude: number): number => ((longitude + 180) % 360 + 360) % 360 - 180;

const measureDemMetrics = (
  points: readonly MetricPoint[],
  elevationAt: (latitude: number, longitude: number) => number | null,
  spacingMeters: number,
): DemMetrics | null => {
  const stations = stationsAlong(points, spacingMeters, false);
  const differences = stations.flatMap((station) => {
    const point = pointAtDistance(points, station);
    const demElevation = elevationAt(point.latitude, normalizeLongitude(point.longitude));
    return demElevation === null || !Number.isFinite(demElevation)
      ? []
      : [point.elevationMeters - demElevation];
  });
  if (differences.length === 0) return null;
  const orderedDifferences = [...differences].sort((left, right) => left - right);
  const middle = Math.floor(orderedDifferences.length / 2);
  const medianDifferenceMeters = orderedDifferences.length % 2 === 0
    ? (orderedDifferences[middle - 1] + orderedDifferences[middle]) / 2
    : orderedDifferences[middle];
  const residuals = differences.map((difference) => difference - medianDifferenceMeters);
  return Object.freeze({
    coveragePercent: (differences.length / stations.length) * 100,
    medianDifferenceMeters,
    residualRmsAfterMedianMeters: Math.sqrt(residuals.reduce((sum, residual) => sum + residual ** 2, 0) / residuals.length),
  });
};

const measureRoadMetrics = (
  points: readonly MetricPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
  halfWidthMeters: number,
  sampleSpacingMeters: number,
): RoadMetrics | null => {
  const findRoad = createRoadSpatialIndex(roads, projection);
  const totalDistance = points.at(-1)!.distanceMeters;
  const sampleCount = Math.max(1, Math.ceil(totalDistance / sampleSpacingMeters));
  const offsets = Array.from({ length: sampleCount + 1 }, (_unused, index) => {
    const station = sampleCount === 1 ? totalDistance * index : totalDistance * index / sampleCount;
    const point = pointAtDistance(points, station);
    return findRoad(point, Number.POSITIVE_INFINITY)?.distanceMeters ?? null;
  });
  const validOffsets = offsets.filter((offset): offset is number => offset !== null);
  if (validOffsets.length === 0) return null;
  return Object.freeze({
    coveragePercent: (validOffsets.filter((offset) => offset <= halfWidthMeters).length / offsets.length) * 100,
    meanOffsetMeters: validOffsets.reduce((total, offset) => total + offset, 0) / validOffsets.length,
    maximumOffsetMeters: validOffsets.reduce((maximum, offset) => Math.max(maximum, offset), 0),
  });
};

const minimumTurnRadius = (points: readonly MetricPoint[]): number | null => {
  let minimum = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const next = points[index + 1];
    const firstLength = Math.hypot(current.x - previous.x, current.z - previous.z);
    const secondLength = Math.hypot(next.x - current.x, next.z - current.z);
    const chordLength = Math.hypot(next.x - previous.x, next.z - previous.z);
    const twiceArea = Math.abs(
      (current.x - previous.x) * (next.z - previous.z) - (current.z - previous.z) * (next.x - previous.x),
    );
    if (firstLength === 0 || secondLength === 0 || twiceArea <= 1e-9) continue;
    minimum = Math.min(minimum, (firstLength * secondLength * chordLength) / (2 * twiceArea));
  }
  return Number.isFinite(minimum) ? minimum : null;
};

const measureCurvatureVariation = (points: readonly MetricPoint[]): number | null => {
  if (points.length < 4) return null;
  const curvatures = points.slice(1, -1).map((current, index) => {
    const previous = points[index];
    const next = points[index + 2];
    const firstX = current.x - previous.x;
    const firstZ = current.z - previous.z;
    const secondX = next.x - current.x;
    const secondZ = next.z - current.z;
    const firstLength = Math.hypot(firstX, firstZ);
    const secondLength = Math.hypot(secondX, secondZ);
    const chordLength = Math.hypot(next.x - previous.x, next.z - previous.z);
    const twiceArea = firstX * secondZ - firstZ * secondX;
    return firstLength === 0 || secondLength === 0 || chordLength === 0
      ? null
      : (2 * twiceArea) / (firstLength * secondLength * chordLength);
  }).filter((curvature): curvature is number => curvature !== null);
  if (curvatures.length < 2) return null;
  const totalVariation = curvatures.slice(1).reduce((total, curvature, index) => total + Math.abs(curvature - curvatures[index]), 0);
  const routeLength = points.at(-1)!.distanceMeters;
  return routeLength === 0 ? null : totalVariation * 1000 / routeLength;
};

const measureGradeChanges = (points: readonly MetricPoint[]): Readonly<{
  mean: number | null;
  maximum: number | null;
}> => {
  const grades = points.slice(1).flatMap((point, index) => {
    const length = point.distanceMeters - points[index].distanceMeters;
    return length === 0 ? [] : [((point.elevationMeters - points[index].elevationMeters) / length) * 100];
  });
  const changes = grades.slice(1).map((grade, index) => Math.abs(grade - grades[index]));
  return changes.length === 0
    ? Object.freeze({ mean: null, maximum: null })
    : Object.freeze({
      mean: changes.reduce((total, change) => total + change, 0) / changes.length,
      maximum: Math.max(...changes),
    });
};

const measureRepeatedPassElevationDifference = (
  points: readonly MetricPoint[],
  toleranceMeters: number,
  minimumSeparationMeters: number,
): number | null => {
  if (toleranceMeters <= 0) return null;
  const buckets = new Map<string, MetricPoint[]>();
  let maximumDifference = 0;
  let hasRepeatedPass = false;
  points.forEach((point) => {
    const bucketX = Math.floor(point.x / toleranceMeters);
    const bucketZ = Math.floor(point.z / toleranceMeters);
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
        const nearby = buckets.get(`${bucketX + offsetX}:${bucketZ + offsetZ}`) ?? [];
        nearby.forEach((previous) => {
          if (point.distanceMeters - previous.distanceMeters < minimumSeparationMeters) return;
          if (Math.hypot(point.x - previous.x, point.z - previous.z) > toleranceMeters) return;
          hasRepeatedPass = true;
          maximumDifference = Math.max(maximumDifference, Math.abs(point.elevationMeters - previous.elevationMeters));
        });
      }
    }
    const key = `${bucketX}:${bucketZ}`;
    const current = buckets.get(key) ?? [];
    current.push(point);
    buckets.set(key, current);
  });
  return hasRepeatedPass ? maximumDifference : null;
};

const validatePoints = (points: readonly TrackPoint[], name: string): void => {
  if (points.length < 2) throw new RangeError(`${name} route needs at least two points.`);
  if (points.some(({ latitude, longitude, elevationMeters }) =>
    !Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
    !Number.isFinite(elevationMeters))) {
    throw new RangeError(`${name} route contains a non-finite coordinate or elevation.`);
  }
};

export const analyzeRouteFit = (
  sourcePoints: readonly TrackPoint[],
  candidatePoints: readonly TrackPoint[],
  options: RouteFitDiagnosticsOptions,
): RouteFitDiagnostics => {
  validatePoints(sourcePoints, "Source");
  validatePoints(candidatePoints, "Candidate");
  const sampleSpacingMeters = options.sampleSpacingMeters ?? defaultSampleSpacingMeters;
  const roadHalfWidthMeters = options.roadHalfWidthMeters ?? defaultRoadHalfWidthMeters;
  const repeatedPassToleranceMeters = options.repeatedPassToleranceMeters ?? defaultRepeatedPassToleranceMeters;
  const repeatedPassMinimumSeparationMeters =
    options.repeatedPassMinimumSeparationMeters ?? defaultRepeatedPassMinimumSeparationMeters;
  if (!Number.isFinite(sampleSpacingMeters) || sampleSpacingMeters <= 0) {
    throw new RangeError("Diagnostic sample spacing must be a positive finite distance.");
  }
  if (!Number.isFinite(roadHalfWidthMeters) || roadHalfWidthMeters < 0) {
    throw new RangeError("Road half-width must be a non-negative finite distance.");
  }
  if (!Number.isFinite(repeatedPassToleranceMeters) || repeatedPassToleranceMeters < 0 ||
    !Number.isFinite(repeatedPassMinimumSeparationMeters) || repeatedPassMinimumSeparationMeters < 0) {
    throw new RangeError("Repeated-pass distances must be non-negative finite values.");
  }
  const { centerLatitude, centerLongitude, longitudeScale, sceneUnitsPerMeter } = options.projection;
  if (!Number.isFinite(centerLatitude) || !Number.isFinite(centerLongitude) || !Number.isFinite(longitudeScale) ||
    longitudeScale === 0 || !Number.isFinite(sceneUnitsPerMeter) || sceneUnitsPerMeter <= 0) {
    throw new RangeError("A finite, non-zero route projection is required.");
  }

  const source = toMetricRoute(sourcePoints, options.projection);
  const candidate = toMetricRoute(candidatePoints, options.projection);
  const sourceDistanceMeters = source.points.at(-1)!.distanceMeters;
  const candidateDistanceMeters = candidate.points.at(-1)!.distanceMeters;
  const candidatePointsInMeters = candidate.points;
  const segmentLengths = candidatePointsInMeters.slice(1).map((point, index) =>
    point.distanceMeters - candidatePointsInMeters[index].distanceMeters,
  );
  const gradeChanges = measureGradeChanges(candidatePointsInMeters);
  const sourceElevationDeviation = measureSourceElevationDeviation(source.points, candidatePointsInMeters, sampleSpacingMeters);
  const roadMetrics = options.roads === undefined
    ? null
    : measureRoadMetrics(candidatePointsInMeters, options.roads, options.projection, roadHalfWidthMeters, sampleSpacingMeters);
  const roadCrossings = options.roads === undefined
    ? null
    : measureRouteRoadCrossings(candidatePointsInMeters, options.roads, options.projection);
  const demMetrics = options.elevationAt === undefined
    ? null
    : measureDemMetrics(candidatePointsInMeters, options.elevationAt, sampleSpacingMeters);
  const deviation = measureSourceDeviation(source, candidate, options.projection, sampleSpacingMeters);

  return Object.freeze({
    pointCount: candidatePoints.length,
    sourceDistanceMeters,
    candidateDistanceMeters,
    lengthChangePercent: sourceDistanceMeters === 0
      ? null
      : ((candidateDistanceMeters - sourceDistanceMeters) / sourceDistanceMeters) * 100,
    sourceDeviationRmsMeters: deviation.rmsMeters,
    sourceDeviationMaximumMeters: deviation.maximumMeters,
    sourceElevationRmsDifferenceMeters: sourceElevationDeviation.rmsMeters,
    sourceElevationMaximumDifferenceMeters: sourceElevationDeviation.maximumMeters,
    meanPointSpacingMeters: candidateDistanceMeters / segmentLengths.length,
    maximumPointSpacingMeters: segmentLengths.reduce((maximum, length) => Math.max(maximum, length), 0),
    minimumTurnRadiusMeters: minimumTurnRadius(candidatePointsInMeters),
    curvatureVariationPerKm: measureCurvatureVariation(candidatePointsInMeters),
    meanAbsoluteGradeChangePercent: gradeChanges.mean,
    maximumGradeChangePercent: gradeChanges.maximum,
    roadCorridorCoveragePercent: roadMetrics?.coveragePercent ?? null,
    meanRoadCenterlineOffsetMeters: roadMetrics?.meanOffsetMeters ?? null,
    maximumRoadCenterlineOffsetMeters: roadMetrics?.maximumOffsetMeters ?? null,
    atGradeRoadCrossingCount: roadCrossings?.atGrade ?? null,
    gradeSeparatedRoadCrossingCount: roadCrossings?.gradeSeparated ?? null,
    maximumRepeatedPassElevationDifferenceMeters: measureRepeatedPassElevationDifference(
      candidatePointsInMeters,
      repeatedPassToleranceMeters,
      repeatedPassMinimumSeparationMeters,
    ),
    demSampleCoveragePercent: demMetrics?.coveragePercent ?? null,
    medianCandidateDemElevationDifferenceMeters: demMetrics?.medianDifferenceMeters ?? null,
    demResidualRmsAfterMedianMeters: demMetrics?.residualRmsAfterMedianMeters ?? null,
  });
};