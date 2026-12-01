// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx } from "../src/gpx";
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

describe("Mount Coot-tha route anomalies", () => {
  it("counts each point removed by the sequential 120-degree backtrack check", () => {
    const correctedPoints = removeObviousAnomalies(track.points);

    expect(track.points).toHaveLength(237);
    expect(getObviousAnomalyCount(track.points)).toBe(4);
    expect(correctedPoints).toHaveLength(233);
    expect(getObviousAnomalyCount(correctedPoints)).toBe(0);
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

  it("runs triangle-area simplification after the selected sharp-turn removal", () => {
    const options = Object.freeze({
      ...defaultTrackSmoothingOptions,
      removeAnomalies: true,
      simplifyByTriangleArea: true,
    });
    const anomaliesRemoved = removeObviousAnomalies(track.points);
    const smoothed = smoothTrack(track, options, { projection: createTrackMeshData(track.points).projection });

    expect(smoothed.points).toEqual(removeSmallestAreaPoints(anomaliesRemoved));
    expect(smoothed.points).toHaveLength(anomaliesRemoved.length - Math.floor(anomaliesRemoved.length * 0.05));
    expect(track.points).toHaveLength(237);
  });
});