import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "../src/gpx";
import { createTrackMeshData } from "../src/trackGeometry";
import {
  alignTrackPointsToRoads,
  alignTrackPointsToContinuousRoads,
  applyTrackSectionCorrection,
  applyTrackSectionCorrections,
  applyDemElevations,
  defaultTrackSmoothingOptions,
  createRoadSpatialIndex,
  createTrackSectionCorrectionProcessor,
  enforceMinimumPointSpacing,
  enforceMinimumTurnRadius,
  getObviousAnomalyCount,
  getTrackPointTurnRadiusMeters,
  smoothHairpinTrack,
  removeObviousAnomalies,
  removeSmallestAreaPoints,
  smoothTrack,
  smoothTrackGradients,
} from "../src/trackSmoothing";

const createTrack = (points: readonly TrackPoint[]): Track => Object.freeze({
  name: "Smoothing test",
  points: Object.freeze(points.map((point) => Object.freeze(point))),
});

const makeRoad = (
  points: readonly Readonly<{ x: number; z: number }>[],
) => Object.freeze({
  points: Object.freeze([...points]),
  highway: "residential",
  surface: "asphalt",
  bridge: false,
  tunnel: false,
  bounds: Object.freeze(points.reduce((bounds, point) => ({
    minX: Math.min(bounds.minX, point.x),
    maxX: Math.max(bounds.maxX, point.x),
    minZ: Math.min(bounds.minZ, point.z),
    maxZ: Math.max(bounds.maxZ, point.z),
  }), {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  })),
});

const createHairpinTrack = (): Track => {
  const positions: { x: number; z: number }[] = [];
  const append = (x: number, z: number): void => {
    const previous = positions.at(-1);
    if (previous === undefined || Math.hypot(previous.x - x, previous.z - z) > 1e-6) positions.push({ x, z });
  };
  for (let z = 0; z <= 60; z += 15) append(0, z);
  for (let index = 1; index <= 8; index += 1) {
    const angle = Math.PI - (index * Math.PI) / 8;
    append(8 + 8 * Math.cos(angle), 60 + 8 * Math.sin(angle));
  }
  for (let z = 45; z >= 0; z -= 15) append(16, z);
  for (let index = 1; index <= 8; index += 1) {
    const angle = Math.PI + (index * Math.PI) / 8;
    append(24 + 8 * Math.cos(angle), 8 * Math.sin(angle));
  }
  for (let z = 15; z <= 60; z += 15) append(32, z);

  let distanceMeters = 0;
  return createTrack(positions.map((point, index) => {
    const previous = positions[index - 1];
    if (previous !== undefined) distanceMeters += Math.hypot(point.x - previous.x, point.z - previous.z);
    return {
      latitude: point.z / 111_320,
      longitude: -point.x / 111_320,
      elevationMeters: 100 + distanceMeters * 0.05,
    };
  }));
};

describe("track smoothing", () => {
  it("applies section corrections locally while preserving its boundary points", () => {
    const track = createTrack(Array.from({ length: 120 }, (_value, index) => ({
      latitude: 51,
      longitude: index * 0.00005,
      elevationMeters: Math.sin(index / 5),
    })));
    const geometry = createTrackMeshData(track.points);
    const correction = Object.freeze({
      id: "0-500:simplifyByTriangleArea",
      option: "simplifyByTriangleArea" as const,
      sectionStartMeters: 0,
      sectionEndMeters: geometry.routePoints.at(-1)!.distanceMeters,
      strengthPercent: 100,
    });
    const corrected = applyTrackSectionCorrection(track, correction, { projection: geometry.projection });

    expect(corrected.points.length).toBeLessThan(track.points.length);
    expect(corrected.points[0]).toBe(track.points[0]);
    expect(corrected.points.at(-1)).toBe(track.points.at(-1));
    expect(track.points).toHaveLength(120);
    expect(applyTrackSectionCorrections(track, [], { projection: geometry.projection })).toBe(track);
  });

  it("blends a local section between its baseline and full proposed correction", () => {
    const track = createTrack(Array.from({ length: 60 }, (_value, index) => ({
      latitude: 51 + Math.sin(index / 4) * 0.00001,
      longitude: index * 0.00005,
      elevationMeters: index < 30 ? 100 : 100 + (index - 30) * 0.2,
    })));
    const geometry = createTrackMeshData(track.points);
    const correction = Object.freeze({
      id: "local:smoothGradient",
      option: "smoothGradient" as const,
      sectionStartMeters: 0,
      sectionEndMeters: geometry.routePoints.at(-1)!.distanceMeters,
      strengthPercent: 100,
    });
    const baselineCorrection = Object.freeze({ ...correction, strengthPercent: 0 });
    const halfCorrection = Object.freeze({ ...correction, strengthPercent: 50 });
    const full = applyTrackSectionCorrection(track, correction, { projection: geometry.projection });
    const baseline = applyTrackSectionCorrection(track, baselineCorrection, { projection: geometry.projection });
    const half = applyTrackSectionCorrection(track, halfCorrection, { projection: geometry.projection });

    expect(baseline).toBe(track);
    expect(full).not.toBe(track);
    expect(half).not.toEqual(track);
    expect(half).not.toEqual(full);
    expect(half.points[0]).toEqual(track.points[0]);
    expect(half.points.at(-1)).toEqual(track.points.at(-1));
    expect(Object.isFrozen(half.points)).toBe(true);
  });

  it("reuses the full-strength proposal while the requested blend changes", () => {
    const track = createTrack(Array.from({ length: 60 }, (_value, index) => ({
      latitude: 51 + Math.sin(index / 4) * 0.00001,
      longitude: index * 0.00005,
      elevationMeters: index < 30 ? 100 : 100 + (index - 30) * 0.2,
    })));
    const geometry = createTrackMeshData(track.points);
    const correction = Object.freeze({
      id: "local:smoothGradient",
      option: "smoothGradient" as const,
      sectionStartMeters: 0,
      sectionEndMeters: geometry.routePoints.at(-1)!.distanceMeters,
      strengthPercent: 50,
    });
    const process = createTrackSectionCorrectionProcessor();
    const context = { projection: geometry.projection };

    const first = process(track, [correction], context);
    const changed = process(track, [Object.freeze({ ...correction, strengthPercent: 75 })], context);
    const repeated = process(track, [correction], context);

    expect(first).not.toBe(changed);
    expect(repeated).toBe(first);
  });
  it("removes a point with a direction change over 120 degrees and rechecks the new join", () => {
    const points = [
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
      { latitude: 0, longitude: 0, elevationMeters: 30 },
      { latitude: 10 / 111_320, longitude: -10 / 111_320, elevationMeters: 40 },
    ];

    const corrected = removeObviousAnomalies(points);

    expect(getObviousAnomalyCount(points)).toBe(1);
    expect(corrected).toEqual([points[0], points[2], points[3]]);
    expect(Object.isFrozen(corrected)).toBe(true);
  });

  it("leaves routes without sharp reversals unchanged", () => {
    const points = [
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
      { latitude: 10 / 111_320, longitude: 10 / 111_320, elevationMeters: 30 },
    ];

    expect(getObviousAnomalyCount(points)).toBe(0);
    expect(removeObviousAnomalies(points)).toBe(points);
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

  it("keeps turns at 120 degrees and removes turns just beyond the threshold", () => {
    const createTurn = (degrees: number): readonly TrackPoint[] => {
      const radians = (degrees * Math.PI) / 180;
      return [
        { latitude: 0, longitude: 0, elevationMeters: 10 },
        { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
        {
          latitude: (Math.sin(radians) * 10) / 111_320,
          longitude: (10 + Math.cos(radians) * 10) / 111_320,
          elevationMeters: 30,
        },
      ];
    };

    expect(getObviousAnomalyCount(createTurn(120))).toBe(0);
    expect(getObviousAnomalyCount(createTurn(120.1))).toBe(1);
  });

  it("removes anomalies before applying selected elevation and route operations", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
      { latitude: 0, longitude: 0, elevationMeters: 30 },
      { latitude: 10 / 111_320, longitude: -10 / 111_320, elevationMeters: 40 },
    ]);
    const sampledLongitudes: number[] = [];
    const options = Object.freeze({ ...defaultTrackSmoothingOptions, removeAnomalies: true, useDemElevations: true });

    const corrected = smoothTrack(track, options, {
      projection: createTrackMeshData(track.points).projection,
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
      bridge: false,
      tunnel: false,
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
      bridge: false,
      tunnel: false,
      bounds: Object.freeze({
        minX: 0,
        maxX: 20 * geometry.projection.sceneUnitsPerMeter,
        minZ: 5.1 * geometry.projection.sceneUnitsPerMeter,
        maxZ: 5.1 * geometry.projection.sceneUnitsPerMeter,
      }),
    });

    expect(alignTrackPointsToRoads(track.points, [road], geometry.projection)).toEqual(track.points);
  });

  it("keeps a continuous road choice when nearby parallel roads alternate as the nearest match", () => {
    const track = createTrack([0, 10, 20, 30].map((east, index) => ({
      latitude: (index % 2 === 0 ? 0.1 : -0.1) / 111_320,
      longitude: -east / 111_320,
      elevationMeters: 20,
    })));
    const geometry = createTrackMeshData(track.points);
    const first = geometry.routePoints[0];
    const last = geometry.routePoints.at(-1)!;
    const scale = geometry.projection.sceneUnitsPerMeter;
    const roads = [1, -1].map((offset) => makeRoad([
      Object.freeze({ x: first.x - 10 * scale, z: first.z + offset * scale }),
      Object.freeze({ x: last.x + 10 * scale, z: last.z + offset * scale }),
    ]));

    const result = alignTrackPointsToContinuousRoads(track.points, roads, geometry.projection);
    const alignedNorthings = result.points.map((point) =>
      (point.latitude - geometry.projection.centerLatitude) * 111_320,
    );
    const originalNorthings = track.points.map((point) =>
      (point.latitude - geometry.projection.centerLatitude) * 111_320,
    );
    const roadOffsets = alignedNorthings.map((northing, index) => northing - originalNorthings[index]);

    expect(result.matchedPointCount).toBe(track.points.length);
    expect(roadOffsets.every((offset) => Math.sign(offset) === Math.sign(roadOffsets[0]))).toBe(true);
    expect(Math.max(...roadOffsets) - Math.min(...roadOffsets)).toBeLessThan(0.3);
  });

  it("densifies, centre-aligns and gently fits a hairpin within the mapped line corridor", () => {
    const track = createHairpinTrack();
    const geometry = createTrackMeshData(track.points);
    const road = makeRoad(geometry.routePoints);
    const smoothed = smoothHairpinTrack(track.points, { projection: geometry.projection, roads: [road] });
    const roadIndex = createRoadSpatialIndex([road], geometry.projection);

    expect(smoothed.length).toBeGreaterThan(track.points.length);
    expect(smoothed[0]).toEqual(track.points[0]);
    expect(smoothed.at(-1)).toEqual(track.points.at(-1));
    expect(smoothed.every((point) => {
      const localX = (point.longitude - geometry.projection.centerLongitude) *
        geometry.projection.longitudeScale * 111_320;
      const localZ = (point.latitude - geometry.projection.centerLatitude) * 111_320;
      const nearestRoad = roadIndex.nearest({ x: localX, z: localZ }, 3);
      return nearestRoad !== null && nearestRoad.distanceMeters <= 2.1;
    })).toBe(true);
    const finiteRadii = smoothed.slice(1, -1)
      .map((_point, index) => getTrackPointTurnRadiusMeters(smoothed, index + 1) ?? Number.POSITIVE_INFINITY)
      .filter(Number.isFinite);
    expect(Math.min(...finiteRadii)).toBeGreaterThanOrEqual(2.8);
    expect(Object.isFrozen(smoothed)).toBe(true);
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