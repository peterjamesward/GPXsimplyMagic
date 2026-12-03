import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "./gpx";
import type { OpenStreetMapRoad, RoadDrivingSide } from "./openStreetMap";
import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import { getMetersPerDegreeLongitude, metersPerDegreeLatitude } from "./geography";
import { resolveMissingTrackElevations } from "./trackElevations";
import { closeLoopRoute, isLoopRoute } from "./trackLoopClosure";
import { fromLocalPoint, routeDistances, toLocalPoint, type LocalPoint } from "./trackSmoothingCoordinates";
import { createQuadraticElevationBSpline } from "./elevationSpline";
import {
  fitTrackWithStraightsAndSpirals,
  type RoadSpatialIndex,
} from "./trackSpiralFit";

export type LaneAlignment = "left" | "centre" | "right";
export type LaneAlignmentPreference = LaneAlignment | "country";
export type TrackSmoothingOption = "alignToRoads" | "useDemElevations";
export type TrackSmoothingOptions = Readonly<{
  alignToRoads: boolean;
  useDemElevations: boolean;
  laneAlignment: LaneAlignmentPreference;
}>;
export type TrackSmoothingContext = Readonly<{
  projection: TrackProjection;
  roads?: readonly OpenStreetMapRoad[];
  drivingSide?: RoadDrivingSide | null;
  elevationAt?: (latitude: number, longitude: number) => number | null;
}>;
export type TrackSmoothingResult = Readonly<{
  track: Track;
  reversalAnalysisAvailable: boolean;
  reversalDistancesMeters: readonly number[];
}>;

type Bounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type RoadSegment = Readonly<Bounds & {
  index: number;
  roadIndex: number;
  distanceAlongRoadMeters: number;
  start: Readonly<{ x: number; z: number }>;
  end: Readonly<{ x: number; z: number }>;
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
type RoadAnalysisIndex = Readonly<{ findProgress: RoadProgressIndex; findNearest: RoadSpatialIndex }>;
type RoadElevationSample = Readonly<{
  routeIndex: number;
  distanceAlongRoadMeters: number;
  elevationMeters: number;
}>;
type RoadTraversal = Readonly<{
  roadIndex: number;
  samples: readonly RoadElevationSample[];
}>;

export const defaultTrackSmoothingOptions: TrackSmoothingOptions = Object.freeze({
  alignToRoads: false,
  useDemElevations: false,
  laneAlignment: "country",
});

export const maximumAveragePointSpacingMeters = 5;
const roadSnapDistanceMeters = 5;
const roadLeafSize = 12;
const maximumDemInterpolationGapMeters = 100;
const anomalyRoadReturnToleranceMeters = 1;
const roadReversalSearchRadiusMeters = 5;
const minimumRepeatedRoadOverlapMeters = 5;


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
  if (points.length < 3) return points;

  const totalDistanceMeters = points.slice(1).reduce(
    (total, point, index) => total + getTrackSegmentDistanceMeters(points[index], point),
    0,
  );
  const targetPointCount = Math.max(2, Math.ceil(totalDistanceMeters / maximumAveragePointSpacingMeters) + 1);
  if (points.length <= targetPointCount) return points;

  const longitudes = getContinuousLongitudes(points);
  const centerLatitude = points.reduce((total, point) => total + point.latitude, 0) / points.length;
  const centerLongitude = longitudes.reduce((total, longitude) => total + longitude, 0) / points.length;
  const longitudeScale = -getMetersPerDegreeLongitude(centerLatitude) / metersPerDegreeLatitude;
  const localPoints = points.map((point, index): LocalPoint => Object.freeze({
    x: (longitudes[index] - centerLongitude) * longitudeScale * metersPerDegreeLatitude,
    z: (point.latitude - centerLatitude) * metersPerDegreeLatitude,
    elevationMeters: point.elevationMeters ?? 0,
  }));
  const maximumRemovals = points.length - targetPointCount;
  const candidates = points.slice(1, -1)
    .map((_point, index) => index + 1)
    .map((index) => Object.freeze({
      index,
      area: triangleArea3d(localPoints[index - 1], localPoints[index], localPoints[index + 1]),
    }))
    .sort((first, second) => first.area - second.area || first.index - second.index);
  const removed = new Set<number>();
  for (const candidate of candidates) {
    if (removed.size >= maximumRemovals) break;
    if (!removed.has(candidate.index - 1) && !removed.has(candidate.index + 1)) removed.add(candidate.index);
  }
  return removed.size === 0
    ? points
    : Object.freeze(points.filter((_point, index) => !removed.has(index)));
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
  const maximumDistanceSquared = roadReversalSearchRadiusMeters * roadReversalSearchRadiusMeters;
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

const findRoadTraversals = (
  points: readonly TrackPoint[],
  roadLookup: RoadAnalysisIndex | null,
  projection: TrackProjection,
): readonly RoadTraversal[] => {
  if (points.length < 2 || roadLookup === null) return Object.freeze([]);
  const traversals: RoadTraversal[] = [];
  let samples: RoadElevationSample[] = [];
  let roadIndex = -1;
  let direction = 0;

  const finishTraversal = (): void => {
    if (samples.length >= 2) {
      const orderedSamples = [...samples].sort((first, second) => first.distanceAlongRoadMeters - second.distanceAlongRoadMeters);
      traversals.push(Object.freeze({ roadIndex, samples: Object.freeze(orderedSamples) }));
    }
    samples = [];
    roadIndex = -1;
    direction = 0;
  };

  points.forEach((point, routeIndex) => {
    const match = roadLookup.findProgress(toLocalPoint(point, projection));
    if (match === null || match.distanceMeters > roadSnapDistanceMeters) {
      finishTraversal();
      return;
    }

    const sample = Object.freeze({
      routeIndex,
      distanceAlongRoadMeters: match.distanceAlongRoadMeters,
      elevationMeters: point.elevationMeters ?? 0,
    });
    if (roadIndex !== -1 && roadIndex !== match.roadIndex) finishTraversal();
    if (samples.length === 0) {
      roadIndex = match.roadIndex;
      samples.push(sample);
      return;
    }

    const previous = samples[samples.length - 1];
    const progressChange = sample.distanceAlongRoadMeters - previous.distanceAlongRoadMeters;
    const progressDirection = Math.abs(progressChange) < 0.25 ? 0 : Math.sign(progressChange);
    if (direction !== 0 && progressDirection !== 0 && progressDirection !== direction) {
      finishTraversal();
      roadIndex = match.roadIndex;
      samples.push(previous, sample);
      direction = progressDirection;
      return;
    }

    samples.push(sample);
    if (progressDirection !== 0) direction = progressDirection;
  });
  finishTraversal();
  return Object.freeze(traversals);
};

const interpolateRoadElevation = (samples: readonly RoadElevationSample[], station: number): number => {
  let lowerIndex = 0;
  let upperIndex = samples.length - 1;
  while (upperIndex - lowerIndex > 1) {
    const middleIndex = Math.floor((lowerIndex + upperIndex) / 2);
    if (samples[middleIndex].distanceAlongRoadMeters <= station) lowerIndex = middleIndex;
    else upperIndex = middleIndex;
  }
  const lower = samples[lowerIndex];
  const upper = samples[upperIndex];
  const stationSpan = upper.distanceAlongRoadMeters - lower.distanceAlongRoadMeters;
  if (stationSpan <= 1e-6) return (lower.elevationMeters + upper.elevationMeters) / 2;
  const ratio = (station - lower.distanceAlongRoadMeters) / stationSpan;
  return lower.elevationMeters + (upper.elevationMeters - lower.elevationMeters) * ratio;
};

const reconcileRepeatedRoadElevations = (
  points: readonly TrackPoint[],
  roadIndex: RoadAnalysisIndex | null,
  projection: TrackProjection,
): readonly TrackPoint[] => {
  if (roadIndex === null || points.every((point) => point.elevationMeters === null)) return points;
  const traversalsByRoad = new Map<number, RoadTraversal[]>();
  findRoadTraversals(points, roadIndex, projection).forEach((traversal) => {
    const roadTraversals = traversalsByRoad.get(traversal.roadIndex) ?? [];
    roadTraversals.push(traversal);
    traversalsByRoad.set(traversal.roadIndex, roadTraversals);
  });
  const adjustedElevations = new Map<number, Readonly<{ total: number; count: number }>>();

  traversalsByRoad.forEach((traversals) => {
    traversals.forEach((traversal) => {
      const start = traversal.samples[0].distanceAlongRoadMeters;
      const end = traversal.samples.at(-1)!.distanceAlongRoadMeters;
      const matchingTraversals = traversals.filter((other) => {
        if (other === traversal) return false;
        const otherStart = other.samples[0].distanceAlongRoadMeters;
        const otherEnd = other.samples.at(-1)!.distanceAlongRoadMeters;
        return Math.min(end, otherEnd) - Math.max(start, otherStart) >= minimumRepeatedRoadOverlapMeters;
      });
      if (matchingTraversals.length === 0) return;

      traversal.samples.forEach((sample) => {
        const peers = matchingTraversals.filter((other) => {
          const otherStart = other.samples[0].distanceAlongRoadMeters;
          const otherEnd = other.samples.at(-1)!.distanceAlongRoadMeters;
          return sample.distanceAlongRoadMeters >= otherStart && sample.distanceAlongRoadMeters <= otherEnd;
        });
        if (peers.length === 0) return;
        const total = [traversal, ...peers].reduce(
          (sum, other) => sum + interpolateRoadElevation(other.samples, sample.distanceAlongRoadMeters),
          0,
        );
        const previous = adjustedElevations.get(sample.routeIndex) ?? { total: 0, count: 0 };
        adjustedElevations.set(sample.routeIndex, Object.freeze({
          total: previous.total + total / (peers.length + 1),
          count: previous.count + 1,
        }));
      });
    });
  });

  if (adjustedElevations.size === 0) return points;
  return Object.freeze(points.map((point, index) => {
    const adjustment = adjustedElevations.get(index);
    return adjustment === undefined
      ? point
      : Object.freeze({ ...point, elevationMeters: adjustment.total / adjustment.count });
  }));
};

const analyzeAnomalies = (
  points: readonly TrackPoint[],
  roadIndex: RoadAnalysisIndex | null,
  projection: TrackProjection,
): Readonly<{ retainedIndices: readonly number[]; reversalDistancesMeters: readonly number[] }> => {
  if (points.length < 3 || roadIndex === null) {
    return { retainedIndices: Object.freeze(points.map((_point, index) => index)), reversalDistancesMeters: Object.freeze([]) };
  }

  const cumulativeDistances = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulativeDistances.push(cumulativeDistances[index - 1] + getTrackSegmentDistanceMeters(points[index - 1], points[index]));
  }
  const roadMatches = points.map((point) => roadIndex.findProgress(toLocalPoint(point, projection)));
  const removedIndices = new Set<number>();
  const reversalDistancesMeters = new Set<number>();

  for (let startIndex = 0; startIndex < points.length; startIndex += 1) {
    const startMatch = roadMatches[startIndex];
    if (startMatch === null) continue;
    let endIndex = startIndex + 1;
    while (endIndex < points.length && roadMatches[endIndex] === null) endIndex += 1;
    const endMatch = roadMatches[endIndex];
    if (endIndex > startIndex + 1 && endMatch !== undefined && endMatch !== null &&
      endMatch.roadIndex === startMatch.roadIndex &&
      Math.abs(endMatch.distanceAlongRoadMeters - startMatch.distanceAlongRoadMeters) <= anomalyRoadReturnToleranceMeters) {
      reversalDistancesMeters.add(cumulativeDistances[startIndex]);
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
        if (startPosition >= 0) {
          reversalDistancesMeters.add(cumulativeDistances[backtrackStartIndex]);
          retainedIndices.splice(startPosition + 1);
        }
        retainedIndices.push(index);
        backtrackStartIndex = null;
        continue;
      }
    }
    retainedIndices.push(index);
  }

  return Object.freeze({
    retainedIndices: Object.freeze(retainedIndices),
    reversalDistancesMeters: Object.freeze([...reversalDistancesMeters].sort((first, second) => first - second)),
  });
};

export const getMappedRoadReversalDistances = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): readonly number[] => analyzeAnomalies(
  points,
  createRoadAnalysisIndex(roads, projection),
  projection,
).reversalDistancesMeters;

export const removeObviousAnomalies = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[] = [],
  projection?: TrackProjection,
): readonly TrackPoint[] => {
  if (projection === undefined) return points;
  const result = analyzeAnomalies(points, createRoadAnalysisIndex(roads, projection), projection);
  return result.retainedIndices.length === points.length
    ? points
    : Object.freeze(result.retainedIndices.map((index) => points[index]));
};

const nearestRoadPoint = (
  point: Readonly<{ x: number; z: number }>,
  tree: RoadNode,
  maximumDistance: number,
  direction?: Readonly<{ x: number; z: number }>,
): Readonly<{ x: number; z: number }> | null => {
  let nearest: Readonly<{ x: number; z: number }> | null = null;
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

const createRoadAnalysisIndex = (
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): RoadAnalysisIndex | null => {
  const tree = createRoadTree(roads, projection);
  if (tree === null) return null;
  const findNearest: RoadSpatialIndex = (point, maximumDistanceMeters = Number.POSITIVE_INFINITY, direction) => {
    if (maximumDistanceMeters < 0 || Number.isNaN(maximumDistanceMeters) ||
      !Number.isFinite(point.x) || !Number.isFinite(point.z)) return null;
    const nearest = nearestRoadPoint(point, tree, maximumDistanceMeters, direction);
    return nearest === null
      ? null
      : Object.freeze({ ...nearest, distanceMeters: Math.hypot(nearest.x - point.x, nearest.z - point.z) });
  };
  return Object.freeze({
    findNearest,
    findProgress: (point) => findUniqueRoadProgress(point, tree),
  });
};

export const createRoadSpatialIndex = (
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): RoadSpatialIndex => createRoadAnalysisIndex(roads, projection)?.findNearest ?? (() => null);

const snapPointsToRoads = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  findRoad: RoadSpatialIndex,
): readonly TrackPoint[] => {
  let changed = false;
  const adjusted = points.map((point) => {
    const local = toLocalPoint(point, projection);
    const road = findRoad(local, roadSnapDistanceMeters);
    if (road === null || Math.hypot(road.x - local.x, road.z - local.z) <= 1e-6) return point;
    changed = true;
    return fromLocalPoint({ ...local, x: road.x, z: road.z }, projection);
  });
  return changed ? Object.freeze(adjusted) : points;
};

export const alignTrackPointsToRoads = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): readonly TrackPoint[] => {
  if (roads.length === 0) return points;
  return snapPointsToRoads(points, projection, createRoadSpatialIndex(roads, projection));
};

const smoothRouteElevations = (points: readonly TrackPoint[]): readonly TrackPoint[] => {
  if (points.length === 0) return points;
  const resolvedPoints = resolveMissingTrackElevations(points);
  if (resolvedPoints.every((point) => point.elevationMeters === null)) return points;
  const distances = routeDistances(points);
  const elevationAtDistance = createQuadraticElevationBSpline(
    distances,
    resolvedPoints.map(({ elevationMeters }) => elevationMeters!),
  );
  return Object.freeze(points.map((point, index) => Object.freeze({
    ...point,
    elevationMeters: elevationAtDistance(distances[index]),
  })));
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

export const createTrackProposal = (
  track: Track,
  options: TrackSmoothingOptions,
  context: TrackSmoothingContext,
): TrackSmoothingResult => {
  const roads = context.roads ?? [];
  const laneAlignment = options.laneAlignment === "country"
    ? context.drivingSide ?? null
    : options.laneAlignment;
  const roadIndex = roads.length === 0 ? null : createRoadAnalysisIndex(roads, context.projection);
  const resolvedInput = resolveMissingTrackElevations(track.points, context.elevationAt);
  const anomalyAnalysis = analyzeAnomalies(resolvedInput, roadIndex, context.projection);
  let points: readonly TrackPoint[] = anomalyAnalysis.retainedIndices.map((index) => resolvedInput[index]);
  points = removeSmallestAreaPoints(points);
  if (options.alignToRoads && roadIndex !== null) {
    points = snapPointsToRoads(points, context.projection, roadIndex.findNearest);
  }
  const shouldCloseLoop = isLoopRoute(points, context.projection);
  const baselineReversalCount = analyzeAnomalies(points, roadIndex, context.projection).reversalDistancesMeters.length;
  const fittedPoints = fitTrackWithStraightsAndSpirals(
    points,
    context.projection,
    options.alignToRoads ? roadIndex?.findNearest : undefined,
    laneAlignment,
  );
  points = analyzeAnomalies(fittedPoints, roadIndex, context.projection).reversalDistancesMeters.length > baselineReversalCount
    ? fitTrackWithStraightsAndSpirals(
      points,
      context.projection,
      options.alignToRoads ? roadIndex?.findNearest : undefined,
      laneAlignment,
      false,
    )
    : fittedPoints;
  if (options.useDemElevations && context.elevationAt !== undefined) {
    points = applyDemElevations(points, context.elevationAt);
  }
  points = resolveMissingTrackElevations(points, context.elevationAt);
  const hasElevationData = points.some((point) => point.elevationMeters !== null);
  points = smoothRouteElevations(points);
  points = closeLoopRoute(points, context.projection, shouldCloseLoop);
  points = reconcileRepeatedRoadElevations(points, roadIndex, context.projection);
  if (!hasElevationData) {
    points = Object.freeze(points.map((point) => Object.freeze({ ...point, elevationMeters: null })));
  }
  return Object.freeze({
    track: Object.freeze({ name: track.name, points }),
    reversalAnalysisAvailable: roads.length > 0,
    reversalDistancesMeters: anomalyAnalysis.reversalDistancesMeters,
  });
};

export const smoothTrack = (
  track: Track,
  options: TrackSmoothingOptions,
  context: TrackSmoothingContext,
): Track => createTrackProposal(track, options, context).track;