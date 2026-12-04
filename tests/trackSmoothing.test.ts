import { describe, expect, it } from "vitest";
import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackMeshData } from "../src/trackGeometry";
import {
  alignTrackPointsToRoads,
  applyDemElevations,
  createTrackProposal,
  defaultTrackSmoothingOptions,
  getMappedRoadReversalDistances,
  removeObviousAnomalies,
  removeSmallestAreaPoints,
  smoothTrack,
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
  it("returns immutable named outputs for each inspectable proposal stage", () => {
    const track = createTrack(makePoints([[0, 0], [10, 0], [20, 5], [30, 10]]));
    const proposal = createTrackProposal(track, defaultTrackSmoothingOptions, {
      projection: createTrackMeshData(track.points).projection,
    });

    expect(proposal.stages.map(({ id }) => id)).toEqual([
      "preparation", "passages", "spirals", "output",
    ]);
    expect(proposal.stages[0].track.points.length).toBeLessThanOrEqual(track.points.length);
    expect(proposal.stages[2].track.points.length).toBeGreaterThan(0);
    expect(proposal.stages[2].summary).toContain("Point spacing is refined automatically");
    expect(proposal.stages[2].summary).not.toContain("curve-to-chord");
    expect(proposal.stages[3].track).toBe(proposal.track);
    expect(proposal.stages[3].summary).toContain("elevation spline");
    expect(Object.isFrozen(proposal.stages)).toBe(true);
    expect(proposal.stages.every(({ track: stageTrack }) => Object.isFrozen(stageTrack.points))).toBe(true);
  });

  it("keeps missing elevations unknown in every stage when no DEM sample is available", () => {
    const points = makePoints([[0, 0], [10, 0], [20, 5], [30, 10]])
      .map((point) => Object.freeze({ ...point, elevationMeters: null }));
    const track = createTrack(points);
    const proposal = createTrackProposal(track, defaultTrackSmoothingOptions, {
      projection: createTrackMeshData(track.points).projection,
    });

    expect(proposal.stages.every(({ track: stageTrack }) =>
      stageTrack.points.every((point) => point.elevationMeters === null),
    )).toBe(true);
  });

  it("removes a mapped-road backtrack only after progress resumes past its starting point", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0], [30, 0]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [30, 0]], geometry.projection);

    const corrected = removeObviousAnomalies(points, [road], geometry.projection);

    expect(getMappedRoadReversalDistances(points, [road], geometry.projection)).toEqual([expect.closeTo(10, 0)]);
    expect(corrected).toEqual([points[0], points[1], points[3], points[4]]);
    expect(Object.isFrozen(corrected)).toBe(true);
  });

  it("keeps a genuine hairpin when progress continues along one mapped road", () => {
    const points = makePoints([[0, 0], [10, 0], [0, 1], [0, 10]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [10, 0], [10, 1], [0, 1], [0, 10]], geometry.projection);

    expect(getMappedRoadReversalDistances(points, [road], geometry.projection)).toEqual([]);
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

    expect(getMappedRoadReversalDistances(points, roads, geometry.projection)).toEqual([]);
    expect(removeObviousAnomalies(points, roads, geometry.projection)).toBe(points);
  });

  it("does not infer anomalies without mapped-road evidence", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0]]);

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


  it("caps one-pass pruning at twenty percent and skips adjacent points", () => {
    const points = Array.from({ length: 101 }, (_point, index) => Object.freeze({
      latitude: 0,
      longitude: index / 111_320,
      elevationMeters: 10,
    }));

    const pruned = removeSmallestAreaPoints(points);
    const distance = getTrackSegmentDistanceMeters(points[0], points.at(-1)!);

    expect(pruned).toHaveLength(81);
    expect(getTrackSegmentDistanceMeters(pruned[0], pruned.at(-1)!) / (pruned.length - 1)).toBeLessThanOrEqual(5);
    expect(distance).toBeCloseTo(99.9, 0);
    expect(pruned[0]).toBe(points[0]);
    expect(pruned.at(-1)).toBe(points.at(-1));
    const removedIndices = points.map((_point, index) => index).filter((index) => !pruned.includes(points[index]));
    expect(removedIndices.every((index, position) => position === 0 || index - removedIndices[position - 1] > 1)).toBe(true);
  });

  it("respects both the removal percentage and five-metre density target", () => {
    const points = Array.from({ length: 31 }, (_point, index) => Object.freeze({
      latitude: 0,
      longitude: (index * 100 / 30) / 111_320,
      elevationMeters: 10,
    }));

    const pruned = removeSmallestAreaPoints(points);

    expect(pruned).toHaveLength(25);
    expect(getTrackSegmentDistanceMeters(pruned[0], pruned.at(-1)!) / (pruned.length - 1)).toBeLessThanOrEqual(5);
  });

  it("uses the configured cleanup percentage as a one-pass removal ceiling", () => {
    const points = Array.from({ length: 101 }, (_point, index) => Object.freeze({
      latitude: 0,
      longitude: index / 111_320,
      elevationMeters: 10,
    }));

    expect(removeSmallestAreaPoints(points, 0)).toHaveLength(101);
    expect(removeSmallestAreaPoints(points, 5)).toHaveLength(96);
    expect(removeSmallestAreaPoints(points, 20)).toHaveLength(81);
    expect(removeSmallestAreaPoints(points, 25)).toHaveLength(81);
  });

  it("reports mapped-road reversal locations by distance along the original route", () => {
    const points = makePoints([[0, 0], [10, 0], [9, 0], [20, 0], [30, 0]]);
    const geometry = createTrackMeshData(points);
    const road = makeRoad([[0, 0], [30, 0]], geometry.projection);

    expect(getMappedRoadReversalDistances(points, [road], geometry.projection)[0]).toBeCloseTo(10, 0);
  });


  it("removes mapped-road reversals before optional DEM elevation replacement", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 20 },
      { latitude: 0, longitude: 9 / 111_320, elevationMeters: 30 },
      { latitude: 0, longitude: 20 / 111_320, elevationMeters: 40 },
    ]);
    const geometry = createTrackMeshData(track.points);
    const road = makeRoad([[0, 0], [20, 0]], geometry.projection);
    const sampledLongitudes: number[] = [];
    const options = Object.freeze({ ...defaultTrackSmoothingOptions, elevationSource: "lidar" as const });

    const proposal = createTrackProposal(track, options, {
      projection: geometry.projection,
      roads: [road],
      elevationAt: (_latitude, longitude) => {
        sampledLongitudes.push(longitude);
        return 100;
      },
    });

    expect(proposal.reversalDistancesMeters).toHaveLength(1);
    expect(proposal.reversalDistancesMeters[0]).toBeCloseTo(10, 0);
    expect(sampledLongitudes.length).toBeGreaterThan(2);
    expect(proposal.track.points.every((point) => point.elevationMeters === 100)).toBe(true);
    expect(track.points).toHaveLength(4);
  });

  it("fits sampled points inside a mapped six-metre road corridor", () => {
    const track = createTrack(makePoints([[0, 0], [10, 4], [20, 0], [30, 4], [40, 0]]));
    const geometry = createTrackMeshData(track.points);
    const road = makeRoad([[0, 0], [40, 0]], geometry.projection);
    const proposed = smoothTrack(track, Object.freeze({ ...defaultTrackSmoothingOptions, alignToRoads: true }), {
      projection: geometry.projection,
      roads: [road],
    });

    expect(proposed.points.every((point) =>
      Math.abs(point.latitude * 111_320) <= 3.01,
    )).toBe(true);
  });

  it("fits nearby points to the selected traffic-side lane only when road guidance is requested", () => {
    const track = createTrack(makePoints([[0, 5], [10, 5], [20, 5], [30, 5]]));
    const geometry = createTrackMeshData(track.points);
    const roads = [makeRoad([[0, 0], [30, 0]], geometry.projection)];
    const context = { projection: geometry.projection, roads, drivingSide: "right" as const };

    const unchanged = createTrackProposal(track, defaultTrackSmoothingOptions, context).track;
    const roadAlignedOptions = Object.freeze({ ...defaultTrackSmoothingOptions, alignToRoads: true });
    const snapped = createTrackProposal(track, roadAlignedOptions, context).track;
    const leftAligned = createTrackProposal(track, Object.freeze({ ...roadAlignedOptions, laneAlignment: "left" as const }), context).track;
    const centreAligned = createTrackProposal(track, Object.freeze({ ...roadAlignedOptions, laneAlignment: "centre" as const }), context).track;
    const directSnap = alignTrackPointsToRoads(track.points, roads, geometry.projection);
    const tooFar = makePoints([[0, 5.1], [10, 5.1]]);

    expect(defaultTrackSmoothingOptions.alignToRoads).toBe(false);
    expect(unchanged.points.every((point) => Math.abs(point.latitude * 111_320) > 1)).toBe(true);
    expect(snapped.points[0].latitude * 111_320).toBeCloseTo(0, 1);
    expect(snapped.points.slice(1, -1).every((point) => Math.abs(point.latitude * 111_320 + 1.5) < 0.2)).toBe(true);
    expect(leftAligned.points.slice(1, -1).every((point) => Math.abs(point.latitude * 111_320 - 1.5) < 0.2)).toBe(true);
    expect(centreAligned.points.slice(1, -1).every((point) => Math.abs(point.latitude * 111_320) < 0.2)).toBe(true);
    expect(snapped.points.at(-1)!.latitude * 111_320).toBeCloseTo(0, 1);
    expect(directSnap.map((point) => point.elevationMeters)).toEqual(track.points.map((point) => point.elevationMeters));
    expect(alignTrackPointsToRoads(tooFar, roads, geometry.projection)).toBe(tooFar);
    expect(Object.isFrozen(directSnap)).toBe(true);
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


  it("runs Euler fitting by default and applies DEM heights only when selected", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 100 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 110 },
      { latitude: 10 / 111_320, longitude: 10 / 111_320, elevationMeters: 120 },
    ]);
    const projection = createTrackMeshData(track.points).projection;

    const fitted = smoothTrack(track, defaultTrackSmoothingOptions, { projection });
    expect(fitted.points.length).toBeGreaterThan(track.points.length);
    expect(fitted.points[0]).toEqual(track.points[0]);
    expect(fitted.points.at(-1)).toEqual(track.points.at(-1));
    const adjusted = smoothTrack(track, Object.freeze({ ...defaultTrackSmoothingOptions, elevationSource: "terrarium" as const }), {
      projection,
      elevationAt: () => 55,
    });
    expect(adjusted.points.every((point) => point.elevationMeters === 55)).toBe(true);
    expect(track.points.map((point) => point.elevationMeters)).toEqual([100, 110, 120]);
  });

  it("reconciles heights where the route traverses the same mapped road in both directions", () => {
    const points = [
      { east: 0, north: 0, elevationMeters: 100 },
      { east: 10, north: 0, elevationMeters: 100 },
      { east: 20, north: 0, elevationMeters: 100 },
      { east: 30, north: 0, elevationMeters: 100 },
      { east: 30, north: 10, elevationMeters: 150 },
      { east: 20, north: 10, elevationMeters: 150 },
      { east: 20, north: 0, elevationMeters: 200 },
      { east: 10, north: 0, elevationMeters: 200 },
      { east: 0, north: 0, elevationMeters: 200 },
    ].map(({ east, north, elevationMeters }) => Object.freeze({
      latitude: north / 111_320,
      longitude: east / 111_320,
      elevationMeters,
    }));
    const track = createTrack(points);
    const projection = createTrackMeshData(track.points).projection;
    const road = makeRoad([[0, 0], [30, 0]], projection);
    const proposal = createTrackProposal(track, defaultTrackSmoothingOptions, {
      projection,
      roads: [road],
    }).track;
    const targetX = (10 / 111_320 - projection.centerLongitude) * projection.longitudeScale * 111_320;
    const targetZ = -projection.centerLatitude * 111_320;
    const heightAtRoadPosition = (section: readonly TrackPoint[]): number => {
      const samples = section.flatMap((point) => {
        const x = (point.longitude - projection.centerLongitude) * projection.longitudeScale * 111_320;
        const z = (point.latitude - projection.centerLatitude) * 111_320;
        return Math.abs(z - targetZ) <= 2 && point.elevationMeters !== null
          ? [{ x, elevation: point.elevationMeters }]
          : [];
      }).sort((first, second) => first.x - second.x);
      const before = samples.filter(({ x }) => x <= targetX).at(-1);
      const after = samples.find(({ x }) => x >= targetX);
      if (before === undefined || after === undefined || after.x === before.x) {
        throw new Error("The smoothed pass does not cover the expected road position.");
      }
      const ratio = (targetX - before.x) / (after.x - before.x);
      return before.elevation + (after.elevation - before.elevation) * ratio;
    };

    const midpoint = Math.floor(proposal.points.length / 2);
    const outwardHeight = heightAtRoadPosition(proposal.points.slice(0, midpoint));
    const returnHeight = heightAtRoadPosition(proposal.points.slice(midpoint));

    expect(outwardHeight).toBeCloseTo(returnHeight, 1);
  });

  it("approximates route altitude with a quadratic B-spline over distance", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 0 },
      { latitude: 0, longitude: 10 / 111_320, elevationMeters: 10 },
      { latitude: 0, longitude: 20 / 111_320, elevationMeters: 10 },
    ]);
    const proposal = createTrackProposal(track, defaultTrackSmoothingOptions, {
      projection: createTrackMeshData(track.points).projection,
    });

    expect(proposal.track.points[0].elevationMeters).toBe(0);
    expect(proposal.track.points[5].elevationMeters).toBeLessThan(10);
    expect(proposal.track.points.at(-1)?.elevationMeters).toBe(10);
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

    const smoothed = smoothTrack(track, defaultTrackSmoothingOptions, { projection });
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
    const startGradient = (smoothed.points[1].elevationMeters! - start.elevationMeters!) /
      getTrackSegmentDistanceMeters(start, smoothed.points[1]);
    const finishGradient = (finish.elevationMeters! - smoothed.points.at(-2)!.elevationMeters!) /
      getTrackSegmentDistanceMeters(smoothed.points.at(-2)!, finish);
    expect(Math.abs(startGradient - finishGradient)).toBeLessThan(0.02);
    expect(smoothed.points).not.toBe(track.points);
    expect(Object.isFrozen(smoothed.points)).toBe(true);
  });

  it("leaves open routes and loops with opposing end directions unchanged", () => {
    const open = createTrack(makePoints([[0, 0], [10, 0], [20, 0], [30, 0]]));
    const opposing = createTrack(makePoints([[0, 0], [10, 0], [0, 1]]));
    expect(smoothTrack(open, defaultTrackSmoothingOptions, {
      projection: createTrackMeshData(open.points).projection,
    }).points.at(-1)).toEqual(open.points.at(-1));
    expect(smoothTrack(opposing, defaultTrackSmoothingOptions, {
      projection: createTrackMeshData(opposing.points).projection,
    }).points.at(-1)).toEqual(opposing.points.at(-1));
  });

  it("always applies an Euler fit while preserving route endpoints", () => {
    const track = createTrack([
      { latitude: 0, longitude: 0, elevationMeters: 10 },
      { latitude: 0, longitude: 30 / 111_320, elevationMeters: 20 },
      { latitude: 30 / 111_320, longitude: 30 / 111_320, elevationMeters: 30 },
    ]);
    const projection = createTrackMeshData(track.points).projection;
    const fitted = smoothTrack(track, defaultTrackSmoothingOptions, { projection });

    expect(fitted.points.length).toBeGreaterThan(track.points.length);
    expect(fitted.points[0]).toEqual(track.points[0]);
    expect(fitted.points.at(-1)).toEqual(track.points.at(-1));
    expect(Object.isFrozen(fitted.points)).toBe(true);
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