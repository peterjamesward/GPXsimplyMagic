// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type TrackPoint } from "../src/gpx";
import { createTrackMeshData, getContinuousLongitudes } from "../src/trackGeometry";
import {
  fitTrackWithStraightsAndSpirals,
  getCurveApproximationSampleSpacingMeters,
  getMaximumCurveApproximationErrorBoundMeters,
  maximumCurveApproximationErrorMeters,
} from "../src/trackSpiralFit";
import hillingdonFixture from "../rides/Hillingdon clockwise.gpx?raw";

const metersPerDegree = 111_320;

const makePoints = (coordinates: readonly (readonly [number, number])[]): readonly TrackPoint[] =>
  Object.freeze(coordinates.map(([east, north], index) => Object.freeze({
    latitude: north / metersPerDegree,
    longitude: east / metersPerDegree,
    elevationMeters: index,
  })));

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

  it("fits the Hillingdon clockwise ride", () => {
    const track = parseGpx(hillingdonFixture);
    const projection = createTrackMeshData(track.points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(track.points, projection);

    expect(fitted[0]).toEqual(track.points[0]);
    expect(fitted.at(-1)).toEqual(track.points.at(-1));
    expect(fitted.length).toBeGreaterThan(track.points.length);
  });
});