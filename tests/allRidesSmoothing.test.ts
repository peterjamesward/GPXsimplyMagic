// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, parseGpx, type Track } from "../src/gpx";
import { analyzeRouteFit } from "../src/routeFitDiagnostics";
import {
  automaticTrackSmoothingOptions,
  smoothTrack,
  type TrackSmoothingOptions,
} from "../src/trackSmoothing";
import { defaultSpiralFitParameters, SpiralFitError } from "../src/trackSpiralFit";
import { createTrackMeshData } from "../src/trackGeometry";

const rideFixtures = Object.entries(import.meta.glob<string>("../rides/*.{gpx,xml}", {
  eager: true,
  query: "?raw",
  import: "default",
})).sort(([first], [second]) => first.localeCompare(second));

describe("offline automatic route proposals for bundled rides", () => {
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
      let options: TrackSmoothingOptions = automaticTrackSmoothingOptions;
      let proposed: Track;

      try {
        proposed = smoothTrack(source, options, { projection }, defaultSpiralFitParameters);
      } catch (error) {
        if (!(error instanceof SpiralFitError)) throw error;
        options = Object.freeze({ ...options, fitStraightsAndSpirals: false });
        proposed = smoothTrack(source, options, { projection }, defaultSpiralFitParameters);
      }

      const diagnostics = analyzeRouteFit(sourcePoints, proposed.points, {
        projection,
        sampleSpacingMeters: 10,
      });
      if (diagnostics.lengthChangePercent === null) {
        throw new Error(`${fileName} has no measurable route length`);
      }

      expect(proposed.points.length, fileName).toBeGreaterThanOrEqual(2);
      const startDisplacement = getTrackSegmentDistanceMeters(sourcePoints[0], proposed.points[0]);
      const endDisplacement = getTrackSegmentDistanceMeters(sourcePoints.at(-1)!, proposed.points.at(-1)!);
      const endpointsRemainInPlace = startDisplacement < 0.01 && endDisplacement < 0.01 &&
        Math.abs(proposed.points[0].elevationMeters - sourcePoints[0].elevationMeters) < 0.1 &&
        Math.abs(proposed.points.at(-1)!.elevationMeters - sourcePoints.at(-1)!.elevationMeters) < 0.1;
      const endpointsCloseSmoothly = getTrackSegmentDistanceMeters(proposed.points[0], proposed.points.at(-1)!) < 0.001 &&
        Math.max(startDisplacement, endDisplacement) <= 10 &&
        Math.abs(proposed.points[0].elevationMeters - proposed.points.at(-1)!.elevationMeters) < 0.001;
      expect(endpointsRemainInPlace || endpointsCloseSmoothly, fileName).toBe(true);
      expect(proposed.points.every(({ latitude, longitude, elevationMeters }) =>
        Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
        Number.isFinite(longitude) && Math.abs(longitude) <= 180 &&
        Number.isFinite(elevationMeters),
      ), fileName).toBe(true);
      expect(diagnostics.maximumPointSpacingMeters, fileName).toBeLessThan(10);
      expect(Number.isFinite(diagnostics.sourceDeviationMaximumMeters), fileName).toBe(true);
      expect(diagnostics.sourceDeviationMaximumMeters, `${fileName} must stay within the 10 m route-deviation limit`)
        .toBeLessThan(10);
      expect(Number.isFinite(diagnostics.lengthChangePercent), fileName).toBe(true);
      expect(Math.abs(diagnostics.lengthChangePercent), fileName).toBeLessThan(1);
      expect(source.points).toBe(sourcePoints);
      expect(sourcePoints).toEqual(sourceSnapshot);
      expect(Object.isFrozen(proposed.points), fileName).toBe(true);
    }, fileName === "Bedoin.xml" ? 15_000 : undefined);
  }
});