import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackMeshData } from "../src/trackGeometry";
import {
  alignTrackPointsToRoads,
  applyDemElevations,
  defaultTrackSmoothingOptions,
  enforceMinimumPointSpacing,
  enforceMinimumTurnRadius,
  getObviousAnomalyCount,
  getTrackPointTurnRadiusMeters,
  removeObviousAnomalies,
  removeSmallestAreaPoints,
  smoothTrack,
  smoothTrackGradients,
} from "../src/trackSmoothing";

const createTrack = (points: readonly TrackPoint[]): Track => Object.freeze({
  name: "Smoothing test",
  points: Object.freeze(points.map((point) => Object.freeze(point))),
});

const makePoints = (coordinates: readonly (readonly [number, number])[]): readonly TrackPoint[] =>
  Object.freeze(coordinates.map(([east, north]) => Object.freeze({
    latitude: north / 111_320,
    longitude: east / 111_320,
    elevationMeters: 10,
  })));

const makeRoad = (
  coordinates: readonly (readonly [number, number])[],
  projection: ReturnType<typeof createTrackMeshData>["projection"],
): OpenStreetMapRoad => {
  const points = Object.freeze(coordinates.map(([east, north]) => Object.freeze({
    x: (east / 111_320 - projection.centerLongitude) * projection.longitudeScale * 111_320 * projection.sceneUnitsPerMeter,
    z: (north / 111_320 - projection.centerLatitude) * 111_320 * projection.sceneUnitsPerMeter,
  })));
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

describe("track smoothing", () => {
  it("removes a mapped-road backtrack only after progress resumes past its starting point", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0], [30, 0]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [30, 0]], geometry.projection);

    const corrected = removeObviousAnomalies(points, [road], geometry.projection);

    expect(getObviousAnomalyCount(points, [road], geometry.projection)).toBe(1);
    expect(corrected).toEqual([points[0], points[1], points[3], points[4]]);
    expect(Object.isFrozen(corrected)).toBe(true);
  });

  it("keeps a genuine hairpin when progress continues along one mapped road", () => {
    const points = makePoints([[0, 0], [10, 0], [0, 1], [0, 10]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [10, 0], [10, 1], [0, 1], [0, 10]], geometry.projection);

    expect(getObviousAnomalyCount(points, [road], geometry.projection)).toBe(0);
    expect(removeObviousAnomalies(points, [road], geometry.projection)).toBe(points);
  });

  it("keeps a route that reverses direction and continues back along the same road", () => {
    const points = makePoints([[0, 0], [10, 0], [5, 0], [0, 0], [-10, 0]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[-10, 0], [30, 0]], geometry.projection);

    expect(removeObviousAnomalies(points, [road], geometry.projection)).toBe(points);
  });

  it("does not remove a route excursion when multiple mapped roads are nearby", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0], [30, 0]]);
    const geometry = createTrackMeshData(points);
    const roads = [
      makeRoad([[0, 0], [30, 0]], geometry.projection),
      makeRoad([[0, 2], [30, 2]], geometry.projection),
    ];

    expect(getObviousAnomalyCount(points, roads, geometry.projection)).toBe(0);
    expect(removeObviousAnomalies(points, roads, geometry.projection)).toBe(points);
  });

  it("does not infer anomalies without mapped-road evidence", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0]]);

    expect(getObviousAnomalyCount(points)).toBe(0);
    expect(removeObviousAnomalies(points)).toBe(points);
  });

  it("removes an unmatched excursion that returns to the same position on one road", () => {
    const points = makePoints([[0, 0], [10, 0], [10, 12], [10, 0], [20, 0]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [20, 0]], geometry.projection);

    expect(removeObviousAnomalies(points, [road], geometry.projection)).toEqual([
      points[0], points[1], points[3], points[4],
    ]);
  });

  it("uses 3D triangle area when ranking candidate points", () => {
    const northing = [0, 0];
    for (let index = 1; index < 19; index += 1) {
      const curvature = index === 18 ? 0.1 : index === 1 ? 1 : 3;
      northing.push(2 * northing[index] - northing[index - 1] + curvature);
    }
    const points = northing.map((north, index) => ({
      latitude: north / 111_320,
      longitude: index / 111_320,
      elevationMeters: index === 18 ? 10 : 0,
    }));

    const simplified = removeSmallestAreaPoints(points);
    const removedIndices = points
      .map((_point, index) => index)
      .filter((index) => !simplified.includes(points[index]));

    expect(simplified).toHaveLength(points.length - 1);
    expect(removedIndices).toEqual([1]);
    expect(simplified).toContain(points[18]);
  });

  it("inserts evenly spaced linear points so every segment is shorter than ten metres", () => {
    const metersPerDegree = (2 * Math.PI * 6_371_000) / 360;
    const points = [
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 25 / metersPerDegree, elevationMeters: 35 },
    ];

    const spaced = enforceMinimumPointSpacing(points);

    expect(spaced).toHaveLength(4);
    expect(spaced.map((point) => point.elevationMeters)).toEqual([10, 18.333333333333332, 26.666666666666664, 35]);
    expect(spaced.map((point) => point.longitude)).toEqual([
      points[0].longitude,
      points[0].longitude + (points[1].longitude - points[0].longitude) / 3,
      points[0].longitude + (points[1].longitude - points[0].longitude) * 2 / 3,
      points[1].longitude,
    ]);
    expect(spaced.slice(1).every((point, index) => getTrackSegmentDistanceMeters(spaced[index], point) < 10)).toBe(true);
    expect(Object.isFrozen(spaced)).toBe(true);
    expect(Object.isFrozen(spaced[1])).toBe(true);
    expect(points).toHaveLength(2);
  });

  it("subdivides an exactly ten-metre segment and leaves shorter segments unchanged", () => {
    const metersPerDegree = (2 * Math.PI * 6_371_000) / 360;
    const exactlyTenMeters = [
      { latitude: 0, longitude: 0, elevationMeters: 0 },
      { latitude: 0, longitude: 10 / metersPerDegree, elevationMeters: 10 },
    ];
    const underTenMeters = [
      { latitude: 0, longitude: 0, elevationMeters: 0 },
      { latitude: 0, longitude: 9.9 / metersPerDegree, elevationMeters: 10 },
    ];

    const spacedTen = enforceMinimumPointSpacing(exactlyTenMeters);

    expect(getTrackSegmentDistanceMeters(exactlyTenMeters[0], exactlyTenMeters[1])).toBeCloseTo(10, 10);
    expect(spacedTen).toHaveLength(3);
    expect(getTrackSegmentDistanceMeters(spacedTen[0], spacedTen[1])).toBeCloseTo(5, 6);
    expect(getTrackSegmentDistanceMeters(spacedTen[1], spacedTen[2])).toBeCloseTo(5, 6);
    expect(enforceMinimumPointSpacing(underTenMeters)).toBe(underTenMeters);
  });

  it("keeps interpolated points on the short path across the International Date Line", () => {
    const points = [
      { latitude: 0, longitude: 179.9999, elevationMeters: 0 },
      { latitude: 0, longitude: -179.9999, elevationMeters: 30 },
    ];

    const spaced = enforceMinimumPointSpacing(points);

    expect(spaced).toHaveLength(4);
    expect(Math.abs(spaced[1].longitude)).toBeCloseTo(180, 3);
    expect(spaced.slice(1).every((point, index) => getTrackSegmentDistanceMeters(spaced[index], point) < 10)).toBe(true);
  });

  it("removes anomalies before applying selected elevation and route operations", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
      { latitude: 0, longitude: 9 / 111_320, elevationMeters: 30 },
      { latitude: 0, longitude: 20 / 111_320, elevationMeters: 40 },
    ]);
    const geometry = createTrackMeshData(track.points);
    const road = makeRoad([[0, 0], [20, 0]], geometry.projection);
    const sampledLongitudes: number[] = [];
    const options = Object.freeze({ ...defaultTrackSmoothingOptions, removeAnomalies: true, useDemElevations: true });

    const corrected = smoothTrack(track, options, {
      projection: geometry.projection,
      roads: [road],
      elevationAt: (_latitude, longitude) => {
        sampledLongitudes.push(longitude);
        return 100;
      },
    });

    expect(sampledLongitudes).toHaveLength(3);
    expect(corrected.points).toHaveLength(3);
    expect(corrected.points.every((point) => point.elevationMeters === 100)).toBe(true);
    expect(track.points).toHaveLength(4);
  });

  it("aligns points to the closest road segment within its snap tolerance", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 20 },
      { latitude: 0, longitude: 0.00005, elevationMeters: 20 },
    ]);
    const geometry = createTrackMeshData(track.points);
    const scale = geometry.projection.sceneUnitsPerMeter;
    const road = Object.freeze({
      points: Object.freeze([
        Object.freeze({ x: -20 * scale, z: 5 * scale }),
        Object.freeze({ x: 20 * scale, z: 5 * scale }),
      ]),
      highway: "residential",
      surface: "asphalt",
      bounds: Object.freeze({ minX: -20 * scale, maxX: 20 * scale, minZ: 5 * scale, maxZ: 5 * scale }),
    });

    const aligned = alignTrackPointsToRoads(track.points, [road], geometry.projection);

    expect(aligned[0].latitude).toBeCloseTo(5 / 111_320, 8);
    expect(aligned[1].latitude).toBeCloseTo(5 / 111_320, 8);
    expect(aligned[0].longitude).toBe(track.points[0].longitude);
    expect(Object.isFrozen(aligned)).toBe(true);
  });

  it("leaves points alone when mapped roads are beyond the five-metre snap tolerance", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 20 },
      { latitude: 0, longitude: 0.00005, elevationMeters: 20 },
    ]);
    const geometry = createTrackMeshData(track.points);
    const road = Object.freeze({
      points: Object.freeze([
        Object.freeze({ x: 0, z: 5.1 * geometry.projection.sceneUnitsPerMeter }),
        Object.freeze({ x: 20 * geometry.projection.sceneUnitsPerMeter, z: 5.1 * geometry.projection.sceneUnitsPerMeter }),
      ]),
      highway: "residential",
      surface: null,
      bounds: Object.freeze({
        minX: 0,
        maxX: 20 * geometry.projection.sceneUnitsPerMeter,
        minZ: 5.1 * geometry.projection.sceneUnitsPerMeter,
        maxZ: 5.1 * geometry.projection.sceneUnitsPerMeter,
      }),
    });

    expect(alignTrackPointsToRoads(track.points, [road], geometry.projection)).toEqual(track.points);
  });

  it("substitutes DEM heights and fills missing samples along route distance", () => {
    const points = [0, 10, 20, 30, 40].map((east, index) => ({
      latitude: 0,
      longitude: east / 111_320,
      elevationMeters: 900 + index,
    }));
    const elevations = applyDemElevations(points, (_latitude, longitude) => {
      if (longitude < 0.00005) return 100;
      if (longitude > 0.0003) return 140;
      return null;
    });

    expect(elevations.map((point) => point.elevationMeters)).toEqual([100, 110, 120, 130, 140]);
    expect(Object.isFrozen(elevations)).toBe(true);
  });

  it("keeps GPX elevations across large DEM coverage gaps", () => {
    const points = [0, 250, 500].map((east, index) => ({
      latitude: 0,
      longitude: east / 111_320,
      elevationMeters: 700 + index,
    }));
    const elevations = applyDemElevations(points, (_latitude, longitude) =>
      longitude < 0.00001 ? 100 : longitude > 0.0044 ? 140 : null,
    );

    expect(elevations.map((point) => point.elevationMeters)).toEqual([100, 701, 140]);
  });

  it("rounds a sharp turn with inserted points on a three-metre-radius arc", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 50 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 50 },
      { latitude: 10 / 111_320, longitude: 10 / 111_320, elevationMeters: 50 },
    ]);
    const projection = createTrackMeshData(track.points).projection;
    const smoothed = enforceMinimumTurnRadius(track.points, projection);

    expect(smoothed.length).toBeGreaterThan(track.points.length);
    expect(smoothed.slice(1, -1).every((_point, index) =>
      (getTrackPointTurnRadiusMeters(smoothed, index + 1) ?? 0) >= 3 - 1e-3,
    )).toBe(true);
    expect(smoothed[0]).toEqual(track.points[0]);
    expect(smoothed[smoothed.length - 1]).toEqual(track.points[2]);
  });

  it("spreads a rounded turn across up to one third of each adjoining segment", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 50 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 50 },
      { latitude: 10 / 111_320, longitude: 10 / 111_320, elevationMeters: 50 },
    ]);
    const projection = createTrackMeshData(track.points).projection;
    const smoothed = enforceMinimumTurnRadius(track.points, projection);
    const corner = track.points[1];

    expect(getTrackSegmentDistanceMeters(corner, smoothed[1])).toBeCloseTo(10 / 3, 1);
    expect(getTrackSegmentDistanceMeters(corner, smoothed[smoothed.length - 2])).toBeCloseTo(10 / 3, 1);
    expect(getTrackPointTurnRadiusMeters(smoothed, 2)).toBeCloseTo(10 / 3, 1);
  });

  it("leaves a turn unchanged when one-third of its segments cannot fit the minimum radius", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 50 },
      { latitude: 0, longitude: 8 / 111_320, elevationMeters: 50 },
      { latitude: 8 / 111_320, longitude: 8 / 111_320, elevationMeters: 50 },
    ]);

    expect(enforceMinimumTurnRadius(track.points, createTrackMeshData(track.points).projection)).toBe(track.points);
  });

  it("spreads gradient transitions locally by adding points and preserves distant elevations", () => {
    const points = [0, 10, 20, 30, 40, 50].map((east, index) => ({
      latitude: 0,
      longitude: east / 111_320,
      elevationMeters: [100, 101, 101, 104, 105, 106][index],
    }));
    const smoothed = smoothTrackGradients(points);

    expect(smoothed[0].elevationMeters).toBe(100);
    expect(smoothed.length).toBeGreaterThan(points.length);
    expect(smoothed[smoothed.length - 1].elevationMeters).toBeCloseTo(points[points.length - 1].elevationMeters, 8);
    expect(smoothed.find((point) => Math.abs(point.longitude - points[points.length - 2].longitude) < 1e-10)?.elevationMeters)
      .toBeCloseTo(points[points.length - 2].elevationMeters, 8);
    expect(smoothed.some((point) => point.longitude !== points[0].longitude && point.longitude !== points[1].longitude)).toBe(true);
    expect(Object.isFrozen(smoothed)).toBe(true);
  });

  it("uses up to one third of each adjoining segment for gradient transitions", () => {
    const metersPerDegree = (2 * Math.PI * 6_371_000) / 360;
    const points = [0, 30, 90].map((east, index) => ({
      latitude: 0,
      longitude: east / metersPerDegree,
      elevationMeters: [100, 100, 130][index],
    }));
    const smoothed = smoothTrackGradients(points);

    expect(smoothed.some((point) => Math.abs(point.longitude - 20 / metersPerDegree) < 1e-10)).toBe(true);
    expect(smoothed.some((point) => Math.abs(point.longitude - 40 / metersPerDegree) < 1e-10)).toBe(true);
  });

  it("composes selected operations from immutable source points", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 100 },
      { latitude: 0.00001, longitude: 0.00001, elevationMeters: 110 },
      { latitude: 0.00002, longitude: 0.00002, elevationMeters: 120 },
    ]);
    const projection = createTrackMeshData(track.points).projection;

    expect(smoothTrack(track, defaultTrackSmoothingOptions, { projection })).toBe(track);
    const adjusted = smoothTrack(track, Object.freeze({ ...defaultTrackSmoothingOptions, useDemElevations: true }), {
      projection,
      elevationAt: () => 55,
    });
    expect(adjusted.points.map((point) => point.elevationMeters)).toEqual([55, 55, 55]);
    expect(track.points.map((point) => point.elevationMeters)).toEqual([100, 110, 120]);
  });

  it("smoothly closes a nearby loop whose start and finish travel in the same direction", () => {
    const points = [
      { east: 0, north: 0, elevationMeters: 100 },
      { east: 5, north: 0, elevationMeters: 101 },
      { east: 5, north: 10, elevationMeters: 102 },
      { east: -5, north: 10, elevationMeters: 103 },
      { east: -4.7, north: 0.3, elevationMeters: 102.5 },
      { east: 0, north: 2, elevationMeters: 104 },
    ].map(({ east, north, elevationMeters }) => Object.freeze({
      latitude: north / 111_320,
      longitude: east / 111_320,
      elevationMeters,
    }));
    const track = createTrack(points);
    const projection = createTrackMeshData(track.points).projection;

    const options = Object.freeze({ ...defaultTrackSmoothingOptions, minimumPointSpacing: true });
    const smoothed = smoothTrack(track, options, { projection });
    const start = smoothed.points[0];
    const finish = smoothed.points.at(-1)!;
    const startTangent = {
      x: (smoothed.points[1].longitude - start.longitude) * Math.cos(start.latitude * Math.PI / 180),
      z: smoothed.points[1].latitude - start.latitude,
    };
    const finishTangent = {
      x: (finish.longitude - smoothed.points.at(-2)!.longitude) * Math.cos(finish.latitude * Math.PI / 180),
      z: finish.latitude - smoothed.points.at(-2)!.latitude,
    };

    expect(getTrackSegmentDistanceMeters(start, finish)).toBeLessThan(1e-6);
    expect(start.elevationMeters).toBe(finish.elevationMeters);
    expect((startTangent.x * finishTangent.x + startTangent.z * finishTangent.z) /
      (Math.hypot(startTangent.x, startTangent.z) * Math.hypot(finishTangent.x, finishTangent.z)))
      .toBeGreaterThan(0.999);
    const startGradient = (smoothed.points[1].elevationMeters - start.elevationMeters) /
      getTrackSegmentDistanceMeters(start, smoothed.points[1]);
    const finishGradient = (finish.elevationMeters - smoothed.points.at(-2)!.elevationMeters) /
      getTrackSegmentDistanceMeters(smoothed.points.at(-2)!, finish);
    expect(Math.abs(startGradient - finishGradient)).toBeLessThan(0.02);
    expect(smoothed.points).not.toBe(track.points);
    expect(Object.isFrozen(smoothed.points)).toBe(true);
  });

  it("leaves open routes and loops with opposing end directions unchanged", () => {
    const open = createTrack(makePoints([[0, 0], [10, 0], [20, 0], [30, 0]]));
    const opposing = createTrack(makePoints([[0, 0], [10, 0], [0, 1]]));
    const options = Object.freeze({ ...defaultTrackSmoothingOptions, minimumPointSpacing: true });

    expect(smoothTrack(open, options, {
      projection: createTrackMeshData(open.points).projection,
    }).points.at(-1)).toEqual(open.points.at(-1));
    expect(smoothTrack(opposing, options, {
      projection: createTrackMeshData(opposing.points).projection,
    }).points.at(-1)).toEqual(opposing.points.at(-1));
  });

  it("applies the spiral fit after earlier route corrections", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 30 / 111_320, elevationMeters: 20 },
      { latitude: 30 / 111_320, longitude: 30 / 111_320, elevationMeters: 30 },
    ]);
    const projection = createTrackMeshData(track.points).projection;
    const options = Object.freeze({
      ...defaultTrackSmoothingOptions,
      fitStraightsAndSpirals: true,
    });

    const fitted = smoothTrack(track, options, { projection }, {
      maximumTranslationMeters: 5,
      minimumRadiusMeters: 3,
    });

    expect(fitted.points.length).toBeGreaterThan(track.points.length);
    expect(fitted.points[0]).toEqual(track.points[0]);
    expect(fitted.points.at(-1)).toEqual(track.points.at(-1));
    expect(fitted.points.slice(1, -1).every((_point, index) =>
      (getTrackPointTurnRadiusMeters(fitted.points, index + 1) ?? 0) >= 3 - 0.05,
    )).toBe(true);
    expect(Object.isFrozen(fitted.points)).toBe(true);
  });

  it("applies minimum spacing after shape-preserving pruning", () => {
    const points = Array.from({ length: 21 }, (_point, index) => ({
      latitude: 0,
      longitude: (index * 10) / 111_320,
      elevationMeters: 10,
    }));
    const track = createTrack(points);
    const options = Object.freeze({
      ...defaultTrackSmoothingOptions,
      simplifyByTriangleArea: true,
      minimumPointSpacing: true,
    });
    const projection = createTrackMeshData(track.points).projection;
    const pruned = removeSmallestAreaPoints(track.points);

    const smoothed = smoothTrack(track, options, { projection });

    expect(smoothed.points).toEqual(enforceMinimumPointSpacing(pruned));
    expect(smoothed.points.slice(1).every((point, index) => getTrackSegmentDistanceMeters(smoothed.points[index], point) < 10)).toBe(true);
    expect(track.points).toHaveLength(21);
  });

  it("reuses an anchor projection so changed route points remain in the same scene frame", () => {
    const original = createTrackMeshData([
      { latitude: 51, longitude: 0, elevationMeters: 10 },
      { latitude: 51.001, longitude: 0.001, elevationMeters: 20 },
    ]);
    const moved = createTrackMeshData([
      { latitude: 51.0001, longitude: 0.0001, elevationMeters: 10 },
      { latitude: 51.0011, longitude: 0.0011, elevationMeters: 20 },
    ], original.projection);

    expect(moved.projection).toBe(original.projection);
    const longitudeDelta = ((0.0001 - original.projection.centerLongitude + 540) % 360) - 180;
    expect(moved.routePoints[0].x).toBeCloseTo(longitudeDelta * original.projection.longitudeScale * 111_320 * original.projection.sceneUnitsPerMeter, 8);
  });
});