// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackMeshData } from "../src/trackGeometry";
import {
  defaultTrackSmoothingOptions,
  getMappedRoadReversalDistances,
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
    expect(getMappedRoadReversalDistances(track.points, roads, projection)).toHaveLength(4);
    expect(correctedPoints).toHaveLength(233);
    expect(track.points
      .map((point, index) => correctedPoints.includes(point) ? null : index)
      .filter((index): index is number => index !== null)).toEqual([120, 140, 151, 207]);
    expect(getMappedRoadReversalDistances(correctedPoints, roads, projection)).toEqual([]);
    expect(track.points).toHaveLength(237);
  });

  it("preserves routes already sparser than the five-metre average target", () => {
    const simplified = removeSmallestAreaPoints(track.points);

    expect(simplified).toBe(track.points);
    expect(track.points).toHaveLength(237);
  });

  it("runs automatic edits in order and closes the loop", () => {
    const anomaliesRemoved = removeObviousAnomalies(track.points, roads, projection);
    const smoothed = smoothTrack(track, defaultTrackSmoothingOptions, { projection, roads });

    const simplified = removeSmallestAreaPoints(anomaliesRemoved);
    expect(simplified).toBe(anomaliesRemoved);
    expect(smoothed.points.length).toBeGreaterThan(anomaliesRemoved.length);
    expect(getMappedRoadReversalDistances(smoothed.points, roads, projection)).toEqual([]);
    expect(smoothed.points[0].latitude).toBe(smoothed.points.at(-1)!.latitude);
    expect(smoothed.points[0].longitude).toBe(smoothed.points.at(-1)!.longitude);
    expect(smoothed.points[0].elevationMeters).toBe(smoothed.points.at(-1)!.elevationMeters);
    expect(track.points).toHaveLength(237);
  });
});