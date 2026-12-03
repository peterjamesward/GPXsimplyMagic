// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, parseGpx } from "../src/gpx";
import {
  defaultTrackSmoothingOptions,
  smoothTrack,
} from "../src/trackSmoothing";
import { createTrackMeshData } from "../src/trackGeometry";

const rideFixtures = Object.entries(import.meta.glob<string>("../rides/*.{gpx,xml}", {
  eager: true,
  query: "?raw",
  import: "default",
})).sort(([first], [second]) => first.localeCompare(second));

describe("offline route proposals for bundled rides", () => {
  it("includes every GPX/XML route fixture", () => {
    expect(rideFixtures.length).toBeGreaterThan(0);
  });

  for (const [path, contents] of rideFixtures) {
    const fileName = path.split("/").at(-1) ?? path;

    it(`keeps an acceptable offline proposal for ${fileName}`, () => {
      const source = parseGpx(contents);
      const sourcePoints = source.points;
      const sourceSnapshot = sourcePoints.map((point) => ({ ...point }));
      const projection = createTrackMeshData(sourcePoints).projection;
      const proposed = smoothTrack(source, defaultTrackSmoothingOptions, { projection });

      expect(proposed.points.length, fileName).toBeGreaterThanOrEqual(2);
      const startDisplacement = getTrackSegmentDistanceMeters(sourcePoints[0], proposed.points[0]);
      const endDisplacement = getTrackSegmentDistanceMeters(sourcePoints.at(-1)!, proposed.points.at(-1)!);
      const startElevationMatches = sourcePoints[0].elevationMeters === null
        ? proposed.points[0].elevationMeters === null
        : proposed.points[0].elevationMeters !== null &&
          Math.abs(proposed.points[0].elevationMeters - sourcePoints[0].elevationMeters) < 0.1;
      const endElevationMatches = sourcePoints.at(-1)!.elevationMeters === null
        ? proposed.points.at(-1)!.elevationMeters === null
        : proposed.points.at(-1)!.elevationMeters !== null &&
          Math.abs(proposed.points.at(-1)!.elevationMeters! - sourcePoints.at(-1)!.elevationMeters!) < 0.1;
      const endpointsRemainInPlace = startDisplacement < 0.01 && endDisplacement < 0.01 &&
        startElevationMatches && endElevationMatches;
      const endpointsCloseSmoothly = getTrackSegmentDistanceMeters(proposed.points[0], proposed.points.at(-1)!) < 0.001 &&
        Math.max(startDisplacement, endDisplacement) <= 10 &&
        (proposed.points[0].elevationMeters === null && proposed.points.at(-1)!.elevationMeters === null ||
          proposed.points[0].elevationMeters !== null && proposed.points.at(-1)!.elevationMeters !== null &&
          Math.abs(proposed.points[0].elevationMeters! - proposed.points.at(-1)!.elevationMeters!) < 0.001);
      expect(endpointsRemainInPlace || endpointsCloseSmoothly, fileName).toBe(true);
      expect(proposed.points.every(({ latitude, longitude, elevationMeters }) =>
        Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
        Number.isFinite(longitude) && Math.abs(longitude) <= 180 &&
        (elevationMeters === null || Number.isFinite(elevationMeters)),
      ), fileName).toBe(true);
      for (let index = 1; index < proposed.points.length; index += 1) {
        expect(getTrackSegmentDistanceMeters(proposed.points[index - 1], proposed.points[index]), fileName)
          .toBeLessThan(10);
      }
      expect(source.points).toBe(sourcePoints);
      expect(sourcePoints).toEqual(sourceSnapshot);
      expect(Object.isFrozen(proposed.points), fileName).toBe(true);
    }, fileName === "Bedoin.xml" ? 15_000 : undefined);
  }
});