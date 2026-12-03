// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type TrackPoint } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackMeshData, type TrackProjection } from "../src/trackGeometry";
import { analyzeRouteFit } from "../src/routeFitDiagnostics";
import hillingdonFixture from "../rides/Hillingdon clockwise.gpx?raw";
import yorkFixture from "../rides/6-york-tri-bend-loop.gpx?raw";
import saCalobraFixture from "../rides/Sa Calobra.gpx?raw";

const metersPerDegree = 111_320;

const makePoints = (coordinates: readonly (readonly [number, number, number])[]): readonly TrackPoint[] =>
  Object.freeze(coordinates.map(([east, north, elevationMeters]) => Object.freeze({
    latitude: north / metersPerDegree,
    longitude: east / metersPerDegree,
    elevationMeters,
  })));

const toScenePoint = (east: number, north: number, projection: TrackProjection) => {
  const longitude = east / metersPerDegree;
  const latitude = north / metersPerDegree;
  return Object.freeze({
    x: (longitude - projection.centerLongitude) * projection.longitudeScale * metersPerDegree * projection.sceneUnitsPerMeter,
    z: (latitude - projection.centerLatitude) * metersPerDegree * projection.sceneUnitsPerMeter,
  });
};

const makeRoad = (
  points: readonly (readonly [number, number])[],
  projection: TrackProjection,
  gradeSeparation: Readonly<{ bridge?: boolean; tunnel?: boolean; layer?: number | null }> = {},
): OpenStreetMapRoad => {
  const scenePoints = Object.freeze(points.map(([east, north]) => toScenePoint(east, north, projection)));
  return Object.freeze({
    points: scenePoints,
    highway: "residential",
    surface: "asphalt",
    bridge: false,
    tunnel: false,
    layer: null,
    ...gradeSeparation,
    bounds: Object.freeze({
      minX: Math.min(...scenePoints.map(({ x }) => x)),
      maxX: Math.max(...scenePoints.map(({ x }) => x)),
      minZ: Math.min(...scenePoints.map(({ z }) => z)),
      maxZ: Math.max(...scenePoints.map(({ z }) => z)),
    }),
  });
};

describe("route fit diagnostics", () => {
  it("reports zero geometric deviation and spacing for an unchanged route", () => {
    const points = makePoints([[0, 0, 10], [10, 0, 11], [20, 0, 12]]);
    const projection = createTrackMeshData(points).projection;

    const diagnostics = analyzeRouteFit(points, points, { projection });

    expect(diagnostics.sourceDeviationRmsMeters).toBeCloseTo(0, 8);
    expect(diagnostics.sourceDeviationMaximumMeters).toBeCloseTo(0, 8);
    expect(diagnostics.candidateDistanceMeters).toBeCloseTo(19.98, 2);
    expect(diagnostics.meanPointSpacingMeters).toBeCloseTo(9.99, 2);
    expect(diagnostics.maximumPointSpacingMeters).toBeCloseTo(9.99, 2);
    expect(diagnostics.minimumTurnRadiusMeters).toBeNull();
    expect(diagnostics.roadCorridorCoveragePercent).toBeNull();
  });

  it("measures geometric deviation from the source independently of point density", () => {
    const source = makePoints([[0, 0, 0], [10, 0, 0], [20, 0, 0]]);
    const candidate = makePoints([[0, 0, 0], [5, 2, 0], [10, 4, 0], [15, 2, 0], [20, 0, 0]]);
    const projection = createTrackMeshData(source).projection;

    const diagnostics = analyzeRouteFit(source, candidate, { projection });

    expect(diagnostics.sourceDeviationMaximumMeters).toBeCloseTo(4, 1);
    expect(diagnostics.sourceDeviationRmsMeters).toBeGreaterThan(1);
    expect(diagnostics.pointCount).toBe(candidate.length);
  });

  it("measures road-corridor coverage and offsets using a reusable road index", () => {
    const source = makePoints([[0, 0, 0], [20, 0, 0]]);
    const candidate = makePoints([[0, 2.5, 0], [20, 2.5, 0]]);
    const projection = createTrackMeshData(source).projection;
    const roads = [makeRoad([[0, 0], [20, 0]], projection)];

    const diagnostics = analyzeRouteFit(source, candidate, {
      projection,
      roads,
      roadHalfWidthMeters: 3,
    });

    expect(diagnostics.roadCorridorCoveragePercent).toBe(100);
    expect(diagnostics.meanRoadCenterlineOffsetMeters).toBeCloseTo(2.5, 4);
    expect(diagnostics.maximumRoadCenterlineOffsetMeters).toBeCloseTo(2.5, 4);
  });

  it("reports turn and grade smoothness measures on the candidate geometry", () => {
    const source = makePoints([[0, 0, 0], [20, 0, 0], [20, 20, 0]]);
    const candidate = makePoints([[0, 0, 0], [10, 0, 1], [20, 0, 3], [20, 10, 8], [20, 20, 9]]);
    const projection = createTrackMeshData(source).projection;

    const diagnostics = analyzeRouteFit(source, candidate, { projection });

    expect(diagnostics.minimumTurnRadiusMeters).not.toBeNull();
    expect(diagnostics.curvatureVariationPerKm).toBeGreaterThan(0);
    expect(diagnostics.meanAbsoluteGradeChangePercent).toBeGreaterThan(0);
    expect(diagnostics.maximumGradeChangePercent).toBeGreaterThan(0);
  });

  it("handles date-line routes and leaves input arrays unchanged", () => {
    const source = Object.freeze([
      Object.freeze({ latitude: 0, longitude: 179.9999, elevationMeters: 10 }),
      Object.freeze({ latitude: 0, longitude: -179.9999, elevationMeters: 10 }),
    ]);
    const candidate = Object.freeze([...source]);
    const projection = createTrackMeshData(source).projection;

    const diagnostics = analyzeRouteFit(source, candidate, { projection });

    expect(diagnostics.candidateDistanceMeters).toBeLessThan(30);
    expect(diagnostics.sourceDeviationMaximumMeters).toBeCloseTo(0, 6);
    expect(source).toEqual(candidate);
    expect(Object.isFrozen(diagnostics)).toBe(true);
  });

  it("reports elevation disagreement where a route revisits the same ground location", () => {
    const points = makePoints([
      [0, 0, 10],
      [20, 0, 10],
      [20, 20, 10],
      [0, 20, 10],
      [0, 0, 13],
    ]);
    const projection = createTrackMeshData(points).projection;

    const diagnostics = analyzeRouteFit(points, points, {
      projection,
      repeatedPassToleranceMeters: 0.5,
      repeatedPassMinimumSeparationMeters: 20,
    });

    expect(diagnostics.maximumRepeatedPassElevationDifferenceMeters).toBeCloseTo(3, 5);
  });

  it("separates a constant elevation offset from residual variation and reports DEM coverage", () => {
    const source = makePoints([[0, 0, 10], [10, 0, 10], [20, 0, 10]]);
    const candidate = makePoints([[0, 0, 12], [10, 0, 12], [20, 0, 12]]);
    const projection = createTrackMeshData(source).projection;

    const diagnostics = analyzeRouteFit(source, candidate, {
      projection,
      elevationAt: () => 10,
    });

    expect(diagnostics.sourceElevationRmsDifferenceMeters).toBeCloseTo(2, 5);
    expect(diagnostics.sourceElevationMaximumDifferenceMeters).toBeCloseTo(2, 5);
    expect(diagnostics.demSampleCoveragePercent).toBe(100);
    expect(diagnostics.medianCandidateDemElevationDifferenceMeters).toBeCloseTo(2, 5);
    expect(diagnostics.demResidualRmsAfterMedianMeters).toBeCloseTo(0, 5);
  });

  it("evaluates a real course without altering its source points", () => {
    const track = parseGpx(hillingdonFixture);
    const originalPoints = track.points;
    const projection = createTrackMeshData(track.points).projection;

    const diagnostics = analyzeRouteFit(track.points, track.points, { projection });

    expect(diagnostics.pointCount).toBe(track.points.length);
    expect(diagnostics.sourceDistanceMeters).toBeGreaterThan(0);
    expect(diagnostics.sourceDeviationMaximumMeters).toBeCloseTo(0, 6);
    expect(diagnostics.roadCorridorCoveragePercent).toBeNull();
    expect(track.points).toBe(originalPoints);
  });

  it("reports low elevation disagreement on York's shared bidirectional segments", () => {
    const track = parseGpx(yorkFixture);
    const projection = createTrackMeshData(track.points).projection;

    const diagnostics = analyzeRouteFit(track.points, track.points, { projection });

    expect(diagnostics.maximumRepeatedPassElevationDifferenceMeters).not.toBeNull();
    expect(diagnostics.maximumRepeatedPassElevationDifferenceMeters).toBeLessThan(0.2);
  });

  it("does not treat Sa Calobra's bridge or tunnel crossing as a route retrace", () => {
    const track = parseGpx(saCalobraFixture);
    const projection = createTrackMeshData(track.points).projection;

    const diagnostics = analyzeRouteFit(track.points, track.points, { projection });

    expect(diagnostics.maximumRepeatedPassElevationDifferenceMeters).toBeNull();
  });

  it.each([
    ["bridge", { bridge: true, layer: 1 }, "grade separated"],
    ["tunnel", { tunnel: true, layer: -1 }, "grade separated"],
    ["different layer", { layer: 1 }, "grade separated"],
    ["ordinary road", {}, "at grade"],
  ] as const)("classifies a route crossing on %s as %s", (_name, gradeSeparation, classification) => {
    const points = makePoints([[-20, 0, 10], [20, 0, 10]]);
    const projection = createTrackMeshData(points).projection;
    const roads = [makeRoad([[0, -20], [0, 20]], projection, gradeSeparation)];

    const diagnostics = analyzeRouteFit(points, points, { projection, roads });

    expect(diagnostics.atGradeRoadCrossingCount).toBe(classification === "at grade" ? 1 : 0);
    expect(diagnostics.gradeSeparatedRoadCrossingCount).toBe(classification === "grade separated" ? 1 : 0);
  });

  it("recognizes when the route itself crosses on a mapped bridge", () => {
    const points = makePoints([[-20, 0, 10], [20, 0, 10]]);
    const projection = createTrackMeshData(points).projection;
    const roads = [
      makeRoad([[-20, 0], [20, 0]], projection, { bridge: true, layer: 1 }),
      makeRoad([[0, -20], [0, 20]], projection),
    ];

    const diagnostics = analyzeRouteFit(points, points, { projection, roads });

    expect(diagnostics.atGradeRoadCrossingCount).toBe(0);
    expect(diagnostics.gradeSeparatedRoadCrossingCount).toBe(1);
  });
});