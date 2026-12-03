import type { OpenStreetMapRoad } from "./openStreetMap";
import type { TrackProjection } from "./trackGeometry";
import { createRoadSpatialIndex } from "./trackSmoothing";

export type RouteCrossingPoint = Readonly<{ x: number; z: number; distanceMeters: number }>;
export type RouteRoadCrossingCounts = Readonly<{
  atGrade: number;
  gradeSeparated: number;
}>;

type Bounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type RoadGrade = Readonly<{ bridge: boolean; tunnel: boolean; layer: number | null }>;
type RoadSegment = Readonly<Bounds & {
  index: number;
  start: Readonly<{ x: number; z: number }>;
  end: Readonly<{ x: number; z: number }>;
  grade: RoadGrade;
  centerX: number;
  centerZ: number;
}>;
type RoadLeaf = Readonly<Bounds & { segments: readonly RoadSegment[] }>;
type RoadBranch = Readonly<Bounds & { left: RoadNode; right: RoadNode }>;
type RoadNode = RoadLeaf | RoadBranch;
type Intersection = Readonly<{ x: number; z: number; routeProgress: number }>;
type Crossing = Readonly<{ x: number; z: number; distanceMeters: number; gradeSeparated: boolean }>;

const roadLeafSize = 12;
const minimumCrossingAngleSin = Math.sin(20 * Math.PI / 180);
const minimumRouteRoadAlignment = Math.cos(30 * Math.PI / 180);
const routeRoadSampleDistanceMeters = 5;
const maximumRouteRoadMatchDistanceMeters = 5;

const roadGrade = (road: OpenStreetMapRoad): RoadGrade => Object.freeze({
  bridge: road.bridge ?? false,
  tunnel: road.tunnel ?? false,
  layer: road.layer ?? null,
});

const boundsForSegments = (segments: readonly RoadSegment[]): Bounds => segments.reduce(
  (bounds, segment) => ({
    minX: Math.min(bounds.minX, segment.minX),
    maxX: Math.max(bounds.maxX, segment.maxX),
    minZ: Math.min(bounds.minZ, segment.minZ),
    maxZ: Math.max(bounds.maxZ, segment.maxZ),
  }),
  { minX: Number.POSITIVE_INFINITY, maxX: Number.NEGATIVE_INFINITY, minZ: Number.POSITIVE_INFINITY, maxZ: Number.NEGATIVE_INFINITY },
);

const buildRoadTree = (segments: readonly RoadSegment[]): RoadNode => {
  const bounds = boundsForSegments(segments);
  if (segments.length <= roadLeafSize) {
    return Object.freeze({ ...bounds, segments: Object.freeze([...segments]) });
  }
  const splitOnX = bounds.maxX - bounds.minX >= bounds.maxZ - bounds.minZ;
  const ordered = [...segments].sort((left, right) =>
    (splitOnX ? left.centerX - right.centerX : left.centerZ - right.centerZ) || left.index - right.index,
  );
  const middle = Math.floor(ordered.length / 2);
  return Object.freeze({
    ...bounds,
    left: buildRoadTree(ordered.slice(0, middle)),
    right: buildRoadTree(ordered.slice(middle)),
  });
};

const createRoadTree = (roads: readonly OpenStreetMapRoad[], sceneUnitsPerMeter: number): RoadNode | null => {
  const segments: RoadSegment[] = [];
  roads.forEach((road) => {
    const grade = roadGrade(road);
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const start = Object.freeze({ x: road.points[index].x / sceneUnitsPerMeter, z: road.points[index].z / sceneUnitsPerMeter });
      const end = Object.freeze({ x: road.points[index + 1].x / sceneUnitsPerMeter, z: road.points[index + 1].z / sceneUnitsPerMeter });
      segments.push(Object.freeze({
        index: segments.length,
        start,
        end,
        grade,
        minX: Math.min(start.x, end.x),
        maxX: Math.max(start.x, end.x),
        minZ: Math.min(start.z, end.z),
        maxZ: Math.max(start.z, end.z),
        centerX: (start.x + end.x) / 2,
        centerZ: (start.z + end.z) / 2,
      }));
    }
  });
  return segments.length === 0 ? null : buildRoadTree(segments);
};

const boundsIntersect = (first: Bounds, second: Bounds): boolean =>
  first.minX <= second.maxX && first.maxX >= second.minX && first.minZ <= second.maxZ && first.maxZ >= second.minZ;

const intersectSegments = (
  routeStart: Readonly<{ x: number; z: number }>,
  routeEnd: Readonly<{ x: number; z: number }>,
  roadStart: Readonly<{ x: number; z: number }>,
  roadEnd: Readonly<{ x: number; z: number }>,
): Intersection | null => {
  const routeX = routeEnd.x - routeStart.x;
  const routeZ = routeEnd.z - routeStart.z;
  const roadX = roadEnd.x - roadStart.x;
  const roadZ = roadEnd.z - roadStart.z;
  const routeLength = Math.hypot(routeX, routeZ);
  const roadLength = Math.hypot(roadX, roadZ);
  if (routeLength === 0 || roadLength === 0 || Math.abs(routeX * roadZ - routeZ * roadX) / (routeLength * roadLength) < minimumCrossingAngleSin) {
    return null;
  }
  const denominator = routeX * roadZ - routeZ * roadX;
  const offsetX = roadStart.x - routeStart.x;
  const offsetZ = roadStart.z - routeStart.z;
  const routeProgress = (offsetX * roadZ - offsetZ * roadX) / denominator;
  const roadProgress = (offsetX * routeZ - offsetZ * routeX) / denominator;
  const endpointTolerance = 1e-9;
  if (routeProgress < -endpointTolerance || routeProgress > 1 + endpointTolerance ||
    roadProgress < -endpointTolerance || roadProgress > 1 + endpointTolerance) return null;
  return Object.freeze({
    x: routeStart.x + routeProgress * routeX,
    z: routeStart.z + routeProgress * routeZ,
    routeProgress: Math.max(0, Math.min(1, routeProgress)),
  });
};

const isGradeSeparated = (route: RoadGrade, crossing: RoadGrade): boolean =>
  (route.layer ?? 0) !== (crossing.layer ?? 0) ||
  route.bridge !== crossing.bridge ||
  route.tunnel !== crossing.tunnel;

const routeRoadGradeAtCrossing = (
  start: RouteCrossingPoint,
  end: RouteCrossingPoint,
  crossing: Intersection,
  findRoad: ReturnType<typeof createRoadSpatialIndex>,
): RoadGrade => {
  const direction = Object.freeze({ x: end.x - start.x, z: end.z - start.z });
  const length = Math.hypot(direction.x, direction.z);
  if (length === 0) return Object.freeze({ bridge: false, tunnel: false, layer: null });
  const offset = Math.min(routeRoadSampleDistanceMeters / length, 0.25);
  const points = [crossing.routeProgress - offset, crossing.routeProgress + offset]
    .filter((progress) => progress >= 0 && progress <= 1)
    .map((progress) => Object.freeze({
      x: start.x + direction.x * progress,
      z: start.z + direction.z * progress,
    }));
  const matches = points.flatMap((point) => {
    const match = findRoad(point, maximumRouteRoadMatchDistanceMeters, direction);
    return match !== null && match.directionAlignment >= minimumRouteRoadAlignment ? [match] : [];
  });
  const nearest = matches.sort((left, right) => left.distanceMeters - right.distanceMeters)[0];
  return nearest === undefined
    ? Object.freeze({ bridge: false, tunnel: false, layer: 0 })
    : Object.freeze({ bridge: nearest.bridge, tunnel: nearest.tunnel, layer: nearest.layer });
};

export const measureRouteRoadCrossings = (
  routePoints: readonly RouteCrossingPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): RouteRoadCrossingCounts => {
  const tree = createRoadTree(roads, projection.sceneUnitsPerMeter);
  if (tree === null || routePoints.length < 2) return Object.freeze({ atGrade: 0, gradeSeparated: 0 });

  const findRoad = createRoadSpatialIndex(roads, projection);
  const crossings: Crossing[] = [];
  routePoints.slice(1).forEach((end, routeIndex) => {
    const start = routePoints[routeIndex];
    const routeBounds = Object.freeze({
      minX: Math.min(start.x, end.x),
      maxX: Math.max(start.x, end.x),
      minZ: Math.min(start.z, end.z),
      maxZ: Math.max(start.z, end.z),
    });
    const routeLength = Math.hypot(end.x - start.x, end.z - start.z);
    if (routeLength === 0) return;
    const inspect = (node: RoadNode): void => {
      if (!boundsIntersect(routeBounds, node)) return;
      if ("segments" in node) {
        node.segments.forEach((road) => {
          if (!boundsIntersect(routeBounds, road)) return;
          const intersection = intersectSegments(start, end, road.start, road.end);
          if (intersection === null) return;
          const routeGrade = routeRoadGradeAtCrossing(start, end, intersection, findRoad);
          const gradeSeparated = isGradeSeparated(routeGrade, road.grade);
          const crossing = Object.freeze({
            x: intersection.x,
            z: intersection.z,
            distanceMeters: start.distanceMeters + routeLength * intersection.routeProgress,
            gradeSeparated,
          });
          const existingIndex = crossings.findIndex((existing) =>
            Math.hypot(existing.x - crossing.x, existing.z - crossing.z) <= 0.75 &&
            Math.abs(existing.distanceMeters - crossing.distanceMeters) <= 0.75,
          );
          if (existingIndex < 0) crossings.push(crossing);
          else if (gradeSeparated && !crossings[existingIndex].gradeSeparated) {
            crossings[existingIndex] = Object.freeze({ ...crossings[existingIndex], gradeSeparated: true });
          }
        });
        return;
      }
      inspect(node.left);
      inspect(node.right);
    };
    inspect(tree);
  });

  return Object.freeze({
    atGrade: crossings.filter(({ gradeSeparated }) => !gradeSeparated).length,
    gradeSeparated: crossings.filter(({ gradeSeparated }) => gradeSeparated).length,
  });
};