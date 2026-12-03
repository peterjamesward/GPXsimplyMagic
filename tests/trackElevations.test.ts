import { describe, expect, it } from "vitest";
import type { TrackPoint } from "../src/gpx";
import { getDisplayTrackElevations, resolveMissingTrackElevations } from "../src/trackElevations";
import { createTrackMeshData } from "../src/trackGeometry";

const points: readonly TrackPoint[] = Object.freeze([
  Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 100 }),
  Object.freeze({ latitude: 0, longitude: 0.001, elevationMeters: null }),
  Object.freeze({ latitude: 0, longitude: 0.002, elevationMeters: 200 }),
]);

describe("track elevation provenance", () => {
  it("interpolates missing samples by travelled distance without mutating input", () => {
    const resolved = resolveMissingTrackElevations(points);

    expect(resolved.map((point) => point.elevationMeters)).toEqual([100, 150, 200]);
    expect(points[1].elevationMeters).toBeNull();
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it("prefers a valid DEM sample for a missing GPX elevation", () => {
    const resolved = resolveMissingTrackElevations(points, (latitude, longitude) =>
      latitude === 0 && longitude === points[1].longitude ? 123 : null);

    expect(resolved[1].elevationMeters).toBe(123);
  });

  it("keeps elevation unknown when neither GPX nor DEM provides a value", () => {
    const missing = points.map((point) => Object.freeze({ ...point, elevationMeters: null }));

    expect(resolveMissingTrackElevations(missing)).toBe(missing);
    expect(getDisplayTrackElevations(missing)).toEqual([0, 0, 0]);
    expect(createTrackMeshData(missing).routePoints.every((point) => !point.elevationKnown)).toBe(true);
  });

  it("does not report a gradient across an unknown source elevation", () => {
    const missing = [points[0], points[1], points[2]];
    const geometry = createTrackMeshData(missing);

    expect(geometry.routePoints[0].elevationKnown).toBe(true);
    expect(geometry.routePoints[0].gradientPercent).toBeNull();
    expect(geometry.routePoints[1].elevationKnown).toBe(false);
    expect(geometry.routePoints[1].gradientPercent).toBeNull();
  });
});