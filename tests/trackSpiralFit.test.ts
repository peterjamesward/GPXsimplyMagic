// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type TrackPoint } from "../src/gpx";
import { createTrackMeshData, getContinuousLongitudes } from "../src/trackGeometry";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createRoadSpatialIndex } from "../src/trackSmoothing";
import {
  fitTrackWithStraightsAndSpirals,
  getCurveApproximationSampleSpacingMeters,
  getMaximumCurveApproximationErrorBoundMeters,
  maximumCurveApproximationErrorMeters,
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
    return [(point.x - road.x) * direction.z - (point.z - road.z) * direction.x];
  });
  return offsets.reduce((total, offset) => total + offset, 0) / offsets.length;
};

const getAverageFitLaneSeparation = (
  source: readonly TrackPoint[],
  leftFit: readonly TrackPoint[],
  rightFit: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
  startDistance: number,
  endDistance: number,
): number => {
  const sourceLongitudes = getContinuousLongitudes(source);
  const sourceDistances = getRouteDistances(source, projection);
  const leftDistances = getRouteDistances(leftFit, projection);
  const rightDistances = getRouteDistances(rightFit, projection);
  const sourceLength = sourceDistances.at(-1)!;
  const leftLength = leftDistances.at(-1)!;
  const rightLength = rightDistances.at(-1)!;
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
      elevationMeters: source[startIndex].elevationMeters +
        (source[endIndex].elevationMeters - source[startIndex].elevationMeters) * progress,
    });
  };
  const sampleDistances = endDistance - startDistance <= 2
    ? [(startDistance + endDistance) / 2]
    : Array.from({ length: Math.floor((endDistance - startDistance - 2) / 2) + 1 },
      (_value, index) => startDistance + 1 + index * 2);
  const offsets = sampleDistances.map((distance) => {
    const point = pointAt(distance);
    const before = pointAt(Math.max(0, distance - 1));
    const after = pointAt(Math.min(sourceLength, distance + 1));
    const longitudeDifference = ((after.longitude - before.longitude + 540) % 360) - 180;
    const directionX = longitudeDifference * projection.longitudeScale * metersPerDegree;
    const directionZ = (after.latitude - before.latitude) * metersPerDegree;
    const directionLength = Math.hypot(directionX, directionZ);
    if (directionLength <= 1e-6) return 0;
    const progress = distance / sourceLength;
    const leftPoint = getNearestPolylinePoint(
      point, leftFit, projection, progress * leftLength, 100,
    );
    const rightPoint = getNearestPolylinePoint(
      point, rightFit, projection, progress * rightLength, 100,
    );
    const leftX = leftPoint.x;
    const rightX = rightPoint.x;
    const leftZ = leftPoint.z;
    const rightZ = rightPoint.z;
    return ((leftX - rightX) * directionZ - (leftZ - rightZ) * directionX) / directionLength;
  });
  return offsets.reduce((total, offset) => total + offset, 0) / offsets.length;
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

const getMaximumRouteDeviation = (
  source: readonly TrackPoint[],
  fitted: readonly TrackPoint[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
): number => {
  const project = (points: readonly TrackPoint[]) => {
    const longitudes = getContinuousLongitudes(points);
    return points.map((point, index) => ({
      x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegree,
      z: (point.latitude - projection.centerLatitude) * metersPerDegree,
    }));
  };
  const sourcePoints = project(source);
  const fittedPoints = project(fitted);
  return Math.max(...sourcePoints.map((point) => Math.sqrt(Math.min(...fittedPoints.slice(1).map((end, index) => {
    const start = fittedPoints[index];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    const ratio = lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared));
    return (point.x - start.x - dx * ratio) ** 2 + (point.z - start.z - dz * ratio) ** 2;
  })))));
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
    expect(getMaximumRouteDeviation(points, fitted, projection)).toBeLessThanOrEqual(5);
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

  it("keeps York's shared outward and return passes in the UK left-hand lane without changing altitude", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;
    const outwardSource = track.points.slice(202, 225);
    const returnSource = track.points.slice(289, 305);
    const road = makeRoadFromTrack(outwardSource, projection);
    const roadIndex = createRoadSpatialIndex([road], projection);
    const outward = fitTrackWithStraightsAndSpirals(outwardSource, projection, roadIndex, "left");
    const returning = fitTrackWithStraightsAndSpirals(returnSource, projection, roadIndex, "left");

    expect(getAverageTravelLeftOffset(outward, projection, roadIndex)).toBeGreaterThan(0.5);
    expect(getAverageTravelLeftOffset(returning, projection, roadIndex)).toBeGreaterThan(0.5);
    expect(getAverageTravelLeftOffset(
      fitTrackWithStraightsAndSpirals(outwardSource, projection, roadIndex, "right"),
      projection,
      roadIndex,
    )).toBeLessThan(-0.5);
    expect(outward.map(({ elevationMeters }) => elevationMeters)).toEqual(
      fitTrackWithStraightsAndSpirals(outwardSource, projection).map(({ elevationMeters }) => elevationMeters),
    );
    expect(returning.map(({ elevationMeters }) => elevationMeters)).toEqual(
      fitTrackWithStraightsAndSpirals(returnSource, projection).map(({ elevationMeters }) => elevationMeters),
    );
  });

  it("separates York's shared passes from GPX data when map road snapping is unavailable", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;
    const fittedLeft = fitTrackWithStraightsAndSpirals(track.points, projection, undefined, "left");
    const fittedRight = fitTrackWithStraightsAndSpirals(track.points, projection, undefined, "right");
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
        x: fittedPoint.x - directionZ / directionLength * 2.25,
        z: fittedPoint.z + directionX / directionLength * 2.25,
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
    const fittedLeft = fitTrackWithStraightsAndSpirals(points, projection, undefined, "left");
    const fittedRight = fitTrackWithStraightsAndSpirals(points, projection, undefined, "right");

    expect(getAverageFitLaneSeparation(
      points, fittedLeft, fittedRight, projection, sourceDistances[0] + 5, sourceDistances[1] - 5,
    )).toBeGreaterThan(2);
    expect(getAverageFitLaneSeparation(
      points, fittedLeft, fittedRight, projection, sourceDistances[5] + 5, sourceDistances[6] - 5,
    )).toBeGreaterThan(2);

    const fittedDistances = getRouteDistances(fittedLeft, projection);
    const firstPass = fittedLeft.filter((_point, index) =>
      fittedDistances[index] >= sourceDistances[0] + 5 && fittedDistances[index] <= sourceDistances[1] - 5,
    );
    const secondPass = fittedLeft.filter((_point, index) =>
      fittedDistances[index] >= sourceDistances[5] + 5 && fittedDistances[index] <= sourceDistances[6] - 5,
    );
    expect(getAverageDistanceToPolyline(firstPass, secondPass, projection)).toBeLessThan(1);
    expect(getAverageDistanceToPolyline(secondPass, firstPass, projection)).toBeLessThan(1);
  });

  it("fits the Hillingdon clockwise ride", () => {
    const track = parseGpx(hillingdonFixture);
    const projection = createTrackMeshData(track.points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(track.points, projection);

    expect(fitted[0]).toEqual(track.points[0]);
    expect(fitted.at(-1)).toEqual(track.points.at(-1));
    expect(fitted.length).toBeGreaterThan(track.points.length);
  });
});