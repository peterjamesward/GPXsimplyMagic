import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "./gpx";
import type { OpenStreetMapRoad } from "./openStreetMap";
import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import {
  defaultSpiralFitParameters,
  fitTrackWithStraightsAndSpirals,
  type SpiralFitParameters,
} from "./trackSpiralFit";

export type TrackSmoothingOption = "removeAnomalies" | "simplifyByTriangleArea" | "minimumPointSpacing" | "alignToRoads" | "useDemElevations" | "minimumTurnRadius" | "fitStraightsAndSpirals" | "smoothGradient";
export type TrackSmoothingOptions = Readonly<Record<TrackSmoothingOption, boolean>>;
export type TrackSmoothingContext = Readonly<{
  projection: TrackProjection;
  roads?: readonly OpenStreetMapRoad[];
  elevationAt?: (latitude: number, longitude: number) => number | null;
}>;

type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;
type Bounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type RoadSegment = Readonly<Bounds & {
  index: number;
  roadIndex: number;
  distanceAlongRoadMeters: number;
  start: Readonly<{ x: number; z: number }>;
  end: Readonly<{ x: number; z: number }>;
  bridge: boolean;
  tunnel: boolean;
  layer: number | null;
  centerX: number;
  centerZ: number;
}>;
type RoadLeaf = Readonly<Bounds & { segments: readonly RoadSegment[] }>;
type RoadBranch = Readonly<Bounds & { left: RoadNode; right: RoadNode }>;
type RoadNode = RoadLeaf | RoadBranch;
type RoadProgressMatch = Readonly<{
  roadIndex: number;
  distanceAlongRoadMeters: number;
  distanceMeters: number;
}>;
type RoadProgressIndex = (point: Readonly<{ x: number; z: number }>) => RoadProgressMatch | null;
export type RoadSpatialMatch = Readonly<{
  x: number;
  z: number;
  distanceMeters: number;
  bridge: boolean;
  tunnel: boolean;
  layer: number | null;
  directionAlignment: number;
}>;
export type RoadSpatialIndex = (
  point: Readonly<{ x: number; z: number }>,
  maximumDistanceMeters?: number,
  direction?: Readonly<{ x: number; z: number }>,
) => RoadSpatialMatch | null;

export const defaultTrackSmoothingOptions: TrackSmoothingOptions = Object.freeze({
  removeAnomalies: false,
  simplifyByTriangleArea: false,
  minimumPointSpacing: false,
  alignToRoads: false,
  useDemElevations: false,
  minimumTurnRadius: false,
  fitStraightsAndSpirals: false,
  smoothGradient: false,
});

export const automaticTrackSmoothingOptions: TrackSmoothingOptions = Object.freeze({
  removeAnomalies: true,
  simplifyByTriangleArea: true,
  minimumPointSpacing: true,
  alignToRoads: true,
  useDemElevations: true,
  minimumTurnRadius: false,
  fitStraightsAndSpirals: true,
  smoothGradient: true,
});

export const minimumTurnRadiusMeters = 3;
export const maximumPointSpacingMeters = 10;
export const smoothingSegmentFraction = 1 / 3;
export const triangleAreaRemovalFraction = 0.05;

const roadSnapDistanceMeters = 5;
const roadLeafSize = 12;
const maximumDemInterpolationGapMeters = 100;
const earthMetersPerDegree = 111_320;
const anomalyRoadReturnToleranceMeters = 1;
const maximumLoopClosureGapMeters = 20;
const maximumLoopClosureGapFraction = 0.1;
const loopEndpointLookaheadMeters = 5;
const loopEndpointDirectionToleranceRadians = Math.PI / 6;
const loopClosureAdjustmentLengthMeters = 20;
const loopClosureSampleSpacingMeters = 1;

const normalizeLongitude = (longitude: number): number => ((longitude + 180) % 360 + 360) % 360 - 180;

const toLocalPoint = (point: TrackPoint, projection: TrackProjection): LocalPoint => {
  const longitudeDifference = point.longitude - projection.centerLongitude;
  const longitudeDelta = longitudeDifference >= 180
    ? longitudeDifference - 360
    : longitudeDifference < -180
      ? longitudeDifference + 360
      : longitudeDifference;
  return Object.freeze({
    x: longitudeDelta * projection.longitudeScale * earthMetersPerDegree,
    z: (point.latitude - projection.centerLatitude) * earthMetersPerDegree,
    elevationMeters: point.elevationMeters,
  });
};

const fromLocalPoint = (point: LocalPoint, projection: TrackProjection): TrackPoint => Object.freeze({
  latitude: projection.centerLatitude + point.z / earthMetersPerDegree,
  longitude: normalizeLongitude(projection.centerLongitude + point.x / (projection.longitudeScale * earthMetersPerDegree)),
  elevationMeters: point.elevationMeters,
});

const triangleArea3d = (previous: LocalPoint, current: LocalPoint, next: LocalPoint): number => {
  const firstX = current.x - previous.x;
  const firstY = current.elevationMeters - previous.elevationMeters;
  const firstZ = current.z - previous.z;
  const secondX = next.x - previous.x;
  const secondY = next.elevationMeters - previous.elevationMeters;
  const secondZ = next.z - previous.z;
  const crossX = firstY * secondZ - firstZ * secondY;
  const crossY = firstZ * secondX - firstX * secondZ;
  const crossZ = firstX * secondY - firstY * secondX;
  return Math.hypot(crossX, crossY, crossZ) / 2;
};

export const removeSmallestAreaPoints = (points: readonly TrackPoint[]): readonly TrackPoint[] => {
  const maximumRemovals = Math.floor(points.length * triangleAreaRemovalFraction);
  if (points.length < 3 || maximumRemovals === 0) return points;

  const longitudes = getContinuousLongitudes(points);
  const centerLatitude = points.reduce((total, point) => total + point.latitude, 0) / points.length;
  const centerLongitude = longitudes.reduce((total, longitude) => total + longitude, 0) / points.length;
  const longitudeScale = -Math.cos((centerLatitude * Math.PI) / 180);
  const localPoints = points.map((point, index): LocalPoint => Object.freeze({
    x: (longitudes[index] - centerLongitude) * longitudeScale * earthMetersPerDegree,
    z: (point.latitude - centerLatitude) * earthMetersPerDegree,
    elevationMeters: point.elevationMeters,
  }));
  const candidates = points.slice(1, -1)
    .map((_point, index) => {
      const pointIndex = index + 1;
      return Object.freeze({
        index: pointIndex,
        area: triangleArea3d(localPoints[pointIndex - 1], localPoints[pointIndex], localPoints[pointIndex + 1]),
      });
    })
    .sort((left, right) => left.area - right.area || left.index - right.index);
  const removedIndices = new Set<number>();

  for (const candidate of candidates) {
    if (removedIndices.size >= maximumRemovals) break;
    if (!removedIndices.has(candidate.index - 1) && !removedIndices.has(candidate.index + 1)) {
      removedIndices.add(candidate.index);
    }
  }

  return removedIndices.size === 0
    ? points
    : Object.freeze(points.filter((_point, index) => !removedIndices.has(index)));
};

export const enforceMinimumPointSpacing = (points: readonly TrackPoint[]): readonly TrackPoint[] => {
  if (points.length < 2) return points;

  const spaced: TrackPoint[] = [points[0]];
  let insertedPoints = false;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const segmentLength = getTrackSegmentDistanceMeters(start, end);
    const subdivisions = Math.floor((segmentLength + 1e-9) / maximumPointSpacingMeters) + 1;
    if (subdivisions > 1) insertedPoints = true;

    const rawLongitudeDelta = end.longitude - start.longitude;
    const longitudeDelta = rawLongitudeDelta >= 180
      ? rawLongitudeDelta - 360
      : rawLongitudeDelta < -180
        ? rawLongitudeDelta + 360
        : rawLongitudeDelta;
    for (let part = 1; part < subdivisions; part += 1) {
      const ratio = part / subdivisions;
      const longitude = start.longitude + longitudeDelta * ratio;
      spaced.push(Object.freeze({
        latitude: start.latitude + (end.latitude - start.latitude) * ratio,
        longitude: longitude < -180 || longitude > 180 ? normalizeLongitude(longitude) : longitude,
        elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * ratio,
      }));
    }
    spaced.push(end);
  }

  return insertedPoints ? Object.freeze(spaced) : points;
};

const toLocalRoadPoint = (point: Readonly<{ x: number; z: number }>, projection: TrackProjection) => Object.freeze({
  x: point.x / projection.sceneUnitsPerMeter,
  z: point.z / projection.sceneUnitsPerMeter,
});

const distanceSquaredToBounds = (point: Readonly<{ x: number; z: number }>, bounds: Bounds): number => {
  const dx = point.x < bounds.minX ? bounds.minX - point.x : point.x > bounds.maxX ? point.x - bounds.maxX : 0;
  const dz = point.z < bounds.minZ ? bounds.minZ - point.z : point.z > bounds.maxZ ? point.z - bounds.maxZ : 0;
  return dx * dx + dz * dz;
};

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

const createRoadTree = (roads: readonly OpenStreetMapRoad[], projection: TrackProjection): RoadNode | null => {
  const segments: RoadSegment[] = [];
  roads.forEach((road, roadIndex) => {
    let distanceAlongRoadMeters = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const start = toLocalRoadPoint(road.points[index], projection);
      const end = toLocalRoadPoint(road.points[index + 1], projection);
      const segmentLength = Math.hypot(end.x - start.x, end.z - start.z);
      segments.push(Object.freeze({
        index: segments.length,
        roadIndex,
        distanceAlongRoadMeters,
        start,
        end,
        bridge: road.bridge ?? false,
        tunnel: road.tunnel ?? false,
        layer: road.layer ?? null,
        minX: Math.min(start.x, end.x),
        maxX: Math.max(start.x, end.x),
        minZ: Math.min(start.z, end.z),
        maxZ: Math.max(start.z, end.z),
        centerX: (start.x + end.x) / 2,
        centerZ: (start.z + end.z) / 2,
      }));
      distanceAlongRoadMeters += segmentLength;
    }
  });
  return segments.length === 0 ? null : buildRoadTree(segments);
};

const findUniqueRoadProgress = (
  point: Readonly<{ x: number; z: number }>,
  tree: RoadNode,
): RoadProgressMatch | null => {
  const maximumDistanceSquared = roadSnapDistanceMeters * roadSnapDistanceMeters;
  const closestByRoad = new Map<number, Readonly<{
    distanceSquared: number;
    distanceAlongRoadMeters: number;
    ambiguous: boolean;
  }>>();
  const visit = (node: RoadNode): void => {
    if (distanceSquaredToBounds(point, node) > maximumDistanceSquared) return;
    if ("segments" in node) {
      node.segments.forEach((segment) => {
        const dx = segment.end.x - segment.start.x;
        const dz = segment.end.z - segment.start.z;
        const lengthSquared = dx * dx + dz * dz;
        const progress = lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, ((point.x - segment.start.x) * dx + (point.z - segment.start.z) * dz) / lengthSquared));
        const candidateX = segment.start.x + dx * progress;
        const candidateZ = segment.start.z + dz * progress;
        const distanceSquared = (point.x - candidateX) ** 2 + (point.z - candidateZ) ** 2;
        if (distanceSquared > maximumDistanceSquared) return;

        const segmentLength = Math.sqrt(lengthSquared);
        const distanceAlongRoadMeters = segment.distanceAlongRoadMeters + segmentLength * progress;
        const current = closestByRoad.get(segment.roadIndex);
        if (current === undefined || distanceSquared < current.distanceSquared - 1e-8) {
          closestByRoad.set(segment.roadIndex, Object.freeze({
            distanceSquared,
            distanceAlongRoadMeters,
            ambiguous: false,
          }));
        } else if (Math.abs(distanceSquared - current.distanceSquared) <= 1e-8 &&
          Math.abs(distanceAlongRoadMeters - current.distanceAlongRoadMeters) > anomalyRoadReturnToleranceMeters) {
          closestByRoad.set(segment.roadIndex, Object.freeze({ ...current, ambiguous: true }));
        }
      });
      return;
    }
    visit(node.left);
    visit(node.right);
  };
  visit(tree);

  if (closestByRoad.size !== 1) return null;
  const [roadIndex, match] = closestByRoad.entries().next().value as [number, Readonly<{
    distanceSquared: number;
    distanceAlongRoadMeters: number;
    ambiguous: boolean;
  }>];
  return match.ambiguous
    ? null
    : Object.freeze({
        roadIndex,
        distanceAlongRoadMeters: match.distanceAlongRoadMeters,
        distanceMeters: Math.sqrt(match.distanceSquared),
      });
};

const createRoadProgressIndex = (roads: readonly OpenStreetMapRoad[], projection: TrackProjection): RoadProgressIndex => {
  const tree = createRoadTree(roads, projection);
  return tree === null
    ? () => null
    : (point) => findUniqueRoadProgress(point, tree);
};

const analyzeAnomalies = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): Readonly<{ retainedIndices: readonly number[]; removedCount: number }> => {
  if (points.length < 3 || roads.length === 0) {
    return { retainedIndices: Object.freeze([]), removedCount: 0 };
  }

  const findRoadProgress = createRoadProgressIndex(roads, projection);
  const roadMatches = points.map((point) => findRoadProgress(toLocalPoint(point, projection)));
  const removedIndices = new Set<number>();

  for (let startIndex = 0; startIndex < points.length; startIndex += 1) {
    const startMatch = roadMatches[startIndex];
    if (startMatch === null) continue;
    let endIndex = startIndex + 1;
    while (endIndex < points.length && roadMatches[endIndex] === null) endIndex += 1;
    const endMatch = roadMatches[endIndex];
    if (endIndex > startIndex + 1 && endMatch !== undefined && endMatch !== null &&
      endMatch.roadIndex === startMatch.roadIndex &&
      Math.abs(endMatch.distanceAlongRoadMeters - startMatch.distanceAlongRoadMeters) <= anomalyRoadReturnToleranceMeters) {
      for (let index = startIndex + 1; index < endIndex; index += 1) removedIndices.add(index);
      startIndex = endIndex;
    }
  }

  const retainedIndices: number[] = [];
  let forwardDirection = 0;
  let backtrackStartIndex: number | null = null;
  for (let index = 0; index < points.length; index += 1) {
    if (removedIndices.has(index)) continue;
    const currentMatch = roadMatches[index];
    const previousIndex = retainedIndices[retainedIndices.length - 1];
    const previousMatch = previousIndex === undefined ? null : roadMatches[previousIndex];
    if (currentMatch === null || previousMatch === null || previousMatch === undefined ||
      currentMatch.roadIndex !== previousMatch.roadIndex) {
      forwardDirection = 0;
      backtrackStartIndex = null;
      retainedIndices.push(index);
      continue;
    }

    const progressChange = currentMatch.distanceAlongRoadMeters - previousMatch.distanceAlongRoadMeters;
    if (Math.abs(progressChange) <= 1e-6) {
      retainedIndices.push(index);
      continue;
    }
    const direction = progressChange > 0 ? 1 : -1;
    if (forwardDirection === 0) {
      forwardDirection = direction;
    } else if (backtrackStartIndex === null && direction !== forwardDirection) {
      backtrackStartIndex = previousIndex;
    } else if (backtrackStartIndex !== null && direction === forwardDirection) {
      const startProgress = roadMatches[backtrackStartIndex]!.distanceAlongRoadMeters;
      const hasReturned = forwardDirection > 0
        ? currentMatch.distanceAlongRoadMeters >= startProgress
        : currentMatch.distanceAlongRoadMeters <= startProgress;
      if (hasReturned) {
        const startPosition = retainedIndices.lastIndexOf(backtrackStartIndex);
        if (startPosition >= 0) retainedIndices.splice(startPosition + 1);
        retainedIndices.push(index);
        backtrackStartIndex = null;
        continue;
      }
    }
    retainedIndices.push(index);
  }

  return Object.freeze({ retainedIndices: Object.freeze(retainedIndices), removedCount: points.length - retainedIndices.length });
};

export const getObviousAnomalyCount = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[] = [],
  projection?: TrackProjection,
): number => projection === undefined ? 0 : analyzeAnomalies(points, roads, projection).removedCount;

export const removeObviousAnomalies = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[] = [],
  projection?: TrackProjection,
): readonly TrackPoint[] => {
  if (projection === undefined) return points;
  const result = analyzeAnomalies(points, roads, projection);
  return result.removedCount === 0
    ? points
    : Object.freeze(result.retainedIndices.map((index) => points[index]));
};

const nearestRoadPoint = (
  point: Readonly<{ x: number; z: number }>,
  tree: RoadNode,
  maximumDistance: number,
  direction?: Readonly<{ x: number; z: number }>,
): Omit<RoadSpatialMatch, "distanceMeters"> | null => {
  let nearest: Omit<RoadSpatialMatch, "distanceMeters"> | null = null;
  let nearestDistanceSquared = maximumDistance * maximumDistance;
  let nearestIndex = Number.POSITIVE_INFINITY;
  let nearestDirectionAlignment = -1;
  const directionLength = direction === undefined ? 0 : Math.hypot(direction.x, direction.z);
  const visit = (node: RoadNode): void => {
    if (distanceSquaredToBounds(point, node) > nearestDistanceSquared + 1e-8) return;
    if ("segments" in node) {
      node.segments.forEach((segment) => {
        const dx = segment.end.x - segment.start.x;
        const dz = segment.end.z - segment.start.z;
        const lengthSquared = dx * dx + dz * dz;
        const progress = lengthSquared === 0
          ? 0
          : Math.max(0, Math.min(1, ((point.x - segment.start.x) * dx + (point.z - segment.start.z) * dz) / lengthSquared));
        const candidate = { x: segment.start.x + dx * progress, z: segment.start.z + dz * progress };
        const distanceSquared = (point.x - candidate.x) ** 2 + (point.z - candidate.z) ** 2;
        const segmentLength = Math.hypot(dx, dz);
        const directionAlignment = directionLength === 0 || segmentLength === 0
          ? 0
          : Math.abs((direction!.x * dx + direction!.z * dz) / (directionLength * segmentLength));
        const tiedDistance = Math.abs(distanceSquared - nearestDistanceSquared) <= 1e-8;
        if (distanceSquared < nearestDistanceSquared - 1e-8 ||
          (tiedDistance && (directionAlignment > nearestDirectionAlignment ||
            (directionAlignment === nearestDirectionAlignment && segment.index < nearestIndex)))) {
          nearest = Object.freeze({
            ...candidate,
            bridge: segment.bridge,
            tunnel: segment.tunnel,
            layer: segment.layer,
            directionAlignment,
          });
          nearestDistanceSquared = distanceSquared;
          nearestIndex = segment.index;
          nearestDirectionAlignment = directionAlignment;
        }
      });
      return;
    }
    const firstDistance = distanceSquaredToBounds(point, node.left);
    const secondDistance = distanceSquaredToBounds(point, node.right);
    if (firstDistance <= secondDistance) {
      visit(node.left);
      visit(node.right);
    } else {
      visit(node.right);
      visit(node.left);
    }
  };
  visit(tree);
  return nearest;
};

export const createRoadSpatialIndex = (
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): RoadSpatialIndex => {
  const tree = createRoadTree(roads, projection);
  return (point, maximumDistanceMeters = Number.POSITIVE_INFINITY, direction) => {
    if (tree === null || maximumDistanceMeters < 0 || Number.isNaN(maximumDistanceMeters) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.z)) return null;
    const nearest = nearestRoadPoint(point, tree, maximumDistanceMeters, direction);
    return nearest === null
      ? null
      : Object.freeze({ ...nearest, distanceMeters: Math.hypot(nearest.x - point.x, nearest.z - point.z) });
  };
};

export const alignTrackPointsToRoads = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): readonly TrackPoint[] => {
  const findRoad = createRoadSpatialIndex(roads, projection);
  const adjusted = points.map((point) => {
    const local = toLocalPoint(point, projection);
    const roadPoint = findRoad(local, roadSnapDistanceMeters);
    if (roadPoint === null || roadPoint.distanceMeters <= 1e-6) return point;
    return fromLocalPoint({ ...local, x: roadPoint.x, z: roadPoint.z }, projection);
  });
  return Object.freeze(adjusted);
};

const circumradius = (previous: LocalPoint, current: LocalPoint, next: LocalPoint): number => {
  const firstLength = Math.hypot(current.x - previous.x, current.z - previous.z);
  const secondLength = Math.hypot(next.x - current.x, next.z - current.z);
  const chordLength = Math.hypot(next.x - previous.x, next.z - previous.z);
  const twiceArea = Math.abs(
    (current.x - previous.x) * (next.z - previous.z) - (current.z - previous.z) * (next.x - previous.x),
  );
  if (twiceArea < 1e-9) {
    const directionDot = (current.x - previous.x) * (next.x - current.x) +
      (current.z - previous.z) * (next.z - current.z);
    return directionDot >= 0 ? Number.POSITIVE_INFINITY : 0;
  }
  return (firstLength * secondLength * chordLength) / (2 * twiceArea);
};

export const getTrackPointTurnRadiusMeters = (points: readonly TrackPoint[], index: number): number | null => {
  if (index <= 0 || index >= points.length - 1) return null;
  const projection = {
    centerLatitude: points[index].latitude,
    centerLongitude: points[index].longitude,
    longitudeScale: -Math.cos((points[index].latitude * Math.PI) / 180),
    sceneUnitsPerMeter: 1,
  };
  return circumradius(toLocalPoint(points[index - 1], projection), toLocalPoint(points[index], projection), toLocalPoint(points[index + 1], projection));
};

export const enforceMinimumTurnRadius = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  minimumRadius = minimumTurnRadiusMeters,
): readonly TrackPoint[] => {
  if (points.length < 3 || !Number.isFinite(minimumRadius) || minimumRadius <= 0) return points;
  const local = points.map((point) => toLocalPoint(point, projection));
  const corners = new Map<number, Readonly<{ points: readonly LocalPoint[] }>>();
  for (let index = 1; index < local.length - 1; index += 1) {
    const previous = local[index - 1];
    const current = local[index];
    const next = local[index + 1];
    const incomingLength = Math.hypot(current.x - previous.x, current.z - previous.z);
    const outgoingLength = Math.hypot(next.x - current.x, next.z - current.z);
    if (incomingLength <= 1e-6 || outgoingLength <= 1e-6) continue;
    const incoming = { x: (current.x - previous.x) / incomingLength, z: (current.z - previous.z) / incomingLength };
    const outgoing = { x: (next.x - current.x) / outgoingLength, z: (next.z - current.z) / outgoingLength };
    const cross = incoming.x * outgoing.z - incoming.z * outgoing.x;
    const turn = Math.atan2(cross, incoming.x * outgoing.x + incoming.z * outgoing.z);
    if (Math.abs(turn) < 1e-3 || Math.abs(turn) >= Math.PI - 1e-3) continue;

    const tangentDistance = Math.min(incomingLength, outgoingLength) * smoothingSegmentFraction;
    const minimumRadiusTangentDistance = minimumRadius * Math.tan(Math.abs(turn) / 2);
    if (minimumRadiusTangentDistance > tangentDistance) continue;
    const radius = tangentDistance / Math.tan(Math.abs(turn) / 2);
    const entry = {
      x: current.x - incoming.x * tangentDistance,
      z: current.z - incoming.z * tangentDistance,
    };
    const turnDirection = Math.sign(turn);
    const center = {
      x: entry.x - incoming.z * turnDirection * radius,
      z: entry.z + incoming.x * turnDirection * radius,
    };
    const startAngle = Math.atan2(entry.z - center.z, entry.x - center.x);
    const arcLength = radius * Math.abs(turn);
    const arcSegments = Math.max(2, Math.ceil(arcLength));
    const entryFraction = 1 - tangentDistance / incomingLength;
    const exitFraction = tangentDistance / outgoingLength;
    const entryElevation = previous.elevationMeters + (current.elevationMeters - previous.elevationMeters) * entryFraction;
    const exitElevation = current.elevationMeters + (next.elevationMeters - current.elevationMeters) * exitFraction;
    const arcPoints = Array.from({ length: arcSegments + 1 }, (_unused, arcIndex): LocalPoint => {
      const progress = arcIndex / arcSegments;
      const angle = startAngle + turn * progress;
      return Object.freeze({
        x: center.x + Math.cos(angle) * radius,
        z: center.z + Math.sin(angle) * radius,
        elevationMeters: entryElevation + (exitElevation - entryElevation) * progress,
      });
    });
    corners.set(index, Object.freeze({ points: Object.freeze(arcPoints) }));
  }

  if (corners.size === 0) return points;
  const smoothed: TrackPoint[] = [points[0]];
  for (let index = 1; index < points.length - 1; index += 1) {
    const corner = corners.get(index);
    if (corner === undefined) {
      smoothed.push(points[index]);
    } else {
      smoothed.push(...corner.points.map((point) => fromLocalPoint(point, projection)));
    }
  }
  smoothed.push(points[points.length - 1]);
  return Object.freeze(smoothed);
};

const routeDistances = (points: readonly TrackPoint[]): readonly number[] => {
  const distances = new Array<number>(points.length).fill(0);
  for (let index = 1; index < points.length; index += 1) {
    distances[index] = distances[index - 1] + getTrackSegmentDistanceMeters(points[index - 1], points[index]);
  }
  return distances;
};

const localPointAtDistance = (
  points: readonly LocalPoint[],
  distances: readonly number[],
  distance: number,
): LocalPoint => {
  let low = 0;
  let high = points.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (distances[middle + 1] < distance) low = middle + 1;
    else high = middle;
  }
  const start = points[low];
  const end = points[low + 1];
  const segmentDistance = distances[low + 1] - distances[low];
  const ratio = segmentDistance <= 1e-9 ? 0 : Math.max(0, Math.min(1, (distance - distances[low]) / segmentDistance));
  return Object.freeze({
    x: start.x + (end.x - start.x) * ratio,
    z: start.z + (end.z - start.z) * ratio,
    elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * ratio,
  });
};

type EndpointTangent = Readonly<{ x: number; z: number; elevationPerMeter: number }>;

const endpointTangent = (start: LocalPoint, end: LocalPoint): EndpointTangent | null => {
  const horizontalDistance = Math.hypot(end.x - start.x, end.z - start.z);
  return horizontalDistance <= 1e-6
    ? null
    : Object.freeze({
        x: (end.x - start.x) / horizontalDistance,
        z: (end.z - start.z) / horizontalDistance,
        elevationPerMeter: (end.elevationMeters - start.elevationMeters) / horizontalDistance,
      });
};

const isLoopRoute = (points: readonly TrackPoint[], projection: TrackProjection): boolean => {
  if (points.length < 3) return false;
  const local = points.map((point) => toLocalPoint(point, projection));
  const distances = routeDistances(points);
  const totalDistance = distances[distances.length - 1];
  const endpointGap = Math.hypot(
    local[0].x - local[local.length - 1].x,
    local[0].z - local[local.length - 1].z,
  );
  if (totalDistance <= 0 || endpointGap > Math.min(maximumLoopClosureGapMeters, totalDistance * maximumLoopClosureGapFraction)) {
    return false;
  }

  const lookahead = Math.min(loopEndpointLookaheadMeters, totalDistance / 4);
  const startTangent = endpointTangent(local[0], localPointAtDistance(local, distances, lookahead));
  const endTangent = endpointTangent(localPointAtDistance(local, distances, totalDistance - lookahead), local[local.length - 1]);
  if (startTangent === null || endTangent === null) return false;
  const alignment = startTangent.x * endTangent.x + startTangent.z * endTangent.z;
  return alignment >= Math.cos(loopEndpointDirectionToleranceRadians);
};

const adjustEndpoint = (
  point: LocalPoint,
  positionChange: LocalPoint,
  tangentChange: EndpointTangent,
  progress: number,
  adjustmentLength: number,
): LocalPoint => {
  const progressSquared = progress * progress;
  const progressCubed = progressSquared * progress;
  const valueBasis = 1 - 10 * progressCubed + 15 * progressCubed * progress - 6 * progressCubed * progressSquared;
  const tangentBasis = progress - 6 * progressCubed + 8 * progressCubed * progress - 3 * progressCubed * progressSquared;
  return Object.freeze({
    x: point.x + positionChange.x * valueBasis + tangentChange.x * adjustmentLength * tangentBasis,
    z: point.z + positionChange.z * valueBasis + tangentChange.z * adjustmentLength * tangentBasis,
    elevationMeters: point.elevationMeters + positionChange.elevationMeters * valueBasis +
      tangentChange.elevationPerMeter * adjustmentLength * tangentBasis,
  });
};

const closeLoopRoute = (points: readonly TrackPoint[], projection: TrackProjection): readonly TrackPoint[] => {
  if (!isLoopRoute(points, projection)) return points;
  const local = points.map((point) => toLocalPoint(point, projection));
  const distances = routeDistances(points);
  const totalDistance = distances[distances.length - 1];
  const adjustmentLength = Math.min(loopClosureAdjustmentLengthMeters, totalDistance / 3);
  const start = local[0];
  const end = local[local.length - 1];
  const lookahead = Math.min(loopEndpointLookaheadMeters, totalDistance / 4);
  const startTangent = endpointTangent(start, localPointAtDistance(local, distances, lookahead))!;
  const endTangent = endpointTangent(localPointAtDistance(local, distances, totalDistance - lookahead), end)!;
  const averageHeadingX = startTangent.x + endTangent.x;
  const averageHeadingZ = startTangent.z + endTangent.z;
  const averageHeadingLength = Math.hypot(averageHeadingX, averageHeadingZ);
  if (averageHeadingLength <= 1e-6) return points;

  const targetTangent: EndpointTangent = Object.freeze({
    x: averageHeadingX / averageHeadingLength,
    z: averageHeadingZ / averageHeadingLength,
    elevationPerMeter: (startTangent.elevationPerMeter + endTangent.elevationPerMeter) / 2,
  });
  const closurePoint: LocalPoint = Object.freeze({
    x: (start.x + end.x) / 2,
    z: (start.z + end.z) / 2,
    elevationMeters: (start.elevationMeters + end.elevationMeters) / 2,
  });
  const startPositionChange: LocalPoint = Object.freeze({
    x: closurePoint.x - start.x,
    z: closurePoint.z - start.z,
    elevationMeters: closurePoint.elevationMeters - start.elevationMeters,
  });
  const endPositionChange: LocalPoint = Object.freeze({
    x: closurePoint.x - end.x,
    z: closurePoint.z - end.z,
    elevationMeters: closurePoint.elevationMeters - end.elevationMeters,
  });
  const startTangentChange: EndpointTangent = Object.freeze({
    x: targetTangent.x - startTangent.x,
    z: targetTangent.z - startTangent.z,
    elevationPerMeter: targetTangent.elevationPerMeter - startTangent.elevationPerMeter,
  });
  const endTangentChange: EndpointTangent = Object.freeze({
    x: endTangent.x - targetTangent.x,
    z: endTangent.z - targetTangent.z,
    elevationPerMeter: endTangent.elevationPerMeter - targetTangent.elevationPerMeter,
  });
  if (Math.hypot(startPositionChange.x, startPositionChange.z) <= 1e-8 &&
    Math.abs(startPositionChange.elevationMeters) <= 1e-8 &&
    Math.hypot(startTangentChange.x, startTangentChange.z) <= 1e-8 &&
    Math.abs(startTangentChange.elevationPerMeter) <= 1e-8) return points;

  const sourcePointAtDistance = new Map(distances.map((distance, index) => [distance, local[index]]));
  const sampleDistances = new Set(distances);
  for (let distance = loopClosureSampleSpacingMeters; distance < adjustmentLength; distance += loopClosureSampleSpacingMeters) {
    sampleDistances.add(distance);
    sampleDistances.add(totalDistance - distance);
  }
  const adjusted = [...sampleDistances].sort((first, second) => first - second).map((distance) => {
    const point = sourcePointAtDistance.get(distance) ?? localPointAtDistance(local, distances, distance);
    const distanceFromStart = distance;
    if (distanceFromStart <= adjustmentLength) {
      return adjustEndpoint(
        point,
        startPositionChange,
        startTangentChange,
        distanceFromStart / adjustmentLength,
        adjustmentLength,
      );
    }
    const distanceFromEnd = totalDistance - distance;
    if (distanceFromEnd <= adjustmentLength) {
      return adjustEndpoint(
        point,
        endPositionChange,
        endTangentChange,
        distanceFromEnd / adjustmentLength,
        adjustmentLength,
      );
    }
    return point;
  });
  return Object.freeze(adjusted.map((point) => fromLocalPoint(point, projection)));
};

export const applyDemElevations = (
  points: readonly TrackPoint[],
  elevationAt: (latitude: number, longitude: number) => number | null,
): readonly TrackPoint[] => {
  const samples = points.map((point) => {
    const elevation = elevationAt(point.latitude, point.longitude);
    return elevation !== null && Number.isFinite(elevation) ? elevation : null;
  });
  const knownIndices = samples.flatMap((elevation, index) => elevation === null ? [] : [index]);
  if (knownIndices.length === 0) return points;
  const distances = routeDistances(points);
  const previousKnown = new Array<number>(samples.length);
  const nextKnown = new Array<number>(samples.length);
  let lastKnown = -1;
  for (let index = 0; index < samples.length; index += 1) {
    if (samples[index] !== null) lastKnown = index;
    previousKnown[index] = lastKnown;
  }
  lastKnown = -1;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    if (samples[index] !== null) lastKnown = index;
    nextKnown[index] = lastKnown;
  }
  const elevations = samples.map((elevation, index) => {
    if (elevation !== null) return elevation;
    const leftIndex = previousKnown[index];
    const rightIndex = nextKnown[index];
    if (leftIndex === -1 || rightIndex === -1) {
      return points[index].elevationMeters;
    }
    if (leftIndex === rightIndex) {
      return samples[leftIndex] ?? points[index].elevationMeters;
    }
    const span = distances[rightIndex] - distances[leftIndex];
    if (span > maximumDemInterpolationGapMeters) return points[index].elevationMeters;
    const ratio = span === 0 ? (index - leftIndex) / (rightIndex - leftIndex) : (distances[index] - distances[leftIndex]) / span;
    return samples[leftIndex]! + (samples[rightIndex]! - samples[leftIndex]!) * ratio;
  });
  return Object.freeze(points.map((point, index) => Object.freeze({ ...point, elevationMeters: elevations[index] })));
};

export const smoothTrackGradients = (
  points: readonly TrackPoint[],
  maximumTransitionLengthMeters = Number.POSITIVE_INFINITY,
): readonly TrackPoint[] => {
  if (points.length < 3 || maximumTransitionLengthMeters <= 0) return points;
  const distances = routeDistances(points);
  const lengths = points.slice(1).map((_point, index) => distances[index + 1] - distances[index]);
  const gradients = lengths.map((length, index) => length === 0
    ? 0
    : ((points[index + 1].elevationMeters - points[index].elevationMeters) / length) * 100);
  const totalDistance = distances[distances.length - 1];
  if (totalDistance <= 0) return points;
  const transitions = new Array<Readonly<{ start: number; end: number; from: number; to: number }> | null>(points.length).fill(null);
  const sampleDistances = [...distances];
  for (let index = 1; index < points.length - 1; index += 1) {
    const halfLength = Math.min(
      maximumTransitionLengthMeters / 2,
      lengths[index - 1] * smoothingSegmentFraction,
      lengths[index] * smoothingSegmentFraction,
    );
    if (halfLength <= 0 || Math.abs(gradients[index] - gradients[index - 1]) < 1e-8) continue;
    const transition = Object.freeze({
      start: distances[index] - halfLength,
      end: distances[index] + halfLength,
      from: gradients[index - 1],
      to: gradients[index],
    });
    transitions[index] = transition;
    sampleDistances.push(transition.start, transition.end);
    const segmentCount = Math.max(2, Math.ceil((transition.end - transition.start) / 1));
    for (let sampleIndex = 1; sampleIndex < segmentCount; sampleIndex += 1) {
      sampleDistances.push(transition.start + ((transition.end - transition.start) * sampleIndex) / segmentCount);
    }
  }
  if (transitions.every((transition) => transition === null)) return points;

  const sortedDistances = Array.from(new Set(sampleDistances)).sort((left, right) => left - right);
  const segmentAtDistance = (distance: number): number => {
    let low = 0;
    let high = distances.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (distances[middle + 1] < distance) low = middle + 1;
      else high = middle;
    }
    return Math.min(low, gradients.length - 1);
  };
  const gradientAt = (distance: number): number => {
    const segmentIndex = segmentAtDistance(distance);
    const atLeftBoundary = transitions[segmentIndex];
    if (atLeftBoundary !== null && distance <= atLeftBoundary.end) {
      const progress = (distance - atLeftBoundary.start) / (atLeftBoundary.end - atLeftBoundary.start);
      return atLeftBoundary.from + (atLeftBoundary.to - atLeftBoundary.from) * progress;
    }
    const atRightBoundary = transitions[segmentIndex + 1];
    if (atRightBoundary !== null && distance >= atRightBoundary.start) {
      const progress = (distance - atRightBoundary.start) / (atRightBoundary.end - atRightBoundary.start);
      return atRightBoundary.from + (atRightBoundary.to - atRightBoundary.from) * progress;
    }
    return gradients[segmentIndex];
  };
  const pointAtDistance = (distance: number, elevationMeters: number): TrackPoint => {
    if (distance <= distances[0]) return Object.freeze({ ...points[0], elevationMeters });
    if (distance >= totalDistance) return Object.freeze({ ...points[points.length - 1], elevationMeters });
    const segmentIndex = segmentAtDistance(distance);
    const start = points[segmentIndex];
    const end = points[segmentIndex + 1];
    const length = distances[segmentIndex + 1] - distances[segmentIndex];
    const ratio = length <= 0 ? 0 : (distance - distances[segmentIndex]) / length;
    const longitudeDelta = ((end.longitude - start.longitude + 540) % 360) - 180;
    return Object.freeze({
      latitude: start.latitude + (end.latitude - start.latitude) * ratio,
      longitude: normalizeLongitude(start.longitude + longitudeDelta * ratio),
      elevationMeters,
    });
  };

  let elevation = points[0].elevationMeters;
  const smoothed = [pointAtDistance(sortedDistances[0], elevation)];
  for (let index = 1; index < sortedDistances.length; index += 1) {
    const start = sortedDistances[index - 1];
    const end = sortedDistances[index];
    elevation += ((gradientAt(start) + gradientAt(end)) / 2) * (end - start) / 100;
    smoothed.push(pointAtDistance(end, elevation));
  }
  return Object.freeze(smoothed);
};

export const smoothTrack = (
  track: Track,
  options: TrackSmoothingOptions,
  context: TrackSmoothingContext,
  spiralFitParameters: SpiralFitParameters = defaultSpiralFitParameters,
): Track => {
  let points = track.points;
  if (options.removeAnomalies) {
    points = removeObviousAnomalies(points, context.roads ?? [], context.projection);
  }
  if (options.simplifyByTriangleArea) {
    points = removeSmallestAreaPoints(points);
  }
  if (options.minimumPointSpacing) {
    points = enforceMinimumPointSpacing(points);
  }
  if (options.alignToRoads && context.roads !== undefined) {
    points = alignTrackPointsToRoads(points, context.roads, context.projection);
  }
  if (options.minimumTurnRadius) {
    points = enforceMinimumTurnRadius(points, context.projection);
  }
  if (options.fitStraightsAndSpirals) {
    points = fitTrackWithStraightsAndSpirals(points, context.projection, spiralFitParameters);
  }
  if (options.useDemElevations && context.elevationAt !== undefined) {
    points = applyDemElevations(points, context.elevationAt);
  }
  if (options.smoothGradient) {
    points = smoothTrackGradients(points);
  }
  if (Object.values(options).some(Boolean)) {
    points = closeLoopRoute(points, context.projection);
  }
  if (points === track.points) return track;
  return Object.freeze({ name: track.name, points });
};