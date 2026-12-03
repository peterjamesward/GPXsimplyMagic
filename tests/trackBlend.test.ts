import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, type Track } from "../src/gpx";
import { interpolateTracks } from "../src/trackBlend";

const track = (name: string, points: Track["points"]): Track => Object.freeze({
  name,
  points: Object.freeze(points.map((point) => Object.freeze(point))),
});

describe("parametric route blending", () => {
  it("returns the original route objects exactly at both endpoints", () => {
    const baseline = track("Baseline", [
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 0.01, elevationMeters: 20 },
    ]);
    const optimized = track("Optimized", [
      { latitude: 0.001, longitude: 0, elevationMeters: 30 },
      { latitude: 0.001, longitude: 0.01, elevationMeters: 40 },
    ]);

    expect(interpolateTracks(baseline, optimized, 0)).toBe(baseline);
    expect(interpolateTracks(baseline, optimized, 100)).toBe(optimized);
  });

  it("blends horizontal and vertical positions by normalized route distance across differing point counts", () => {
    const baseline = track("Baseline", [
      { latitude: 0, longitude: 0, elevationMeters: 0 },
      { latitude: 0, longitude: 0.01, elevationMeters: 0 },
    ]);
    const optimized = track("Optimized", [
      { latitude: 0, longitude: 0, elevationMeters: 100 },
      { latitude: 0.001, longitude: 0.005, elevationMeters: 100 },
      { latitude: 0, longitude: 0.01, elevationMeters: 100 },
    ]);

    const blended = interpolateTracks(baseline, optimized, 50);

    expect(blended.name).toBe("Baseline");
    expect(blended.points).toHaveLength(3);
    expect(blended.points[1].latitude).toBeCloseTo(0.0005, 6);
    expect(blended.points[1].elevationMeters).toBeCloseTo(50, 6);
    expect(blended.points[0].latitude).toBe(0);
    expect(blended.points.at(-1)?.latitude).toBe(0);
  });

  it("interpolates date-line crossings along the short longitude arc", () => {
    const baseline = track("Baseline", [
      { latitude: 0, longitude: 179, elevationMeters: 0 },
      { latitude: 0, longitude: -179, elevationMeters: 0 },
    ]);
    const optimized = track("Optimized", [
      { latitude: 0.001, longitude: 179, elevationMeters: 100 },
      { latitude: 0.001, longitude: -179, elevationMeters: 100 },
    ]);

    const blended = interpolateTracks(baseline, optimized, 50);

    expect(Math.abs(blended.points[0].latitude - 0.0005)).toBeLessThan(1e-8);
    expect(blended.points.reduce((distance, point, index) => index === 0
      ? distance
      : distance + getTrackSegmentDistanceMeters(blended.points[index - 1], point), 0)).toBeLessThan(230_000);
    expect(blended.points[1].elevationMeters).toBe(50);
  });

  it("rejects strengths outside the slider range", () => {
    const route = track("Route", [
      { latitude: 0, longitude: 0, elevationMeters: 0 },
      { latitude: 0, longitude: 0.01, elevationMeters: 0 },
    ]);

    expect(() => interpolateTracks(route, route, -1)).toThrow(RangeError);
    expect(() => interpolateTracks(route, route, 101)).toThrow(RangeError);
  });
});