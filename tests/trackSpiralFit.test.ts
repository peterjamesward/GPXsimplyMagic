// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type TrackPoint } from "../src/gpx";
import { createTrackMeshData, getContinuousLongitudes } from "../src/trackGeometry";
import {
  defaultSpiralFitParameters,
  fitTrackWithStraightsAndSpirals,
} from "../src/trackSpiralFit";
import { getTrackPointTurnRadiusMeters } from "../src/trackSmoothing";
import hillingdonFixture from "../rides/Hillingdon clockwise.gpx?raw";

const metersPerDegree = 111_320;

const makePoints = (coordinates: readonly (readonly [number, number])[]): readonly TrackPoint[] =>
  Object.freeze(coordinates.map(([east, north], index) => Object.freeze({
    latitude: north / metersPerDegree,
    longitude: east / metersPerDegree,
    elevationMeters: index,
  })));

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
  it("replaces a feasible corner with a sampled spiral while preserving endpoints", () => {
    const points = makePoints([[0, 0], [30, 0], [30, 30]]);
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 3,
    });

    expect(fitted.length).toBeGreaterThan(points.length);
    expect(fitted[0]).toEqual(points[0]);
    expect(fitted.at(-1)).toEqual(points.at(-1));
    expect(getMaximumRouteDeviation(points, fitted, projection)).toBeLessThanOrEqual(5);
    const radii = fitted.slice(1, -1).map((_point, index) => getTrackPointTurnRadiusMeters(fitted, index + 1) ?? 0);
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(3 - 0.05);
    expect(Object.isFrozen(fitted)).toBe(true);
    expect(fitted.every(Object.isFrozen)).toBe(true);
  });

  it("rejects a fit that cannot satisfy the radius and translation limits", () => {
    const points = makePoints([[0, 0], [10, 0], [10, 10]]);
    const projection = createTrackMeshData(points).projection;

    expect(() => fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 1,
      minimumRadiusMeters: 20,
    })).toThrow(/minimum radius|translation limit/i);
  });

  it("keeps the minimum radius through a turn in the opposite direction", () => {
    const points = makePoints([[0, 0], [30, 0], [30, -30]]);
    const projection = createTrackMeshData(points).projection;
    const fitted = fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 3,
    });

    expect(fitted.length).toBeGreaterThan(points.length);
    const radii = fitted.slice(1, -1).map((_point, index) => getTrackPointTurnRadiusMeters(fitted, index + 1) ?? 0);
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(3 - 0.05);
  });

  it("preserves a sustained sweeping curve instead of replacing it with minimum-radius corners", () => {
    const radius = 40;
    const points = makePoints(Array.from({ length: 41 }, (_point, index) => {
      const angle = (Math.PI / 2) * index / 40;
      return [radius * Math.sin(angle), radius * (1 - Math.cos(angle))] as const;
    }));
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 5,
    });
    const radii = fitted.slice(1, -1)
      .map((_point, index) => getTrackPointTurnRadiusMeters(fitted, index + 1))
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
    const fitted = fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 5,
    });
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

  it("uses a straight for a very large-radius bend when it stays within the translation limit", () => {
    const radius = 300;
    const sweep = Math.PI / 18;
    const points = makePoints(Array.from({ length: 21 }, (_point, index) => {
      const angle = sweep * index / 20;
      return [radius * Math.sin(angle), radius * (1 - Math.cos(angle))] as const;
    }));
    const projection = createTrackMeshData(points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(points, projection, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 5,
    });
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

    expect(maximumDistanceFromChord).toBeLessThan(0.1);
    expect(getMaximumRouteDeviation(points, fitted, projection)).toBeLessThanOrEqual(5);
  });

  it("fits the Hillingdon clockwise ride with the default UI settings", () => {
    const track = parseGpx(hillingdonFixture);
    const projection = createTrackMeshData(track.points).projection;

    const fitted = fitTrackWithStraightsAndSpirals(track.points, projection, defaultSpiralFitParameters);

    expect(fitted[0]).toEqual(track.points[0]);
    expect(fitted.at(-1)).toEqual(track.points.at(-1));
    expect(getMaximumRouteDeviation(track.points, fitted, projection)).toBeLessThanOrEqual(defaultSpiralFitParameters.maximumTranslationMeters);
    expect(fitted.slice(1, -1).every((_point, index) =>
      (getTrackPointTurnRadiusMeters(fitted, index + 1) ?? 0) >= defaultSpiralFitParameters.minimumRadiusMeters - 0.05,
    )).toBe(true);
    expect(fitted.length).toBeGreaterThan(track.points.length);
  });
});