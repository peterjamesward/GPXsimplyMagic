import { describe, expect, it } from "vitest";
import {
  createAnalysisRouteOverlay,
  createAnalysisSectionSelection,
  createProfileRoutePoints,
  getProfileSectionPoints,
  getTrackSectionPoints,
} from "../src/analysisOverlay";
import type { TrackPoint } from "../src/gpx";

const points: readonly TrackPoint[] = Object.freeze(Array.from({ length: 5 }, (_value, index) => Object.freeze({
  latitude: 51,
  longitude: index * 0.001,
  elevationMeters: 100 + index * 2,
})));

describe("route-analysis overlays", () => {
  it("selects corresponding geographic and profile ranges without modifying the source", () => {
    const section = Object.freeze({ startDistanceMeters: 150, endDistanceMeters: 350 });
    const profile = createProfileRoutePoints(points);

    const selected = getTrackSectionPoints(points, section);
    const selectedProfile = getProfileSectionPoints(profile, section);

    expect(selected).toEqual(points.slice(2, 5));
    expect(selectedProfile.map(({ distanceMeters }) => distanceMeters)).toEqual(profile.slice(2, 5).map(({ distanceMeters }) => distanceMeters));
    expect(selectedProfile[0].altitudeMeters).toBe(points[2].elevationMeters);
    expect(selectedProfile.at(-1)?.altitudeMeters).toBe(points[4].elevationMeters);
    expect(Object.isFrozen(selected)).toBe(true);
    expect(points).toHaveLength(5);
  });

  it("keeps the imported route section as a comparison overlay after a correction", () => {
    const section = Object.freeze({ startDistanceMeters: 100, endDistanceMeters: 300 });
    const transformedPoint = Object.freeze({ latitude: 51.0012, longitude: 0.0017, elevationMeters: 108 });
    const transformedPoints = Object.freeze([
      points[0],
      points[1],
      transformedPoint,
      points[2],
      points[3],
      points[4],
    ]);
    const overlay = createAnalysisRouteOverlay("original", "#ff5d73", points, section);

    expect(overlay?.points).toEqual(getTrackSectionPoints(points, section));
    expect(overlay?.points).not.toEqual(getTrackSectionPoints(transformedPoints, section));
    expect(overlay?.profilePoints).toHaveLength(overlay?.points.length ?? 0);
    expect(overlay).not.toHaveProperty("kind");
  });

  it("selects the transformed route and profile for a recommendation preview", () => {
    const section = Object.freeze({ startDistanceMeters: 70, endDistanceMeters: 210 });
    const proposedPoint = Object.freeze({ latitude: 51.0012, longitude: 0.0017, elevationMeters: 108 });
    const proposedPoints = Object.freeze([
      points[0],
      points[1],
      points[2],
      proposedPoint,
      points[3],
      points[4],
    ]);

    const selection = createAnalysisSectionSelection(points, proposedPoints, section);

    expect(selection).not.toBeNull();
    if (selection === null) throw new Error("Expected the proposed route section to be selected.");
    expect(selection.points).toContain(proposedPoint);
    expect(selection.points).not.toEqual(getTrackSectionPoints(points, section));
    expect(selection.profilePoints.map(({ altitudeMeters }) => altitudeMeters)).toContain(proposedPoint.elevationMeters);
    expect(selection.profilePoints).toHaveLength(selection.points.length);
  });
});