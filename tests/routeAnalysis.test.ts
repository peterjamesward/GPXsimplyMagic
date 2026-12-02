// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type Track } from "../src/gpx";
import type { OpenStreetMapArea, OpenStreetMapFeatures, OpenStreetMapRoad, MapPoint } from "../src/openStreetMap";
import {
  analyzeRoute,
  getAppliedRecommendationCorrection,
  getRecommendationCorrection,
  getRecommendationPreviewCorrection,
} from "../src/routeAnalysis";
import { createTrackMeshData } from "../src/trackGeometry";
import { applyTrackSectionCorrection } from "../src/trackSmoothing";
import cyclingFixture from "../rides/Cycling.gpx?raw";
import knoxvilleFixture from "../rides/2021_US_Road_Nationals_Knoxville.gpx?raw";
import lacetsFixture from "../rides/lacets3.gpx?raw";

const interpolate = (start: MapPoint, end: MapPoint, fraction: number): MapPoint => Object.freeze({
  x: start.x + (end.x - start.x) * fraction,
  z: start.z + (end.z - start.z) * fraction,
});

const makeRoad = (points: readonly MapPoint[], bridge = false, tunnel = false): OpenStreetMapRoad => Object.freeze({
  points: Object.freeze([...points]),
  highway: "primary",
  surface: "asphalt",
  bridge,
  tunnel,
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

const createMappedFeatures = (track: Track): Readonly<{ geometry: ReturnType<typeof createTrackMeshData>; features: OpenStreetMapFeatures }> => {
  const geometry = createTrackMeshData(track.points);
  const first = geometry.routePoints[0];
  const last = geometry.routePoints.at(-1)!;
  const distance = last.distanceMeters;
  const atDistance = (meters: number): MapPoint => interpolate(first, last, meters / distance);
  const middleLow = atDistance(distance * 0.4);
  const middleHigh = atDistance(distance * 0.6);
  const roads = Object.freeze([
    makeRoad([first, middleLow]),
    makeRoad([middleLow, middleHigh], true),
    makeRoad([middleHigh, last]),
  ]);
  const minX = Math.min(first.x, last.x) - 5;
  const maxX = Math.max(first.x, last.x) + 5;
  const areaPoints = Object.freeze([
    Object.freeze({ x: minX, z: -20 }),
    Object.freeze({ x: maxX, z: -20 }),
    Object.freeze({ x: maxX, z: 20 }),
    Object.freeze({ x: minX, z: 20 }),
    Object.freeze({ x: minX, z: -20 }),
  ]);
  const area: OpenStreetMapArea = Object.freeze({
    category: "residential",
    treesAllowed: false,
    points: areaPoints,
    bounds: Object.freeze({ minX, maxX, minZ: -20, maxZ: 20 }),
  });
  return Object.freeze({
    geometry,
    features: Object.freeze({ areas: Object.freeze([area]), buildings: Object.freeze([]), roads }),
  });
};

describe("actionable route analysis", () => {
  it("previews the full recommendation after a zero-strength adjustment is saved", () => {
    const recommendation = Object.freeze({
      id: "local:fit",
      title: "Fit curve",
      reason: "Sustained bends",
      explanation: "Fit a gradual curve.",
      option: "fitStraightsAndSpirals" as const,
      sectionId: "section-1",
      sectionStartMeters: 20,
      sectionEndMeters: 80,
    });
    const proposed = getRecommendationCorrection(recommendation);
    expect(proposed).not.toBeNull();
    if (proposed === null) return;
    const savedZeroStrength = Object.freeze({ ...proposed, strengthPercent: 0 });

    expect(getAppliedRecommendationCorrection(recommendation, [])).toBeNull();
    expect(getAppliedRecommendationCorrection(recommendation, [savedZeroStrength])).toBeNull();
    expect(getRecommendationPreviewCorrection(recommendation, [], null)?.strengthPercent).toBe(100);
    expect(getRecommendationPreviewCorrection(recommendation, [savedZeroStrength], null)?.strengthPercent).toBe(100);
    expect(getRecommendationPreviewCorrection(recommendation, [savedZeroStrength], recommendation.id)?.strengthPercent).toBe(0);
    const savedCorrection = Object.freeze({ ...proposed, strengthPercent: 45 });
    expect(getAppliedRecommendationCorrection(recommendation, [savedCorrection])).toEqual(savedCorrection);
  });

  it("uses timestamp presence as evidence for a recorded ride, but not its absence as proof of a plan", () => {
    const recorded = parseGpx(cyclingFixture.replace(/^<\?xml[^?]*\?>\s*/, ""));
    const unknown = parseGpx(knoxvilleFixture);

    expect(recorded.timestampedPointCount).toBeGreaterThan(0);
    expect(analyzeRoute(recorded).sourceDescription).toContain("consistent with a recorded activity");
    expect(unknown.timestampedPointCount).toBe(0);
    expect(analyzeRoute(unknown).sourceDescription).toContain("source is unknown");
  });

  it("identifies tight and sweeping sections of the lacets example without changing its points", () => {
    const track = parseGpx(lacetsFixture);
    const before = track.points;
    const analysis = analyzeRoute(track);
    const characteristics = analysis.sections.flatMap((section) => section.characteristics);

    expect(characteristics).toContain("Tight bends");
    expect(characteristics).toContain("Sweeping bends");
    expect(track.points).toBe(before);
    expect(analysis.recommendations.some(({ option }) => option === "fitStraightsAndSpirals")).toBe(true);
  });

  it("gives each curve recommendation its own focused range and evidence-based reason", () => {
    const track = parseGpx(lacetsFixture);
    const analysis = analyzeRoute(track);
    const recommendation = analysis.recommendations.find(({ option }) => option === "fitStraightsAndSpirals");

    expect(recommendation).toBeDefined();
    expect(recommendation?.reason).toMatch(/bend|curve/i);
    expect(recommendation?.sectionStartMeters).not.toBeNull();
    expect(recommendation?.sectionEndMeters).not.toBeNull();
    expect((recommendation?.sectionEndMeters ?? 0) - (recommendation?.sectionStartMeters ?? 0))
      .toBeLessThan(analysis.distanceKm * 1000);
    expect(analysis.sections.some((section) =>
      section.id === recommendation?.sectionId &&
      section.startDistanceMeters === recommendation?.sectionStartMeters &&
      section.endDistanceMeters === recommendation?.sectionEndMeters,
    )).toBe(false);
  });

  it("does not offer curve fits that cannot satisfy the configured constraints", () => {
    const track = parseGpx(knoxvilleFixture);
    const geometry = createTrackMeshData(track.points);
    const analysis = analyzeRoute(track, { geometry });
    const unavailable = analysis.recommendations
      .filter(({ option }) => option === "fitStraightsAndSpirals")
      .find((recommendation) => {
        const correction = getRecommendationCorrection(recommendation);
        if (correction === null) return true;
        try {
          return applyTrackSectionCorrection(track, correction, { projection: geometry.projection }) === track;
        } catch {
          return true;
        }
      });

    expect(unavailable).toBeUndefined();
  });

  it("recommends the focused hairpin sequence on a steep climb when matching roads are available", () => {
    const track = parseGpx(lacetsFixture);
    const geometry = createTrackMeshData(track.points);
    const road = makeRoad(geometry.routePoints);
    const analysis = analyzeRoute(track, {
      geometry,
      mapStatus: "available",
      mapFeatures: Object.freeze({ areas: Object.freeze([]), buildings: Object.freeze([]), roads: Object.freeze([road]) }),
    });
    const recommendation = analysis.recommendations.find(({ option }) => option === "smoothHairpin");

    expect(recommendation).toBeDefined();
    expect(recommendation?.reason).toMatch(/steep climb.*tight bends/i);
    expect(recommendation?.sectionStartMeters).toBeGreaterThanOrEqual(0);
    expect(recommendation?.sectionEndMeters).toBeLessThan(analysis.distanceKm * 1000);
    expect(recommendation?.explanation).toContain("continuous nearby road centre line");
    const correction = recommendation === undefined ? null : getRecommendationCorrection(recommendation);
    expect(correction).not.toBeNull();
    if (correction === null) return;
    const corrected = applyTrackSectionCorrection(track, correction, {
      projection: geometry.projection,
      roads: [road],
    });
    expect(corrected.points.length).toBeGreaterThan(track.points.length);
  });

  it("reports built-up, major-road, and bridge context as review sections", () => {
    const track: Track = Object.freeze({
      name: "Urban test",
      points: Object.freeze([
        Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 10 }),
        Object.freeze({ latitude: 0, longitude: 0.0025, elevationMeters: 10 }),
        Object.freeze({ latitude: 0, longitude: 0.005, elevationMeters: 10 }),
      ]),
    });
    const { geometry, features } = createMappedFeatures(track);
    const analysis = analyzeRoute(track, { geometry, mapStatus: "available", mapFeatures: features });
    const characteristics = analysis.sections.flatMap((section) => section.characteristics);

    expect(analysis.roadMatchPercent).toBe(100);
    expect(analysis.roadSnapEligiblePercent).toBe(100);
    expect(analysis.mainRoadPercent).toBe(100);
    expect(analysis.bridgeSampleCount).toBeGreaterThan(0);
    expect(characteristics).toContain("Built-up area");
    expect(characteristics).toContain("Main-road corridor");
    expect(characteristics).toContain("Bridge crossing · DEM caution");
    expect(analysis.recommendations.some(({ option }) => option === "alignToRoads")).toBe(true);
  });

  it("does not suggest five-metre snapping based only on roads farther away", () => {
    const track: Track = Object.freeze({
      name: "Distant road test",
      points: Object.freeze([
        Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 10 }),
        Object.freeze({ latitude: 0, longitude: 0.005, elevationMeters: 10 }),
      ]),
    });
    const { geometry, features } = createMappedFeatures(track);
    const offsetRoads = features.roads.map((road) => makeRoad(
      road.points.map((point) => Object.freeze({ x: point.x, z: point.z + 10 * geometry.projection.sceneUnitsPerMeter })),
      road.bridge,
      road.tunnel,
    ));
    const analysis = analyzeRoute(track, {
      geometry,
      mapStatus: "available",
      mapFeatures: Object.freeze({ ...features, roads: Object.freeze(offsetRoads) }),
    });

    expect(analysis.roadMatchPercent).toBe(100);
    expect(analysis.roadSnapEligiblePercent).toBe(0);
    expect(analysis.recommendations.some(({ option }) => option === "alignToRoads")).toBe(false);
  });

  it("reports sampled elevation coverage separately from vertical accuracy", () => {
    const track: Track = Object.freeze({
      name: "Elevation test",
      points: Object.freeze([
        Object.freeze({ latitude: 51, longitude: 0, elevationMeters: 10 }),
        Object.freeze({ latitude: 51, longitude: 0.005, elevationMeters: 15 }),
        Object.freeze({ latitude: 51, longitude: 0.01, elevationMeters: 20 }),
      ]),
    });
    const analysis = analyzeRoute(track, {
      elevationStatus: "route-loaded",
      elevationSource: "LiDAR",
      elevationAt: () => 123,
    });

    expect(analysis.elevationSource).toBe("LiDAR");
    expect(analysis.elevationSampleCount).toBe(analysis.elevationSampleTotal);
    expect(analysis.recommendations.some(({ option }) => option === "useDemElevations")).toBe(true);
  });
});