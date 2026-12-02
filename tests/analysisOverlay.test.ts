import { describe, expect, it } from "vitest";
import {
  createAnalysisRouteOverlay,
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

  it("keeps transformed preview bounds attached to the original section endpoints", () => {
    const section = Object.freeze({ startDistanceMeters: 100, endDistanceMeters: 300 });
    const originalSection = getTrackSectionPoints(points, section);
    const detour = Object.freeze({ latitude: 51.001, longitude: 0.0015, elevationMeters: 101 });
    const transformed = Object.freeze([...points.slice(0, 2), detour, ...points.slice(2)]);
    const overlay = createAnalysisRouteOverlay("preview", "#00ff00", "preview", points, transformed, section);

    expect(overlay?.points[0]).toBe(originalSection[0]);
    expect(overlay?.points.at(-1)).toBe(originalSection.at(-1));
    expect(overlay?.points).toContain(detour);
    expect(overlay?.kind).toBe("preview");
    expect(overlay?.profilePoints).toHaveLength(overlay?.points.length ?? 0);
  });

  it("can overlay the imported section after the transformed route is applied", () => {
    const section = Object.freeze({ startDistanceMeters: 100, endDistanceMeters: 300 });
    const overlay = createAnalysisRouteOverlay("original", "#ff5d73", "original", points, points, section);

    expect(overlay?.points).toEqual(getTrackSectionPoints(points, section));
    expect(overlay?.kind).toBe("original");
  });
});