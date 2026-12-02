import { describe, expect, it } from "vitest";
import { interpolateTrackPoints } from "../src/trackInterpolation";
import type { TrackPoint } from "../src/gpx";

const point = (latitude: number, longitude: number, elevationMeters = 0): TrackPoint => Object.freeze({
  latitude,
  longitude,
  elevationMeters,
});

describe("parametric track interpolation", () => {
  it("returns the original tracks exactly at the two extremes", () => {
    const baseline = Object.freeze([point(51, 0), point(51, 0.001)]);
    const proposed = Object.freeze([point(51.0001, 0), point(51.0001, 0.001)]);

    expect(interpolateTrackPoints(baseline, proposed, 0)).toBe(baseline);
    expect(interpolateTrackPoints(baseline, proposed, 1)).toBe(proposed);
    expect(interpolateTrackPoints(baseline, proposed, -1)).toBe(baseline);
    expect(interpolateTrackPoints(baseline, proposed, 2)).toBe(proposed);
  });

  it("blends horizontal position and elevation at the requested percentage", () => {
    const baseline = Object.freeze([point(51, 0, 100), point(51, 0.001, 110)]);
    const proposed = Object.freeze([point(51.0001, 0, 120), point(51.0001, 0.001, 130)]);

    const halfway = interpolateTrackPoints(baseline, proposed, 0.5);

    expect(halfway[0].latitude).toBeCloseTo(51.00005, 8);
    expect(halfway[0].elevationMeters).toBe(110);
    expect(halfway.at(-1)?.latitude).toBeCloseTo(51.00005, 8);
    expect(halfway.at(-1)?.elevationMeters).toBe(120);
    expect(Object.isFrozen(halfway)).toBe(true);
    expect(halfway.every(Object.isFrozen)).toBe(true);
  });

  it("keeps vertices from both point densities and takes the short path across the date line", () => {
    const baseline = Object.freeze([point(0, 179.999), point(0, -179.999)]);
    const proposed = Object.freeze([point(0.001, 179.999), point(0.001, 180), point(0.001, -179.999)]);

    const halfway = interpolateTrackPoints(baseline, proposed, 0.5);

    expect(halfway).toHaveLength(3);
    expect(halfway[1].latitude).toBeCloseTo(0.0005, 8);
    expect(Math.abs(halfway[1].longitude)).toBeCloseTo(180, 6);
  });
});