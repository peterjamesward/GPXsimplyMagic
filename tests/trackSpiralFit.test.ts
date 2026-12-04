// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type TrackPoint } from "../src/gpx";
import { createTrackMeshData, getContinuousLongitudes } from "../src/trackGeometry";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import {
  createRoadSpatialIndex,
  removeSmallestAreaPoints,
} from "../src/trackSmoothing";
import {
  fitTrackWithStraightsAndSpirals,
  getCurveApproximationSampleSpacingMeters,
  getMaximumCurveApproximationErrorBoundMeters,
  maximumCurvatureSmoothingDistanceMeters,
  maximumCurveApproximationErrorMeters,
  type TrackSpiralFitResult,
  fitTrackWithStraightsAndSpiralsWithCorrespondence,
} from "../src/trackSpiralFit";
import hillingdonFixture from "../rides/Hillingdon clockwise.gpx?raw";
import yorkFixture from "../rides/6-york-tri-bend-loop.gpx?raw";
import roundAndRoundFixture from "../rides/round and round.gpx?raw";

const metersPerDegree = 111_320;

const makePoints = (coordinates: readonly (readonly [number, number])[]): readonly TrackPoint[] =>
  Object.freeze(coordinates.map(([east, north], index) => Object.freeze({
    latitude: north / metersPerDegree,
    longitude: east / metersPerDegree,
    elevationMeters: index,
  })));

const makeRoadFromTrack = (
  points: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
): OpenStreetMapRoad => {
  const longitudes = getContinuousLongitudes(points);
  const roadPoints = Object.freeze(points.map((point, index) => Object.freeze({
    x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree * projection.sceneUnitsPerMeter,
    z: (point.latitude - projection.centerLatitude) * metersPerDegree * projection.sceneUnitsPerMeter,
  })));
  return Object.freeze({
    points: roadPoints,
    highway: "residential",
    surface: "asphalt",
    bounds: Object.freeze({
      minX: Math.min(...roadPoints.map(({ x }) => x)),
      maxX: Math.max(...roadPoints.map(({ x }) => x)),
      minZ: Math.min(...roadPoints.map(({ z }) => z)),
      maxZ: Math.max(...roadPoints.map(({ z }) => z)),
    }),
  });
};

const getAverageTravelLeftOffset = (
  points: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  findRoad: ReturnType<typeof createRoadSpatialIndex>,
): number => {
  const longitudes = getContinuousLongitudes(points);
  const local = points.map((point, index) => ({
    x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
    z: (point.latitude - projection.centerLatitude) * metersPerDegree,
  }));
  const offsets = local.slice(2, -2).flatMap((point, index) => {
    const pointIndex = index + 2;
    const before = local[pointIndex - 1];
    const after = local[pointIndex + 1];
    const length = Math.hypot(after.x - before.x, after.z - before.z);
    if (length <= 1e-6) return [];
    const direction = { x: (after.x - before.x) / length, z: (after.z - before.z) / length };
    const road = findRoad(point, 5, direction);
    if (road === null) return [];
    return (point.x - road.x) * direction.z - (point.z - road.z) * direction.x;
  });
  return offsets.reduce((total, offset) => total + offset, 0) / offsets.length;
};

const getAverageFitLaneSeparation = (
  source: readonly TrackPoint[],
  leftFit: TrackSpiralFitResult,
  rightFit: TrackSpiralFitResult,
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  startDistance: number,
  endDistance: number,
): number => {
  const sourceLongitudes = getContinuousLongitudes(source);
  const sourceDistances = getRouteDistances(source, projection);
  const sourceLength = sourceDistances.at(-1)!;
  const pointAt = (distance: number): TrackPoint => {
    let endIndex = sourceDistances.findIndex((sourceDistance) => sourceDistance >= distance);
    if (endIndex <= 0) endIndex = 1;
    const startIndex = endIndex - 1;
    const segmentLength = sourceDistances[endIndex] - sourceDistances[startIndex];
    const progress = segmentLength <= 1e-9 ? 0 : (distance - sourceDistances[startIndex]) / segmentLength;
    const longitude = sourceLongitudes[startIndex] + (sourceLongitudes[endIndex] - sourceLongitudes[startIndex]) * progress;
    return Object.freeze({
      latitude: source[startIndex].latitude + (source[endIndex].latitude - source[startIndex].latitude) * progress,
      longitude: ((longitude + 180) % 360 + 360) % 360 - 180,
      elevationMeters: source[startIndex].elevationMeters! +
        (source[endIndex].elevationMeters! - source[startIndex].elevationMeters!) * progress,
    });
  };
  const sampleDistances = endDistance - startDistance <= 2
    ? [(startDistance + endDistance) / 2]
    : Array.from({ length: Math.floor((endDistance - startDistance - 2) / 2) + 1 },
      (_value, index) => startDistance + 1 + index * 2);
  const leftLongitudes = getContinuousLongitudes(leftFit.points);
  const rightLongitudes = getContinuousLongitudes(rightFit.points);
  const offsets = sampleDistances.map((distance) => {
    const before = pointAt(Math.max(0, distance - 1));
    const after = pointAt(Math.min(sourceLength, distance + 1));
    const longitudeDifference = ((after.longitude - before.longitude + 540) % 360) - 180;
    const directionX = longitudeDifference * projection.longitudeScale * metersPerDegree;
    const directionZ = (after.latitude - before.latitude) * metersPerDegree;
    const directionLength = Math.hypot(directionX, directionZ);
    if (directionLength <= 1e-6) return 0;
    const getFitPoint = (
      fit: TrackSpiralFitResult,
      longitudes: readonly number[],
    ): Readonly<{ x: number; z: number }> => {
      let endIndex = fit.sourceDistancesMeters.findIndex((sourceDistance) => sourceDistance >= distance);
      if (endIndex <= 0) endIndex = 1;
      const startIndex = endIndex - 1;
      const segmentLength = fit.sourceDistancesMeters[endIndex] - fit.sourceDistancesMeters[startIndex];
      const progress = segmentLength <= 1e-9
        ? 0
        : (distance - fit.sourceDistancesMeters[startIndex]) / segmentLength;
      const longitude = longitudes[startIndex] + (longitudes[endIndex] - longitudes[startIndex]) * progress;
      const latitude = fit.points[startIndex].latitude +
        (fit.points[endIndex].latitude - fit.points[startIndex].latitude) * progress;
      return {
        x: (longitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
        z: (latitude - projection.centerLatitude) * metersPerDegree,
      };
    };
    const leftPoint = getFitPoint(leftFit, leftLongitudes);
    const rightPoint = getFitPoint(rightFit, rightLongitudes);
    const leftX = leftPoint.x;
    const rightX = rightPoint.x;
    const leftZ = leftPoint.z;
    const rightZ = rightPoint.z;
    return ((leftX - rightX) * directionZ - (leftZ - rightZ) * directionX) / directionLength;
  });
  return offsets.reduce((total, offset) => total + offset, 0) / offsets.length;
};

const getFittedElevationAtSourceDistance = (fit: TrackSpiralFitResult, distance: number): number => {
  let endIndex = fit.sourceDistancesMeters.findIndex((sourceDistance) => sourceDistance >= distance);
  if (endIndex <= 0) endIndex = 1;
  const startIndex = endIndex - 1;
  const segmentLength = fit.sourceDistancesMeters[endIndex] - fit.sourceDistancesMeters[startIndex];
  const progress = segmentLength <= 1e-9
    ? 0
    : (distance - fit.sourceDistancesMeters[startIndex]) / segmentLength;
  return fit.points[startIndex].elevationMeters! +
    (fit.points[endIndex].elevationMeters! - fit.points[startIndex].elevationMeters!) * progress;
};

const getLocalPointAtDistance = (
  points: readonly TrackPoint[],
  distances: readonly number[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  distance: number,
): Readonly<{ x: number; z: number }> => {
  let endIndex = distances.findIndex((routeDistance) => routeDistance >= distance);
  if (endIndex <= 0) endIndex = 1;
  const startIndex = endIndex - 1;
  const segmentLength = distances[endIndex] - distances[startIndex];
  const progress = segmentLength <= 1e-9 ? 0 : (distance - distances[startIndex]) / segmentLength;
  const longitudes = getContinuousLongitudes(points);
  const longitude = longitudes[startIndex] + (longitudes[endIndex] - longitudes[startIndex]) * progress;
  const latitude = points[startIndex].latitude + (points[endIndex].latitude - points[startIndex].latitude) * progress;
  return Object.freeze({
    x: (longitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
    z: (latitude - projection.centerLatitude) * metersPerDegree,
  });
};

const getFittedLocalPointAtDistance = (
  fit: TrackSpiralFitResult,
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  distance: number,
): Readonly<{ x: number; z: number }> => {
  let endIndex = fit.sourceDistancesMeters.findIndex((sourceDistance) => sourceDistance >= distance);
  if (endIndex <= 0) endIndex = 1;
  const startIndex = endIndex - 1;
  const segmentLength = fit.sourceDistancesMeters[endIndex] - fit.sourceDistancesMeters[startIndex];
  const progress = segmentLength <= 1e-9
    ? 0
    : (distance - fit.sourceDistancesMeters[startIndex]) / segmentLength;
  const longitudes = getContinuousLongitudes(fit.points);
  const longitude = longitudes[startIndex] + (longitudes[endIndex] - longitudes[startIndex]) * progress;
  const latitude = fit.points[startIndex].latitude + (fit.points[endIndex].latitude - fit.points[startIndex].latitude) * progress;
  return Object.freeze({
    x: (longitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
    z: (latitude - projection.centerLatitude) * metersPerDegree,
  });
};

const getNearestRouteDistance = (
  target: Readonly<{ x: number; z: number }>,
  points: readonly TrackPoint[],
  distances: readonly number[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  startDistance: number,
  endDistance: number,
): number => points.slice(1).flatMap((_point, index) => {
  const segmentStart = distances[index];
  const segmentEnd = distances[index + 1];
  if (segmentEnd < startDistance || segmentStart > endDistance) return [];
  const startDistanceOnSegment = Math.max(segmentStart, startDistance);
  const endDistanceOnSegment = Math.min(segmentEnd, endDistance);
  const start = getLocalPointAtDistance(points, distances, projection, startDistanceOnSegment);
  const end = getLocalPointAtDistance(points, distances, projection, endDistanceOnSegment);
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  const progress = lengthSquared <= 1e-12 ? 0 : Math.max(0, Math.min(1,
    ((target.x - start.x) * dx + (target.z - start.z) * dz) / lengthSquared,
  ));
  const projected = { x: start.x + dx * progress, z: start.z + dz * progress };
  return [{
    distanceSquared: (target.x - projected.x) ** 2 + (target.z - projected.z) ** 2,
    routeDistance: startDistanceOnSegment + (endDistanceOnSegment - startDistanceOnSegment) * progress,
  }];
}).reduce((nearest, candidate) =>
  candidate.distanceSquared < nearest.distanceSquared ? candidate : nearest,
).routeDistance;

const countPolylineCrossings = (
  first: readonly Readonly<{ x: number; z: number }>[],
  second: readonly Readonly<{ x: number; z: number }>[],
): number => {
  const cross = (origin: Readonly<{ x: number; z: number }>,
    start: Readonly<{ x: number; z: number }>, end: Readonly<{ x: number; z: number }>) =>
    (start.x - origin.x) * (end.z - origin.z) - (start.z - origin.z) * (end.x - origin.x);
  let crossings = 0;
  for (let firstIndex = 0; firstIndex < first.length - 1; firstIndex += 1) {
    for (let secondIndex = 0; secondIndex < second.length - 1; secondIndex += 1) {
      const a = first[firstIndex];
      const b = first[firstIndex + 1];
      const c = second[secondIndex];
      const d = second[secondIndex + 1];
      const firstSide = cross(a, b, c) * cross(a, b, d);
      const secondSide = cross(c, d, a) * cross(c, d, b);
      if (firstSide < -1e-8 && secondSide < -1e-8) crossings += 1;
    }
  }
  return crossings;
};

const getAverageDistanceToPolyline = (
  points: readonly TrackPoint[],
  target: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
): number => {
  const toLocal = (route: readonly TrackPoint[]) => {
    const longitudes = getContinuousLongitudes(route);
    return route.map((point, index) => ({
      x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
      z: (point.latitude - projection.centerLatitude) * metersPerDegree,
    }));
  };
  const queryPoints = toLocal(points);
  const targetPoints = toLocal(target);
  const distances = queryPoints.map((point) => Math.min(...targetPoints.slice(1).map((end, index) => {
    const start = targetPoints[index];
    const offsetX = end.x - start.x;
    const offsetZ = end.z - start.z;
    const lengthSquared = offsetX ** 2 + offsetZ ** 2;
    const progress = lengthSquared <= 1e-12 ? 0 : Math.max(0, Math.min(1,
      ((point.x - start.x) * offsetX + (point.z - start.z) * offsetZ) / lengthSquared,
    ));
    return Math.hypot(point.x - start.x - offsetX * progress, point.z - start.z - offsetZ * progress);
  })));
  return distances.reduce((total, distance) => total + distance, 0) / distances.length;
};

const getRouteDistances = (
  points: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
): readonly number[] => {
  const longitudes = getContinuousLongitudes(points);
  return points.reduce<number[]>((distances, point, index) => {
    if (index === 0) {
      distances.push(0);
      return distances;
    }
    const previous = points[index - 1];
    const previousX = (longitudes[index - 1] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
    const currentX = (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
    const previousZ = (previous.latitude - projection.centerLatitude) * metersPerDegree;
    const currentZ = (point.latitude - projection.centerLatitude) * metersPerDegree;
    distances.push(distances[index - 1] + Math.hypot(currentX - previousX, currentZ - previousZ));
    return distances;
  }, []);
};

const getNearestPolylinePoint = (
  target: TrackPoint,
  route: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  nearDistanceMeters: number,
  searchHalfWidthMeters = 30,
): Readonly<{ x: number; z: number }> => {
  const routeLongitudes = getContinuousLongitudes(route);
  const routeDistances = getRouteDistances(route, projection);
  const targetLongitude = target.longitude + 360 * Math.round((projection.centerLongitude - target.longitude) / 360);
  const targetX = (targetLongitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
  const targetZ = (target.latitude - projection.centerLatitude) * metersPerDegree;
  let nearest = { x: 0, z: 0 };
  let nearestDistance = Number.POSITIVE_INFINITY;
  route.slice(1).forEach((_point, index) => {
    const startDistance = routeDistances[index];
    const endDistance = routeDistances[index + 1];
    if (endDistance < nearDistanceMeters - searchHalfWidthMeters ||
      startDistance > nearDistanceMeters + searchHalfWidthMeters) return;
    const startX = (routeLongitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
    const startZ = (route[index].latitude - projection.centerLatitude) * metersPerDegree;
    const endX = (routeLongitudes[index + 1] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
    const endZ = (route[index + 1].latitude - projection.centerLatitude) * metersPerDegree;
    const dx = endX - startX;
    const dz = endZ - startZ;
    const lengthSquared = dx * dx + dz * dz;
    const progress = lengthSquared <= 1e-12 ? 0 : Math.max(0, Math.min(1,
      ((targetX - startX) * dx + (targetZ - startZ) * dz) / lengthSquared,
    ));
    const candidate = { x: startX + dx * progress, z: startZ + dz * progress };
    const distance = Math.hypot(candidate.x - targetX, candidate.z - targetZ);
    if (distance < nearestDistance) {
      nearest = candidate;
      nearestDistance = distance;
    }
  });
  return nearest;
};

const getTurnRadiusMeters = (points: readonly TrackPoint[], index: number): number | null => {
  if (index <= 0 || index >= points.length - 1) return null;
  const centerLatitude = points[index].latitude;
  const local = points.slice(index - 1, index + 2).map((point) => ({
    x: (point.longitude - points[index].longitude) * Math.cos(centerLatitude * Math.PI / 180) * metersPerDegree,
    z: (point.latitude - centerLatitude) * metersPerDegree,
  }));
  const [previous, current, next] = local;
  const first = Math.hypot(current.x - previous.x, current.z - previous.z);
  const second = Math.hypot(next.x - current.x, next.z - current.z);
  const chord = Math.hypot(next.x - previous.x, next.z - previous.z);
  const twiceArea = Math.abs((current.x - previous.x) * (next.z - previous.z) -
    (current.z - previous.z) * (next.x - previous.x));
  return twiceArea <= 1e-9 ? null : first * second * chord / (2 * twiceArea);
};

describe("straight and spiral fitting", () => {
  it("replaces a corner with a sampled spiral while preserving endpoints", () => {
    const points = makePoints([[0, 0], [30, 0], [30, 30]]);
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection);

    expect(fitted.length).toBeGreaterThan(points.length);
    expect(fitted[0]).toEqual(points[0]);
    expect(fitted.at(-1)).toEqual(points.at(-1));
    expect(Object.isFrozen(fitted)).toBe(true);
    expect(fitted.every(Object.isFrozen)).toBe(true);
  });

  it("fits a tight turn without imposing a minimum radius", () => {
    const angle = 170 * Math.PI / 180;
    const points = makePoints([[0, 0], [10, 0], [10 + 10 * Math.cos(angle), 10 * Math.sin(angle)]]);
    const projection = createTrackMeshData(points).projection;
    const fitted = fitTrackWithStraightsAndSpirals(points, projection);
    const radii = fitted.slice(1, -1)
      .map((_point, index) => getTurnRadiusMeters(fitted, index + 1))
      .filter((value): value is number => value !== null && Number.isFinite(value));

    expect(fitted.length).toBeGreaterThan(points.length);
    expect(Math.min(...radii)).toBeLessThan(5);
  });

  it("fits turns in either direction", () => {
    const points = makePoints([[0, 0], [30, 0], [30, -30]]);
    const projection = createTrackMeshData(points).projection;
    const fitted = fitTrackWithStraightsAndSpirals(points, projection);

    expect(fitted.length).toBeGreaterThan(points.length);
  });

  it("returns a finite fit for a route containing a near-reversal", () => {
    const points = makePoints([[0, 0], [10, 0], [0, 0.01], [10, 1]]);
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection);

    expect(fitted[0]).toEqual(points[0]);
    expect(fitted.at(-1)).toEqual(points.at(-1));
    expect(fitted.every(({ latitude, longitude, elevationMeters }) =>
      Number.isFinite(latitude) && Number.isFinite(longitude) && Number.isFinite(elevationMeters),
    )).toBe(true);
  });

  it("preserves a sustained sweeping curve instead of replacing it with minimum-radius corners", () => {
    const radius = 40;
    const points = makePoints(Array.from({ length: 41 }, (_point, index) => {
      const angle = (Math.PI / 2) * index / 40;
      return [radius * Math.sin(angle), radius * (1 - Math.cos(angle))] as const;
    }));
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection);
    const radii = fitted.slice(1, -1)
      .map((_point, index) => getTurnRadiusMeters(fitted, index + 1))
      .filter((value): value is number => value !== null && Number.isFinite(value))
      .sort((first, second) => first - second);

    expect(radii.length).toBeGreaterThan(10);
    expect(radii[Math.floor(radii.length / 2)]).toBeGreaterThan(25);
  });

  it("keeps a noisy sweeping curve finite and within its guide tolerance", () => {
    const radius = 90;
    const sampleSpacing = 1.5;
    const noiseOffsets = [0.8, -0.8, 0.5, -0.5, 0.7, -0.7];
    const points = makePoints(Array.from({ length: 61 }, (_point, index) => {
      const distance = index * sampleSpacing;
      const angle = distance / radius;
      const normalOffset = noiseOffsets[index % noiseOffsets.length];
      const localX = radius * Math.sin(angle) - Math.sin(angle) * normalOffset;
      const localZ = radius * (1 - Math.cos(angle)) + Math.cos(angle) * normalOffset;
      return [-localX, localZ] as const;
    }));
    const projection = createTrackMeshData(points).projection;
    const fit = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection);
    const toLocal = (point: TrackPoint) => {
      const longitude = point.longitude + 360 * Math.round((projection.centerLongitude - point.longitude) / 360);
      return {
        x: (longitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
        z: (point.latitude - projection.centerLatitude) * metersPerDegree,
      };
    };
    const deviations = fit.points.map((point, index) => {
      const fitted = toLocal(point);
      const guide = toLocal(fit.guidancePoints[index]);
      return Math.hypot(fitted.x - guide.x, fitted.z - guide.z);
    });

    expect(fit.points[0]).toEqual(points[0]);
    expect(fit.points.at(-1)).toEqual(points.at(-1));
    expect(fit.points.every(({ latitude, longitude }) => Number.isFinite(latitude) && Number.isFinite(longitude))).toBe(true);
    expect(Math.max(...deviations)).toBeLessThanOrEqual(5 + 1e-6);
    expect(Math.max(...deviations)).toBeGreaterThan(0);
  });

  it("spreads each turn across the selected transition half-length", () => {
    const radius = 90;
    const sampleSpacing = 1.5;
    const noiseOffsets = [0.8, -0.8, 0.5, -0.5, 0.7, -0.7];
    const points = makePoints(Array.from({ length: 61 }, (_point, index) => {
      const distance = index * sampleSpacing;
      const angle = distance / radius;
      const normalOffset = noiseOffsets[index % noiseOffsets.length];
      const localX = radius * Math.sin(angle) - Math.sin(angle) * normalOffset;
      const localZ = radius * (1 - Math.cos(angle)) + Math.cos(angle) * normalOffset;
      return [-localX, localZ] as const;
    }));
    const projection = createTrackMeshData(points).projection;
    const defaultFit = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection);
    const broadFit = fitTrackWithStraightsAndSpiralsWithCorrespondence(
      points,
      projection,
      undefined,
      null,
      true,
      undefined,
      undefined,
      maximumCurvatureSmoothingDistanceMeters,
    );

    expect(broadFit.points).not.toEqual(defaultFit.points);
    expect(broadFit.points[0]).toEqual(points[0]);
    expect(broadFit.points.at(-1)).toEqual(points.at(-1));
  });

  it("samples a sweeping curve more densely than a straight section", () => {
    const radius = 40;
    const coordinates: Array<readonly [number, number]> = [];
    for (let distance = 0; distance <= 40; distance += 10) coordinates.push([distance, 0]);
    for (let index = 1; index <= 40; index += 1) {
      const angle = (Math.PI / 2) * index / 40;
      coordinates.push([40 + radius * Math.sin(angle), radius * (1 - Math.cos(angle))]);
    }
    for (let distance = 10; distance <= 40; distance += 10) coordinates.push([80, 40 + distance]);

    const points = makePoints(coordinates);
    const projection = createTrackMeshData(points).projection;
    const fitted = fitTrackWithStraightsAndSpirals(points, projection);
    const longitudes = getContinuousLongitudes(fitted);
    const localPoints = fitted.map((point, index) => ({
      x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
      z: (point.latitude - projection.centerLatitude) * metersPerDegree,
    }));
    let distanceFromStart = 0;
    const straightGaps: number[] = [];
    const curveGaps: number[] = [];

    for (let index = 1; index < localPoints.length; index += 1) {
      const start = localPoints[index - 1];
      const end = localPoints[index];
      const gap = Math.hypot(end.x - start.x, end.z - start.z);
      const midpointDistance = distanceFromStart + gap / 2;
      if (midpointDistance >= 10 && midpointDistance <= 30) straightGaps.push(gap);
      if (midpointDistance >= 55 && midpointDistance <= 85) curveGaps.push(gap);
      distanceFromStart += gap;
    }

    const average = (gaps: readonly number[]) => gaps.reduce((total, gap) => total + gap, 0) / gaps.length;
    expect(curveGaps.length).toBeGreaterThan(5);
    expect(average(curveGaps)).toBeLessThan(average(straightGaps) * 0.95);
  });

  it("keeps the maximum estimated curve-to-chord deviation within its preset tolerance", () => {
    const tightCurvature = 0.2;
    const spacing = getCurveApproximationSampleSpacingMeters(tightCurvature);
    const subdivisions = Math.ceil(12 / spacing);
    const stations = Array.from({ length: subdivisions + 1 }, (_value, index) => 12 * index / subdivisions);
    const curvatures = stations.map((station) => 0.02 + 0.18 * station / 12);

    expect(spacing).toBeLessThan(0.5);
    expect(getMaximumCurveApproximationErrorBoundMeters(stations, curvatures))
      .toBeLessThanOrEqual(maximumCurveApproximationErrorMeters);
  });

  it("preserves broad curves instead of treating large radii as straight", () => {
    const radius = 300;
    const sweep = Math.PI / 18;
    const points = makePoints(Array.from({ length: 21 }, (_point, index) => {
      const angle = sweep * index / 20;
      return [radius * Math.sin(angle), radius * (1 - Math.cos(angle))] as const;
    }));
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection);
    const longitudes = getContinuousLongitudes(fitted);
    const localPoints = fitted.map((point, index) => ({
      x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
      z: (point.latitude - projection.centerLatitude) * metersPerDegree,
    }));
    const start = localPoints[0];
    const end = localPoints[localPoints.length - 1];
    const lineLengthSquared = (end.x - start.x) ** 2 + (end.z - start.z) ** 2;
    const maximumDistanceFromChord = Math.max(...localPoints.map((point) => {
      const progress = Math.max(0, Math.min(1, ((point.x - start.x) * (end.x - start.x) +
        (point.z - start.z) * (end.z - start.z)) / lineLengthSquared));
      return Math.hypot(
        point.x - start.x - (end.x - start.x) * progress,
        point.z - start.z - (end.z - start.z) * progress,
      );
    }));

    expect(maximumDistanceFromChord).toBeGreaterThan(0.1);
  });

  it("keeps York's shared outward and return passes in the UK left-hand lane and preserves altitude", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;
    const outwardSource = track.points.slice(202, 225);
    const returnSource = track.points.slice(289, 305);
    const road = makeRoadFromTrack(outwardSource, projection);
    const roadIndex = createRoadSpatialIndex([road], projection);
    const outward = fitTrackWithStraightsAndSpiralsWithCorrespondence(outwardSource, projection, roadIndex, "left");
    const returning = fitTrackWithStraightsAndSpiralsWithCorrespondence(returnSource, projection, roadIndex, "left");

    expect(getAverageTravelLeftOffset(outward.points, projection, roadIndex)).toBeGreaterThan(0.5);
    expect(getAverageTravelLeftOffset(returning.points, projection, roadIndex)).toBeGreaterThan(0.5);
    expect(getAverageTravelLeftOffset(
      fitTrackWithStraightsAndSpirals(outwardSource, projection, roadIndex, "right"),
      projection,
      roadIndex,
    )).toBeLessThan(-0.5);
    const outwardSourceDistances = getRouteDistances(outwardSource, projection);
    const returningSourceDistances = getRouteDistances(returnSource, projection);
    const outwardBaseline = fitTrackWithStraightsAndSpiralsWithCorrespondence(outwardSource, projection);
    const returningBaseline = fitTrackWithStraightsAndSpiralsWithCorrespondence(returnSource, projection);
    [0.2, 0.4, 0.6, 0.8].forEach((progress) => {
      expect(getFittedElevationAtSourceDistance(outward, outwardSourceDistances.at(-1)! * progress)).toBeCloseTo(
        getFittedElevationAtSourceDistance(outwardBaseline, outwardSourceDistances.at(-1)! * progress),
        2,
      );
      expect(getFittedElevationAtSourceDistance(returning, returningSourceDistances.at(-1)! * progress)).toBeCloseTo(
        getFittedElevationAtSourceDistance(returningBaseline, returningSourceDistances.at(-1)! * progress),
        2,
      );
    });
  });

  it("separates York's shared passes from GPX data when map road snapping is unavailable", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;
    const fittedLeft = fitTrackWithStraightsAndSpiralsWithCorrespondence(track.points, projection, undefined, "left");
    const fittedRight = fitTrackWithStraightsAndSpiralsWithCorrespondence(track.points, projection, undefined, "right");
    const sourceDistances = getRouteDistances(track.points, projection);
    expect(getAverageFitLaneSeparation(
      track.points,
      fittedLeft,
      fittedRight,
      projection,
      sourceDistances[202] + 5,
      sourceDistances[224] - 5,
    )).toBeGreaterThan(2);
    expect(getAverageFitLaneSeparation(
      track.points,
      fittedLeft,
      fittedRight,
      projection,
      sourceDistances[289] + 5,
      sourceDistances[304] - 5,
    )).toBeGreaterThan(2);
  });

  it("keeps York's opposing shared passes on the correct side throughout the shared section", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;
    const pruned = removeSmallestAreaPoints(track.points);
    const retainedIndices = track.points.flatMap((point, index) => pruned.includes(point) ? [index] : []);
    const indexAfterPruning = (sourceIndex: number): number => retainedIndices.reduce((nearest, index, retainedIndex) =>
      Math.abs(index - sourceIndex) < Math.abs(retainedIndices[nearest] - sourceIndex) ? retainedIndex : nearest,
    0);
    const distances = getRouteDistances(pruned, projection);
    const sourceDistanceAt = (sourceIndex: number): number => distances[indexAfterPruning(sourceIndex)];
    const fitted = fitTrackWithStraightsAndSpiralsWithCorrespondence(pruned, projection, undefined, "left");
    const firstStart = sourceDistanceAt(202) + 5;
    const firstEnd = sourceDistanceAt(224) - 5;
    const secondStart = sourceDistanceAt(289) + 5;
    const secondEnd = sourceDistanceAt(304) - 5;
    const lateralOffsets: Array<Readonly<{ distance: number; secondDistance: number; first: number; second: number }>> = [];

    for (let distance = firstStart; distance <= firstEnd; distance += 2) {
      const firstSource = getLocalPointAtDistance(pruned, distances, projection, distance);
      const secondDistance = getNearestRouteDistance(
        firstSource,
        pruned,
        distances,
        projection,
        secondStart,
        secondEnd,
      );
      const secondSource = getLocalPointAtDistance(pruned, distances, projection, secondDistance);
      if (Math.hypot(firstSource.x - secondSource.x, firstSource.z - secondSource.z) > 4) continue;
      const centerline = Object.freeze({
        x: (firstSource.x + secondSource.x) / 2,
        z: (firstSource.z + secondSource.z) / 2,
      });
      const firstBefore = getLocalPointAtDistance(pruned, distances, projection, distance - 1);
      const firstAfter = getLocalPointAtDistance(pruned, distances, projection, distance + 1);
      const secondBefore = getLocalPointAtDistance(pruned, distances, projection, secondDistance - 1);
      const secondAfter = getLocalPointAtDistance(pruned, distances, projection, secondDistance + 1);
      const firstLength = Math.hypot(firstAfter.x - firstBefore.x, firstAfter.z - firstBefore.z);
      const secondLength = Math.hypot(secondAfter.x - secondBefore.x, secondAfter.z - secondBefore.z);
      const firstDirection = {
        x: (firstAfter.x - firstBefore.x) / firstLength,
        z: (firstAfter.z - firstBefore.z) / firstLength,
      };
      const secondDirection = {
        x: (secondAfter.x - secondBefore.x) / secondLength,
        z: (secondAfter.z - secondBefore.z) / secondLength,
      };
      const firstFit = getFittedLocalPointAtDistance(fitted, projection, distance);
      const secondFit = getFittedLocalPointAtDistance(fitted, projection, secondDistance);
      lateralOffsets.push(Object.freeze({
        distance,
        secondDistance,
        first: (firstFit.x - centerline.x) * firstDirection.z - (firstFit.z - centerline.z) * firstDirection.x,
        second: (secondFit.x - centerline.x) * secondDirection.z - (secondFit.z - centerline.z) * secondDirection.x,
      }));
    }

    expect(lateralOffsets.length).toBeGreaterThan(5);
    expect(Math.min(...lateralOffsets.map(({ first }) => first))).toBeGreaterThan(0);
    expect(Math.min(...lateralOffsets.map(({ second }) => second))).toBeGreaterThan(0);

    const getPassages = (fit: TrackSpiralFitResult) => {
      const longitudes = getContinuousLongitudes(fit.points);
      return [
        [sourceDistanceAt(197), sourceDistanceAt(224)],
        [sourceDistanceAt(289), sourceDistanceAt(304)],
      ].map(([start, end]) => fit.points.flatMap((point, index) => {
        const sourceDistance = fit.sourceDistancesMeters[index];
        if (sourceDistance < start || sourceDistance > end) return [];
        return [Object.freeze({
          x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
          z: (point.latitude - projection.centerLatitude) * metersPerDegree,
        })];
      }));
    };
    const leftPassages = getPassages(fitted);
    const defaultFit = fitTrackWithStraightsAndSpiralsWithCorrespondence(pruned, projection);
    const wrongSidePassages = getPassages(
      fitTrackWithStraightsAndSpiralsWithCorrespondence(pruned, projection, undefined, "right"),
    );
    expect(countPolylineCrossings(leftPassages[0], leftPassages[1])).toBe(0);
    const maximumDefaultDisplacement = Math.max(...Array.from(
      { length: Math.floor(distances.at(-1)! / 2) + 1 },
      (_point, index) => {
        const distance = Math.min(index * 2, distances.at(-1)!);
        const source = getLocalPointAtDistance(pruned, distances, projection, distance);
        const fittedPoint = getFittedLocalPointAtDistance(defaultFit, projection, distance);
        return Math.hypot(source.x - fittedPoint.x, source.z - fittedPoint.z);
      },
    ));
    expect(maximumDefaultDisplacement).toBeLessThan(0.01);
    expect(countPolylineCrossings(wrongSidePassages[0], wrongSidePassages[1])).toBeGreaterThan(0);
  });

  it("detects and separates repeated passages in the round-and-round ride", () => {
    const track = parseGpx(roundAndRoundFixture);
    const projection = createTrackMeshData(track.points).projection;
    const fittedLeft = fitTrackWithStraightsAndSpirals(track.points, projection, undefined, "left");
    const fittedRight = fitTrackWithStraightsAndSpirals(track.points, projection, undefined, "right");
    const leftLongitudes = getContinuousLongitudes(fittedLeft);
    const rightLongitudes = getContinuousLongitudes(fittedRight);
    const separatedSamples = fittedLeft.filter((point, index) => {
      const eastDifference = (leftLongitudes[index] - rightLongitudes[index]) *
        projection.longitudeScale * metersPerDegree;
      const northDifference = (point.latitude - fittedRight[index].latitude) * metersPerDegree;
      return Math.hypot(eastDifference, northDifference) > 2.5;
    });

    expect(separatedSamples.length).toBeGreaterThan(10);

    const sourceDistances = getRouteDistances(track.points, projection);
    const fittedDistances = getRouteDistances(fittedLeft, projection);
    expect(fittedDistances.at(-1)).toBeLessThan(sourceDistances.at(-1)! * 1.05);
    const sharedCenterlines = [108, 203, 339].map((pointIndex) => {
      const source = track.points[pointIndex];
      const previous = track.points[pointIndex - 1];
      const next = track.points[pointIndex + 1];
      const directionX = (next.longitude - previous.longitude) * projection.longitudeScale * metersPerDegree;
      const directionZ = (next.latitude - previous.latitude) * metersPerDegree;
      const directionLength = Math.hypot(directionX, directionZ);
      const fittedPoint = getNearestPolylinePoint(
        source,
        fittedLeft,
        projection,
        sourceDistances[pointIndex] / sourceDistances.at(-1)! * fittedDistances.at(-1)!,
        500,
      );
      return {
        x: fittedPoint.x - directionZ / directionLength * 1.5,
        z: fittedPoint.z + directionX / directionLength * 1.5,
      };
    });
    const centerlineSpread = Math.max(...sharedCenterlines.map((point) => Math.max(...sharedCenterlines.map((other) =>
      Math.hypot(point.x - other.x, point.z - other.z),
    ))));
    expect(centerlineSpread).toBeLessThan(2.5);
  });

  it("does not separate nearby repeated passages on vertically distinct decks", () => {
    const coordinates = [
      [-20, 0], [0, 0], [20, 0], [20, 20], [0, 20], [0, 0], [-20, 0],
    ] as const;
    const elevations = [0, 0, 0, 0, 10, 10, 10];
    const points = Object.freeze(coordinates.map(([east, north], index) => Object.freeze({
      latitude: north / metersPerDegree,
      longitude: east / metersPerDegree,
      elevationMeters: elevations[index],
    })));
    const projection = createTrackMeshData(points).projection;

    expect(fitTrackWithStraightsAndSpirals(points, projection, undefined, "left")).toEqual(
      fitTrackWithStraightsAndSpirals(points, projection, undefined, "right"),
    );
  });

  it("does not match repeated passages more than four metres apart", () => {
    const coordinates = [
      [-20, 0], [20, 0], [30, 0], [30, 5], [20, 5], [-20, 5],
    ] as const;
    const points = Object.freeze(coordinates.map(([east, north]) => Object.freeze({
      latitude: north / metersPerDegree,
      longitude: east / metersPerDegree,
      elevationMeters: 0,
    })));
    const projection = createTrackMeshData(points).projection;

    expect(fitTrackWithStraightsAndSpirals(points, projection, undefined, "left")).toEqual(
      fitTrackWithStraightsAndSpirals(points, projection, undefined, "right"),
    );
  });

  it("uses the configured horizontal and vertical tolerance for repeated-passage matching", () => {
    const coordinates = [[-20, 0], [20, 0], [30, 0], [30, 5], [20, 5], [-20, 5]] as const;
    const points = Object.freeze(coordinates.map(([east, north]) => Object.freeze({
      latitude: north / metersPerDegree,
      longitude: east / metersPerDegree,
      elevationMeters: 0,
    })));
    const projection = createTrackMeshData(points).projection;
    const narrow = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection, undefined, "left", true, 4);
    const wide = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection, undefined, "left", true, 6);

    expect(narrow.sharedPassageSectionCount).toBe(0);
    expect(wide.sharedPassageSectionCount).toBeGreaterThan(0);
  });

  it("keeps Euler-fit displacement inside its selected guide-deviation tolerance", () => {
    const points = makePoints([
      [-30, 0], [-20, 0], [-10, 4], [0, 10], [10, 14], [20, 14], [30, 10],
    ]);
    const projection = createTrackMeshData(points).projection;
    const toleranceMeters = 0.1;
    const fit = fitTrackWithStraightsAndSpiralsWithCorrespondence(
      points,
      projection,
      undefined,
      null,
      false,
      4,
      toleranceMeters,
    );
    const longitudes = getContinuousLongitudes(fit.points);
    const guideLongitudes = getContinuousLongitudes(fit.guidancePoints);
    const deviations = fit.points.map((point, index) => {
      const x = (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
      const z = (point.latitude - projection.centerLatitude) * metersPerDegree;
      const guide = fit.guidancePoints[index];
      const guideX = (guideLongitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree;
      const guideZ = (guide.latitude - projection.centerLatitude) * metersPerDegree;
      return Math.hypot(x - guideX, z - guideZ);
    });

    expect(Math.max(...deviations)).toBeLessThanOrEqual(toleranceMeters + 1e-6);
    expect(Math.max(...deviations)).toBeGreaterThan(0);
  });

  it("aligns same-direction repeated passages into the same traffic-side lane", () => {
    const coordinates = [
      [-20, 0], [20, 0], [30, 0], [30, 10], [-20, 10], [-20, 3], [20, 3],
    ] as const;
    const points = Object.freeze(coordinates.map(([east, north]) => Object.freeze({
      latitude: north / metersPerDegree,
      longitude: east / metersPerDegree,
      elevationMeters: 0,
    })));
    const projection = createTrackMeshData(points).projection;
    const sourceDistances = getRouteDistances(points, projection);
    const fittedLeft = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection, undefined, "left");
    const fittedRight = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection, undefined, "right");
    const fittedCentre = fitTrackWithStraightsAndSpiralsWithCorrespondence(points, projection, undefined, "centre");

    expect(getAverageFitLaneSeparation(
      points, fittedLeft, fittedRight, projection, sourceDistances[0] + 15, sourceDistances[1] - 15,
    )).toBeGreaterThan(2);
    expect(getAverageFitLaneSeparation(
      points, fittedLeft, fittedRight, projection, sourceDistances[5] + 15, sourceDistances[6] - 15,
    )).toBeGreaterThan(2);

    const firstPass = fittedLeft.points.filter((_point, index) =>
      fittedLeft.sourceDistancesMeters[index] >= sourceDistances[0] + 15 &&
      fittedLeft.sourceDistancesMeters[index] <= sourceDistances[1] - 15,
    );
    const secondPass = fittedLeft.points.filter((_point, index) =>
      fittedLeft.sourceDistancesMeters[index] >= sourceDistances[5] + 15 &&
      fittedLeft.sourceDistancesMeters[index] <= sourceDistances[6] - 15,
    );
    expect(getAverageDistanceToPolyline(firstPass, secondPass, projection)).toBeLessThan(1);
    expect(getAverageDistanceToPolyline(secondPass, firstPass, projection)).toBeLessThan(1);

    const centredFirstPass = fittedCentre.points.filter((_point, index) =>
      fittedCentre.sourceDistancesMeters[index] >= sourceDistances[0] + 15 &&
      fittedCentre.sourceDistancesMeters[index] <= sourceDistances[1] - 15,
    );
    const centredSecondPass = fittedCentre.points.filter((_point, index) =>
      fittedCentre.sourceDistancesMeters[index] >= sourceDistances[5] + 15 &&
      fittedCentre.sourceDistancesMeters[index] <= sourceDistances[6] - 15,
    );
    expect(getAverageDistanceToPolyline(centredFirstPass, centredSecondPass, projection)).toBeLessThan(1);
    expect(getAverageDistanceToPolyline(centredSecondPass, centredFirstPass, projection)).toBeLessThan(1);
  });

  it("fits opposing shared passes toward country-side lanes without a hard corridor cap", () => {
    const coordinates = [[-40, 0], [40, 0], [40, 20], [40, 4], [-40, 4]] as const;
    const points = Object.freeze(coordinates.map(([east, north]) => Object.freeze({
      latitude: north / metersPerDegree,
      longitude: east / metersPerDegree,
      elevationMeters: 0,
    })));
    const projection = createTrackMeshData(points).projection;
    const sourceDistances = getRouteDistances(points, projection);
    const sourceLength = sourceDistances.at(-1)!;
    const sampleAt = (route: readonly TrackPoint[], sourceDistance: number, target: TrackPoint) => {
      const fittedLength = getRouteDistances(route, projection).at(-1)!;
      return getNearestPolylinePoint(target, route, projection, sourceDistance / sourceLength * fittedLength, 8);
    };
    const firstMidpoint = Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 0 });
    const returnMidpoint = Object.freeze({ latitude: 4 / metersPerDegree, longitude: 0, elevationMeters: 0 });
    const firstPassDistance = (sourceDistances[0] + sourceDistances[1]) / 2;
    const returnPassDistance = (sourceDistances[3] + sourceDistances[4]) / 2;
    const centerlineNorthing = (2 / metersPerDegree - projection.centerLatitude) * metersPerDegree;
    const leftFit = fitTrackWithStraightsAndSpirals(points, projection, undefined, "left");
    const rightFit = fitTrackWithStraightsAndSpirals(points, projection, undefined, "right");
    const leftOutbound = sampleAt(leftFit, firstPassDistance, firstMidpoint);
    const leftReturn = sampleAt(leftFit, returnPassDistance, returnMidpoint);
    const rightOutbound = sampleAt(rightFit, firstPassDistance, firstMidpoint);
    const rightReturn = sampleAt(rightFit, returnPassDistance, returnMidpoint);

    expect(leftOutbound.z).toBeCloseTo(centerlineNorthing + 1.5, 1);
    expect(leftReturn.z).toBeCloseTo(centerlineNorthing - 1.5, 1);
    expect(rightOutbound.z).toBeCloseTo(centerlineNorthing - 1.5, 1);
    expect(rightReturn.z).toBeCloseTo(centerlineNorthing + 1.5, 1);
    expect(Math.abs(leftOutbound.z)).toBeGreaterThan(3);
    expect(Math.abs(leftReturn.z - 4)).toBeGreaterThan(3);
  });

  it("fits the Hillingdon clockwise ride", () => {
    const track = parseGpx(hillingdonFixture);
    const projection = createTrackMeshData(track.points).projection;
    const fittedRoutes = [
      fitTrackWithStraightsAndSpirals(track.points, projection),
      fitTrackWithStraightsAndSpirals(
        track.points,
        projection,
        undefined,
        null,
        true,
        undefined,
        10,
        6,
      ),
      fitTrackWithStraightsAndSpirals(
        track.points,
        projection,
        undefined,
        null,
        true,
        undefined,
        10,
        maximumCurvatureSmoothingDistanceMeters,
      ),
    ];
    fittedRoutes.forEach((fitted) => {
      const longitudes = getContinuousLongitudes(fitted);
      const localPoints = fitted.map((point, index) => ({
        x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
        z: (point.latitude - projection.centerLatitude) * metersPerDegree,
      }));
      const curvatureSpacing = localPoints.slice(1, -1).map((point, index) => {
        const previous = localPoints[index];
        const next = localPoints[index + 2];
        const incomingX = point.x - previous.x;
        const incomingZ = point.z - previous.z;
        const outgoingX = next.x - point.x;
        const outgoingZ = next.z - point.z;
        const turn = Math.atan2(
          incomingX * outgoingZ - incomingZ * outgoingX,
          incomingX * outgoingX + incomingZ * outgoingZ,
        );
        const spacing = (Math.hypot(incomingX, incomingZ) + Math.hypot(outgoingX, outgoingZ)) / 2;
        return { curvature: Math.abs(turn / spacing), spacing };
      }).sort((first, second) => first.curvature - second.curvature);
      const quartileSize = Math.floor(curvatureSpacing.length / 4);
      const averageSpacing = (values: typeof curvatureSpacing) =>
        values.reduce((total, value) => total + value.spacing, 0) / values.length;
      expect(fitted[0]).toEqual(track.points[0]);
      expect(fitted.at(-1)).toEqual(track.points.at(-1));
      expect(fitted.length).toBeGreaterThan(track.points.length);
      expect(averageSpacing(curvatureSpacing.slice(-quartileSize)))
        .toBeLessThan(averageSpacing(curvatureSpacing.slice(0, quartileSize)) * 0.85);
    });
  });
});