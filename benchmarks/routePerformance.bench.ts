import { bench, describe } from "vitest";
import type { Track, TrackPoint } from "../src/gpx";
import type { OpenStreetMapRoad } from "../src/openStreetMap";
import { createTrackBlendPlan, interpolateTrackPlan } from "../src/trackBlend";
import { createTrackMeshData } from "../src/trackGeometry";
import { createRoadSpatialIndex, createTrackProposal, defaultTrackSmoothingOptions } from "../src/trackSmoothing";

type Scenario = Readonly<{
  track: Track;
  roads: readonly OpenStreetMapRoad[];
  projection: ReturnType<typeof createTrackMeshData>["projection"];
  blendPlan: ReturnType<typeof createTrackBlendPlan> | null;
  rssBaseline: number;
}>;
type NodeMemory = Readonly<{
  resourceUsage: () => Readonly<{ maxRSS: number }>;
}>;

const counts = [10_000, 30_000, 50_000];
const scenarios = new Map<number, Scenario>();
const nodeProcess = (globalThis as typeof globalThis & { process?: NodeMemory }).process;
const profileSamples: number[] = [];

const createScenario = (count: number, includePreview: boolean): Scenario => {
  const latitude = 37.7;
  const longitude = -122.4;
  const longitudeMetersPerDegree = 111_320 * Math.cos((latitude * Math.PI) / 180);
  const points: readonly TrackPoint[] = Object.freeze(Array.from({ length: count }, (_value, index) => {
    const east = index * 5;
    const north = 45 * Math.sin(east / 900) + 12 * Math.sin(east / 130);
    return Object.freeze({
      latitude: latitude + north / 111_320,
      longitude: longitude - east / longitudeMetersPerDegree,
      elevationMeters: 80 + east * 0.025 + 8 * Math.sin(east / 500),
    });
  }));
  const track: Track = Object.freeze({ name: `Synthetic ${count}`, points });
  const geometry = createTrackMeshData(points);
  const roadPoints = Object.freeze(geometry.routePoints.map(({ x, z }) => Object.freeze({ x, z })));
  const roadBounds = roadPoints.reduce((bounds, point) => Object.freeze({
    minX: Math.min(bounds.minX, point.x),
    maxX: Math.max(bounds.maxX, point.x),
    minZ: Math.min(bounds.minZ, point.z),
    maxZ: Math.max(bounds.maxZ, point.z),
  }), {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  });
  const roads: readonly OpenStreetMapRoad[] = Object.freeze([Object.freeze({
    points: roadPoints,
    highway: "residential",
    surface: "asphalt",
    bounds: roadBounds,
  })]);
  const context = { projection: geometry.projection, roads };
  const optimized = includePreview ? createTrackProposal(track, defaultTrackSmoothingOptions, context).track : null;
  return Object.freeze({
    track,
    roads,
    projection: geometry.projection,
    blendPlan: optimized === null ? null : createTrackBlendPlan(track, optimized),
    rssBaseline: nodeProcess?.resourceUsage().maxRSS ?? 0,
  });
};

const measure = (name: string, rssBaseline: number, operation: () => unknown): void => {
  operation();
  const rssHighWater = nodeProcess?.resourceUsage().maxRSS ?? rssBaseline;
  profileSamples.push(Math.max(0, rssHighWater - rssBaseline));
  console.info(`PROFILE ${name}: RSS high-water increase ${profileSamples.at(-1)} native units`);
};

const profileCase = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } })
  .process?.env?.ROUTE_PROFILE_CASE;
const selectedCase = profileCase === undefined ? null : /^(\d+)-(index|proposal|preview)$/.exec(profileCase);
const selectedCount = selectedCase === null ? null : Number(selectedCase[1]);
const selectedOperation = selectedCase?.[2] ?? null;
const selectedCounts = selectedCount === null ? counts : counts.filter((count) => count === selectedCount);

selectedCounts.forEach((count) => scenarios.set(count, createScenario(count, selectedOperation === null || selectedOperation === "preview")));

describe("route processing volume profile", () => {
  for (const count of selectedCounts) {
    const scenario = (): Scenario => {
      const value = scenarios.get(count);
      if (value === undefined) throw new Error(`Missing ${count}-point benchmark setup.`);
      return value;
    };

    if (selectedOperation === null || selectedOperation === "index") {
      bench(`${count.toLocaleString()} points: road index build`, () => {
        const value = scenario();
        measure(`${count.toLocaleString()} road index`, value.rssBaseline, () => createRoadSpatialIndex(value.roads, value.projection));
      }, { time: 100, iterations: 1, warmupTime: 0, warmupIterations: 0 });
    }

    if (selectedOperation === null || selectedOperation === "proposal") {
      bench(`${count.toLocaleString()} points: complete proposal`, () => {
        const value = scenario();
        measure(`${count.toLocaleString()} proposal`, value.rssBaseline, () =>
          createTrackProposal(value.track, defaultTrackSmoothingOptions, { projection: value.projection, roads: value.roads }));
      }, { time: 100, iterations: 1, warmupTime: 0, warmupIterations: 0 });
    }

    if (selectedOperation === null || selectedOperation === "preview") {
      bench(`${count.toLocaleString()} points: preview interpolation`, () => {
        const value = scenario();
        if (value.blendPlan === null) throw new Error("Preview benchmark requires optimized route setup.");
        measure(`${count.toLocaleString()} preview`, value.rssBaseline, () => interpolateTrackPlan(value.blendPlan!, 50));
      }, { time: 100, iterations: 1, warmupTime: 0, warmupIterations: 0 });
    }
  }
});