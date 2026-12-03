// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackMeshData } from "../src/trackGeometry";
import {
  defaultTrackSmoothingOptions,
  getObviousAnomalyCount,
  removeObviousAnomalies,
  removeSmallestAreaPoints,
  smoothTrack,
} from "../src/trackSmoothing";
import gpxFixture from "../rides/Mount-Coot-tha-Loop.gpx?raw";

const track = parseGpx(gpxFixture);
const projection = createTrackMeshData(track.points).projection;
const makeRoad = (indices: readonly number[]): OpenStreetMapRoad => {
  const points = Object.freeze(indices.map((index) => {
    const point = track.points[index];
    return Object.freeze({
      x: (point.longitude - projection.centerLongitude) * projection.longitudeScale * 111_320 * projection.sceneUnitsPerMeter,
      z: (point.latitude - projection.centerLatitude) * 111_320 * projection.sceneUnitsPerMeter,
    });
  }));
  return Object.freeze({
    points,
    highway: "residential",
    surface: "asphalt",
    bounds: Object.freeze({
      minX: Math.min(...points.map(({ x }) => x)),
      maxX: Math.max(...points.map(({ x }) => x)),
      minZ: Math.min(...points.map(({ z }) => z)),
      maxZ: Math.max(...points.map(({ z }) => z)),
    }),
  });
};
const roads = Object.freeze([makeRoad(
  track.points
    .map((_point, index) => index)
    .filter((index) => ![120, 140, 151, 207].includes(index)),
)]);

describe("Mount Coot-tha route anomalies", () => {
  it("removes paired road-progress reversals and off-road returns without a turn-angle threshold", () => {
    const correctedPoints = removeObviousAnomalies(track.points, roads, projection);

    expect(track.points).toHaveLength(237);
    expect(getObviousAnomalyCount(track.points, roads, projection)).toBe(4);
    expect(correctedPoints).toHaveLength(233);
    expect(track.points
      .map((point, index) => correctedPoints.includes(point) ? null : index)
      .filter((index): index is number => index !== null)).toEqual([120, 140, 151, 207]);
    expect(getObviousAnomalyCount(correctedPoints, roads, projection)).toBe(0);
    expect(track.points).toHaveLength(237);
  });

  it("removes the lowest-area 3D points in one non-adjacent pass, capped at five percent", () => {
    const simplified = removeSmallestAreaPoints(track.points);
    const removedIndices = track.points
      .map((_point, index) => index)
      .filter((index) => !simplified.includes(track.points[index]));

    expect(removedIndices).toHaveLength(Math.floor(track.points.length * 0.05));
    expect(removedIndices.every((index, position) => position === 0 || index - removedIndices[position - 1] > 1)).toBe(true);
    expect(simplified).not.toEqual(track.points);
    expect(Object.isFrozen(simplified)).toBe(true);
    expect(track.points).toHaveLength(237);
  });

  it("runs triangle-area simplification after mapped-road anomaly removal and closes the loop", () => {
    const options = Object.freeze({
      ...defaultTrackSmoothingOptions,
      removeAnomalies: true,
      simplifyByTriangleArea: true,
    });
    const anomaliesRemoved = removeObviousAnomalies(track.points, roads, projection);
    const smoothed = smoothTrack(track, options, { projection, roads });

    const simplified = removeSmallestAreaPoints(anomaliesRemoved);
    expect(simplified).toHaveLength(anomaliesRemoved.length - Math.floor(anomaliesRemoved.length * 0.05));
    expect(smoothed.points.length).toBeGreaterThan(simplified.length);
    expect(getObviousAnomalyCount(smoothed.points, roads, projection)).toBe(0);
    expect(smoothed.points[0].latitude).toBe(smoothed.points.at(-1)!.latitude);
    expect(smoothed.points[0].longitude).toBe(smoothed.points.at(-1)!.longitude);
    expect(smoothed.points[0].elevationMeters).toBe(smoothed.points.at(-1)!.elevationMeters);
    expect(track.points).toHaveLength(237);
  });
});