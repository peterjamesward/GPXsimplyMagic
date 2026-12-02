import { getTrackSegmentDistanceMeters, type Track, type TrackPoint } from "./gpx";
import type { OpenStreetMapRoad } from "./openStreetMap";
import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import {
  defaultSpiralFitParameters,
  fitTrackWithStraightsAndSpirals,
  type SpiralFitParameters,
} from "./trackSpiralFit";
import { interpolateTrackPoints } from "./trackInterpolation";

export type TrackSmoothingOption = "removeAnomalies" | "simplifyByTriangleArea" | "minimumPointSpacing" | "alignToRoads" | "useDemElevations" | "minimumTurnRadius" | "fitStraightsAndSpirals" | "smoothGradient";
export type TrackSectionCorrectionOption = TrackSmoothingOption | "smoothHairpin";
export type TrackSmoothingOptions = Readonly<Record<TrackSmoothingOption, boolean>>;
export type TrackSectionCorrection = Readonly<{
  id: string;
  option: TrackSectionCorrectionOption;
  sectionStartMeters: number;
  sectionEndMeters: number;
  strengthPercent: number;
}>;
export type TrackSmoothingContext = Readonly<{
  projection: TrackProjection;
  roads?: readonly OpenStreetMapRoad[];
  elevationAt?: (latitude: number, longitude: number) => number | null;
}>;

type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;
type Bounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type RoadSegment = Readonly<Bounds & {
  index: number;
  start: Readonly<{ x: number; z: number }>;
  end: Readonly<{ x: number; z: number }>;
  centerX: number;
  centerZ: number;
  roadDistanceMeters: number;
  road: OpenStreetMapRoad;
}>;
type RoadLeaf = Readonly<Bounds & { segments: readonly RoadSegment[] }>;
type RoadBranch = Readonly<Bounds & { left: RoadNode; right: RoadNode }>;
type RoadNode = RoadLeaf | RoadBranch;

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

export const minimumTurnRadiusMeters = 3;
export const maximumPointSpacingMeters = 10;
export const smoothingSegmentFraction = 1 / 3;
export const triangleAreaRemovalFraction = 0.05;

const roadSnapDistanceMeters = 5;
export const hairpinRoadSnapDistanceMeters = 5;
export const hairpinPointSpacingMeters = 2;
export const hairpinMinimumRadiusMeters = 3;
export const hairpinMaximumFitOffsetMeters = 2.25;
const hairpinMinimumRoadMatchRatio = 0.8;
const hairpinCurveWindowPaddingMeters = 20;
const hairpinCurveClusterGapMeters = 15;
const roadLeafSize = 12;
const maximumDemInterpolationGapMeters = 100;
const earthMetersPerDegree = 111_320;
const anomalyDirectionChangeDegrees = 120;
const anomalyDirectionChangeToleranceDegrees = 1e-9;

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

const getDirectionChangeDegrees = (previous: TrackPoint, current: TrackPoint, next: TrackPoint): number | null => {
  const projection: TrackProjection = {
    centerLatitude: current.latitude,
    centerLongitude: current.longitude,
    longitudeScale: -Math.cos((current.latitude * Math.PI) / 180),
    sceneUnitsPerMeter: 1,
  };
  const previousLocal = toLocalPoint(previous, projection);
  const currentLocal = toLocalPoint(current, projection);
  const nextLocal = toLocalPoint(next, projection);
  const incomingX = currentLocal.x - previousLocal.x;
  const incomingZ = currentLocal.z - previousLocal.z;
  const outgoingX = nextLocal.x - currentLocal.x;
  const outgoingZ = nextLocal.z - currentLocal.z;
  const incomingLength = Math.hypot(incomingX, incomingZ);
  const outgoingLength = Math.hypot(outgoingX, outgoingZ);
  if (incomingLength <= 1e-6 || outgoingLength <= 1e-6) return null;

  const cosine = (incomingX * outgoingX + incomingZ * outgoingZ) / (incomingLength * outgoingLength);
  return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
};

const analyzeAnomalies = (points: readonly TrackPoint[]): Readonly<{
  retainedIndices: readonly number[];
  removedCount: number;
}> => {
  if (points.length < 3) return { retainedIndices: points.map((_point, index) => index), removedCount: 0 };

  const retainedIndices: number[] = [];
  let removedCount = 0;
  points.forEach((_point, index) => {
    retainedIndices.push(index);
    while (retainedIndices.length >= 3) {
      const lastIndex = retainedIndices.length - 1;
      const previous = points[retainedIndices[lastIndex - 2]];
      const current = points[retainedIndices[lastIndex - 1]];
      const next = points[retainedIndices[lastIndex]];
      const directionChange = getDirectionChangeDegrees(previous, current, next);
      if (
        directionChange === null ||
        directionChange <= anomalyDirectionChangeDegrees + anomalyDirectionChangeToleranceDegrees
      ) {
        break;
      }

      retainedIndices[lastIndex - 1] = retainedIndices[lastIndex];
      retainedIndices.pop();
      removedCount += 1;
    }
  });
  return { retainedIndices, removedCount };
};

export const getObviousAnomalyCount = (points: readonly TrackPoint[]): number => analyzeAnomalies(points).removedCount;

export const removeObviousAnomalies = (points: readonly TrackPoint[]): readonly TrackPoint[] => {
  const result = analyzeAnomalies(points);
  return result.removedCount === 0
    ? points
    : Object.freeze(result.retainedIndices.map((index) => points[index]));
};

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

export const interpolateTrackAtSpacing = (
  points: readonly TrackPoint[],
  maximumSpacingMeters: number,
  strictlyBelow = false,
): readonly TrackPoint[] => {
  if (points.length < 2 || !Number.isFinite(maximumSpacingMeters) || maximumSpacingMeters <= 0) return points;

  const interpolated: TrackPoint[] = [points[0]];
  let insertedPoints = false;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const segmentLength = getTrackSegmentDistanceMeters(start, end);
    const subdivisions = strictlyBelow
      ? Math.floor((segmentLength + 1e-9) / maximumSpacingMeters) + 1
      : Math.max(1, Math.ceil(segmentLength / maximumSpacingMeters));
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
      interpolated.push(Object.freeze({
        latitude: start.latitude + (end.latitude - start.latitude) * ratio,
        longitude: longitude < -180 || longitude > 180 ? normalizeLongitude(longitude) : longitude,
        elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * ratio,
      }));
    }
    interpolated.push(end);
  }

  return insertedPoints ? Object.freeze(interpolated) : points;
};

export const enforceMinimumPointSpacing = (points: readonly TrackPoint[]): readonly TrackPoint[] =>
  interpolateTrackAtSpacing(points, maximumPointSpacingMeters, true);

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
  roads.forEach((road) => {
    let roadDistanceMeters = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const start = toLocalRoadPoint(road.points[index], projection);
      const end = toLocalRoadPoint(road.points[index + 1], projection);
      const segmentLength = Math.hypot(end.x - start.x, end.z - start.z);
      segments.push(Object.freeze({
        index: segments.length,
        start,
        end,
        minX: Math.min(start.x, end.x),
        maxX: Math.max(start.x, end.x),
        minZ: Math.min(start.z, end.z),
        maxZ: Math.max(start.z, end.z),
        centerX: (start.x + end.x) / 2,
        centerZ: (start.z + end.z) / 2,
        roadDistanceMeters,
        road,
      }));
      roadDistanceMeters += segmentLength;
    }
  });
  return segments.length === 0 ? null : buildRoadTree(segments);
};

export type RoadSpatialMatch = Readonly<{
  point: Readonly<{ x: number; z: number }>;
  distanceMeters: number;
  roadDistanceMeters: number;
  road: OpenStreetMapRoad;
}>;

export type RoadSpatialIndex = Readonly<{
  nearest: (point: Readonly<{ x: number; z: number }>, maximumDistance: number) => RoadSpatialMatch | null;
  nearby: (point: Readonly<{ x: number; z: number }>, maximumDistance: number, maximumMatches?: number) => readonly RoadSpatialMatch[];
}>;

const nearbyRoadMatches = (
  point: Readonly<{ x: number; z: number }>,
  tree: RoadNode,
  maximumDistance: number,
  maximumMatches: number,
): readonly RoadSpatialMatch[] => {
  const maximumDistanceSquared = maximumDistance * maximumDistance;
  const candidates: (RoadSpatialMatch & Readonly<{ segmentIndex: number }>)[] = [];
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
        const candidate = { x: segment.start.x + dx * progress, z: segment.start.z + dz * progress };
        const distanceSquared = (point.x - candidate.x) ** 2 + (point.z - candidate.z) ** 2;
        if (distanceSquared <= maximumDistanceSquared) {
          candidates.push(Object.freeze({
            point: Object.freeze(candidate),
            distanceMeters: Math.sqrt(distanceSquared),
            roadDistanceMeters: segment.roadDistanceMeters + Math.hypot(dx, dz) * progress,
            road: segment.road,
            segmentIndex: segment.index,
          }));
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
  const nearby: (RoadSpatialMatch & Readonly<{ segmentIndex: number }>)[] = [];
  candidates.sort((left, right) => left.distanceMeters - right.distanceMeters || left.segmentIndex - right.segmentIndex)
    .forEach((candidate) => {
      const sameRoadPosition = nearby.some((selected) => selected.road === candidate.road &&
        Math.abs(selected.roadDistanceMeters - candidate.roadDistanceMeters) <= 8);
      if (!sameRoadPosition) nearby.push(candidate);
    });
  return Object.freeze(nearby
    .slice(0, Math.max(0, maximumMatches))
    .map(({ point: nearestPoint, distanceMeters, roadDistanceMeters, road }) => Object.freeze({
      point: nearestPoint,
      distanceMeters,
      roadDistanceMeters,
      road,
    })));
};

export const createRoadSpatialIndex = (
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): RoadSpatialIndex => {
  const tree = createRoadTree(roads, projection);
  return Object.freeze({
    nearest: (point, maximumDistance) => tree === null
      ? null
      : nearbyRoadMatches(point, tree, maximumDistance, 1)[0] ?? null,
    nearby: (point, maximumDistance, maximumMatches = 8) => tree === null
      ? Object.freeze([])
      : nearbyRoadMatches(point, tree, maximumDistance, maximumMatches),
  });
};

const connectedRoadTransitionCost = (
  previous: RoadSpatialMatch,
  next: RoadSpatialMatch,
  expectedDistanceMeters: number,
  projection: TrackProjection,
): number => {
  if (previous.road === next.road) {
    const distanceAlongRoad = Math.abs(next.roadDistanceMeters - previous.roadDistanceMeters);
    return Math.min(60, Math.abs(distanceAlongRoad - expectedDistanceMeters) * 4);
  }
  const previousEndpoints = [previous.road.points[0], previous.road.points.at(-1)].filter((point) => point !== undefined)
    .map((point) => toLocalRoadPoint(point, projection));
  const nextEndpoints = [next.road.points[0], next.road.points.at(-1)].filter((point) => point !== undefined)
    .map((point) => toLocalRoadPoint(point, projection));
  const closestEndpointDistance = previousEndpoints.reduce((minimum, first) => Math.min(
    minimum,
    ...nextEndpoints.map((second) => Math.hypot(first.x - second.x, first.z - second.z)),
  ), Number.POSITIVE_INFINITY);
  return closestEndpointDistance <= 12 ? 1.5 : 30;
};

type RoadPathState = Readonly<{ match: RoadSpatialMatch; cost: number; previousIndex: number }>;

const chooseContinuousRoadMatches = (
  candidates: readonly (readonly RoadSpatialMatch[])[],
  travelDistances: readonly number[],
  projection: TrackProjection,
): readonly (RoadSpatialMatch | null)[] => {
  const selected: (RoadSpatialMatch | null)[] = new Array(candidates.length).fill(null);
  let blockStart = 0;
  while (blockStart < candidates.length) {
    while (blockStart < candidates.length && candidates[blockStart].length === 0) blockStart += 1;
    if (blockStart >= candidates.length) break;
    let blockEnd = blockStart;
    while (blockEnd + 1 < candidates.length && candidates[blockEnd + 1].length > 0) blockEnd += 1;

    const layers: RoadPathState[][] = [];
    for (let pointIndex = blockStart; pointIndex <= blockEnd; pointIndex += 1) {
      const currentCandidates = candidates[pointIndex];
      const previousLayer = layers.at(-1);
      const expectedDistanceMeters = travelDistances[pointIndex - 1] ?? 0;
      const layer = currentCandidates.map((match): RoadPathState => {
        if (previousLayer === undefined) {
          return Object.freeze({ match, cost: match.distanceMeters, previousIndex: -1 });
        }
        let bestCost = Number.POSITIVE_INFINITY;
        let bestPreviousIndex = -1;
        previousLayer.forEach((previous, previousIndex) => {
          const cost = previous.cost + match.distanceMeters +
            connectedRoadTransitionCost(previous.match, match, expectedDistanceMeters, projection);
          if (cost < bestCost) {
            bestCost = cost;
            bestPreviousIndex = previousIndex;
          }
        });
        return Object.freeze({ match, cost: bestCost, previousIndex: bestPreviousIndex });
      });
      layers.push(layer);
    }

    let selectedIndex = layers.at(-1)?.reduce((best, state, index, layer) =>
      state.cost < layer[best].cost ? index : best,
    0) ?? 0;
    for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex -= 1) {
      const state = layers[layerIndex][selectedIndex];
      if (state === undefined) break;
      selected[blockStart + layerIndex] = state.match;
      selectedIndex = state.previousIndex;
    }
    blockStart = blockEnd + 1;
  }
  return Object.freeze(selected);
};

export const alignTrackPointsToContinuousRoads = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
  maximumSnapDistanceMeters = hairpinRoadSnapDistanceMeters,
): Readonly<{ points: readonly TrackPoint[]; matchedPointCount: number }> => {
  if (points.length === 0 || roads.length === 0) return Object.freeze({ points, matchedPointCount: 0 });
  const roadIndex = createRoadSpatialIndex(roads, projection);
  const localPoints = points.map((point) => toLocalPoint(point, projection));
  const candidates = localPoints.map((point) => roadIndex.nearby(point, maximumSnapDistanceMeters));
  const travelDistances = points.slice(1).map((point, index) => getTrackSegmentDistanceMeters(points[index], point));
  const matches = chooseContinuousRoadMatches(candidates, travelDistances, projection);
  let matchedPointCount = 0;
  const aligned = points.map((point, index) => {
    const match = matches[index];
    if (match === null || match === undefined) return point;
    matchedPointCount += 1;
    if (match.distanceMeters <= 1e-6) return point;
    return fromLocalPoint({ ...localPoints[index], ...match.point }, projection);
  });
  return Object.freeze({ points: Object.freeze(aligned), matchedPointCount });
};

export const alignTrackPointsToRoads = (
  points: readonly TrackPoint[],
  roads: readonly OpenStreetMapRoad[],
  projection: TrackProjection,
): readonly TrackPoint[] => {
  const roadIndex = createRoadSpatialIndex(roads, projection);
  if (roads.length === 0) return points;
  const adjusted = points.map((point) => {
    const local = toLocalPoint(point, projection);
    const roadMatch = roadIndex.nearest(local, roadSnapDistanceMeters);
    if (roadMatch === null || roadMatch.distanceMeters <= 1e-6) return point;
    return fromLocalPoint({ ...local, ...roadMatch.point }, projection);
  });
  return Object.freeze(adjusted);
};

export const smoothHairpinTrack = (
  points: readonly TrackPoint[],
  context: TrackSmoothingContext,
): readonly TrackPoint[] => {
  if (points.length < 3) return points;
  if (context.roads === undefined || context.roads.length === 0) {
    throw new Error("Hairpin smoothing needs mapped road centre lines; no road data is available for this section.");
  }

  const densePoints = interpolateTrackAtSpacing(points, hairpinPointSpacingMeters);
  const aligned = alignTrackPointsToContinuousRoads(
    densePoints,
    context.roads,
    context.projection,
    hairpinRoadSnapDistanceMeters,
  );
  if (aligned.matchedPointCount / densePoints.length < hairpinMinimumRoadMatchRatio) {
    throw new Error("Hairpin smoothing needs a continuous road match; too many route samples are outside 5 m of mapped roads.");
  }

  const distances = routeDistances(aligned.points);
  const curveRanges: { startDistanceMeters: number; endDistanceMeters: number }[] = [];
  let firstCurveIndex = -1;
  let lastCurveIndex = -1;
  const finishCurveRange = (): void => {
    if (firstCurveIndex < 0 || lastCurveIndex < 0) return;
    curveRanges.push({
      startDistanceMeters: Math.max(0, distances[firstCurveIndex] - hairpinCurveWindowPaddingMeters),
      endDistanceMeters: Math.min(distances.at(-1) ?? 0, distances[lastCurveIndex] + hairpinCurveWindowPaddingMeters),
    });
  };
  for (let index = 1; index < aligned.points.length - 1; index += 1) {
    const radius = getTrackPointTurnRadiusMeters(aligned.points, index) ?? Number.POSITIVE_INFINITY;
    if (radius <= 60) {
      if (firstCurveIndex < 0 || distances[index] - distances[lastCurveIndex] > hairpinCurveClusterGapMeters) {
        finishCurveRange();
        firstCurveIndex = index;
      }
      lastCurveIndex = index;
    } else if (firstCurveIndex >= 0 && distances[index] - distances[lastCurveIndex] > hairpinCurveClusterGapMeters) {
      finishCurveRange();
      firstCurveIndex = -1;
      lastCurveIndex = -1;
    }
  }
  finishCurveRange();

  const fitWindows = curveRanges.reduce<typeof curveRanges>((windows, range) => {
    const previous = windows.at(-1);
    if (previous !== undefined && range.startDistanceMeters <= previous.endDistanceMeters) {
      windows[windows.length - 1] = {
        ...previous,
        endDistanceMeters: Math.max(previous.endDistanceMeters, range.endDistanceMeters),
      };
    } else {
      windows.push(range);
    }
    return windows;
  }, []);
  const fitParameters = Object.freeze({
    maximumTranslationMeters: hairpinMaximumFitOffsetMeters,
    minimumRadiusMeters: hairpinMinimumRadiusMeters,
  });
  const output: TrackPoint[] = [aligned.points[0]];
  let cursorIndex = 0;
  fitWindows.forEach((window) => {
    let startIndex = cursorIndex + 1;
    while (startIndex < aligned.points.length - 1 && distances[startIndex] < window.startDistanceMeters) startIndex += 1;
    let endIndex = startIndex + 1;
    while (endIndex < aligned.points.length - 1 && distances[endIndex] < window.endDistanceMeters) endIndex += 1;
    if (endIndex <= startIndex + 1) return;
    output.push(...aligned.points.slice(cursorIndex + 1, startIndex + 1));
    const fitted = fitTrackWithStraightsAndSpirals(
      aligned.points.slice(startIndex, endIndex + 1),
      context.projection,
      fitParameters,
    );
    output.push(...fitted.slice(1));
    cursorIndex = endIndex;
  });
  output.push(...aligned.points.slice(cursorIndex + 1));
  return Object.freeze(output);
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
    points = removeObviousAnomalies(points);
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
  if (points === track.points) return track;
  return Object.freeze({ name: track.name, points, timestampedPointCount: track.timestampedPointCount });
};

const getTrackSectionIndices = (
  points: readonly TrackPoint[],
  correction: TrackSectionCorrection,
): readonly [number, number] | null => {
  const distances = routeDistances(points);
  let startIndex = 0;
  while (startIndex < distances.length - 1 && distances[startIndex + 1] <= correction.sectionStartMeters) {
    startIndex += 1;
  }
  let endIndex = startIndex + 1;
  while (endIndex < distances.length - 1 && distances[endIndex] < correction.sectionEndMeters) {
    endIndex += 1;
  }
  return endIndex <= startIndex + 1 ? null : Object.freeze([startIndex, endIndex]);
};

const createTrackSectionCorrectionProposal = (
  track: Track,
  correction: TrackSectionCorrection,
  context: TrackSmoothingContext,
  spiralFitParameters: SpiralFitParameters = defaultSpiralFitParameters,
): Track => {
  if (
    !Number.isFinite(correction.sectionStartMeters) ||
    !Number.isFinite(correction.sectionEndMeters) ||
    correction.sectionStartMeters < 0 ||
    correction.sectionEndMeters <= correction.sectionStartMeters ||
    track.points.length < 3
  ) return track;

  const indices = getTrackSectionIndices(track.points, correction);
  if (indices === null) return track;
  const [startIndex, endIndex] = indices;

  const sectionTrack: Track = Object.freeze({
    name: track.name,
    points: Object.freeze(track.points.slice(startIndex, endIndex + 1)),
    timestampedPointCount: track.timestampedPointCount,
  });
  const correctedPoints = correction.option === "smoothHairpin"
    ? smoothHairpinTrack(sectionTrack.points, context)
    : smoothTrack(sectionTrack, Object.freeze({
        ...defaultTrackSmoothingOptions,
        [correction.option]: true,
      }), context, spiralFitParameters).points;
  if (correctedPoints === sectionTrack.points || correctedPoints.length < 2) return track;

  return Object.freeze({
    name: track.name,
    points: Object.freeze([
      ...track.points.slice(0, startIndex),
      track.points[startIndex],
      ...correctedPoints.slice(1, -1),
      track.points[endIndex],
      ...track.points.slice(endIndex + 1),
    ]),
    timestampedPointCount: track.timestampedPointCount,
  });
};

const blendTrackSectionCorrection = (
  track: Track,
  proposal: Track,
  correction: TrackSectionCorrection,
): Track => {
  const strength = Math.max(0, Math.min(100, correction.strengthPercent));
  if (strength === 0 || proposal === track) return track;
  if (strength === 100) return proposal;

  const indices = getTrackSectionIndices(track.points, correction);
  if (indices === null) return track;
  const [startIndex, endIndex] = indices;
  const startPoint = track.points[startIndex];
  const endPoint = track.points[endIndex];
  const proposalStartIndex = proposal.points.indexOf(startPoint);
  const proposalEndIndex = proposal.points.indexOf(endPoint, proposalStartIndex + 1);
  if (proposalStartIndex < 0 || proposalEndIndex <= proposalStartIndex) return track;

  const blendedSection = interpolateTrackPoints(
    track.points.slice(startIndex, endIndex + 1),
    proposal.points.slice(proposalStartIndex, proposalEndIndex + 1),
    strength / 100,
  );
  return Object.freeze({
    name: track.name,
    points: Object.freeze([
      ...track.points.slice(0, startIndex),
      ...blendedSection,
      ...track.points.slice(endIndex + 1),
    ]),
    timestampedPointCount: track.timestampedPointCount,
  });
};

export const applyTrackSectionCorrection = (
  track: Track,
  correction: TrackSectionCorrection,
  context: TrackSmoothingContext,
  spiralFitParameters: SpiralFitParameters = defaultSpiralFitParameters,
): Track => {
  const proposal = createTrackSectionCorrectionProposal(
    track,
    Object.freeze({ ...correction, strengthPercent: 100 }),
    context,
    spiralFitParameters,
  );
  return blendTrackSectionCorrection(track, proposal, correction);
};

export const applyTrackSectionCorrections = (
  track: Track,
  corrections: readonly TrackSectionCorrection[],
  context: TrackSmoothingContext,
  spiralFitParameters: SpiralFitParameters = defaultSpiralFitParameters,
): Track => [...corrections].sort((left, right) => right.sectionStartMeters - left.sectionStartMeters).reduce(
  (current, correction) => applyTrackSectionCorrection(current, correction, context, spiralFitParameters),
  track,
);

export const createTrackSectionCorrectionProcessor = () => {
  let sourceTrack: Track | null = null;
  let projection: TrackProjection | null = null;
  let roads: readonly OpenStreetMapRoad[] | undefined;
  let elevationAt: TrackSmoothingContext["elevationAt"];
  let parameters: SpiralFitParameters | null = null;
  const proposals = new Map<string, Track>();
  const results = new Map<string, Track>();

  const remember = (cache: Map<string, Track>, key: string, value: Track, limit: number): void => {
    cache.delete(key);
    cache.set(key, value);
    if (cache.size > limit) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  };

  return (
    track: Track,
    corrections: readonly TrackSectionCorrection[],
    context: TrackSmoothingContext,
    spiralFitParameters: SpiralFitParameters = defaultSpiralFitParameters,
  ): Track => {
    if (
      sourceTrack !== track ||
      projection !== context.projection ||
      roads !== context.roads ||
      elevationAt !== context.elevationAt ||
      parameters?.maximumTranslationMeters !== spiralFitParameters.maximumTranslationMeters ||
      parameters?.minimumRadiusMeters !== spiralFitParameters.minimumRadiusMeters
    ) {
      sourceTrack = track;
      projection = context.projection;
      roads = context.roads;
      elevationAt = context.elevationAt;
      parameters = spiralFitParameters;
      proposals.clear();
      results.clear();
    }

    let current = track;
    let prefixKey = "source";
    results.set(prefixKey, track);
    [...corrections].sort((left, right) => right.sectionStartMeters - left.sectionStartMeters).forEach((correction) => {
      const cachedPrefix = results.get(prefixKey);
      if (cachedPrefix !== undefined) current = cachedPrefix;
      const stageKey = JSON.stringify([
        prefixKey,
        correction.id,
        correction.option,
        correction.sectionStartMeters,
        correction.sectionEndMeters,
      ]);
      const resultKey = JSON.stringify([stageKey, correction.strengthPercent]);
      const cachedResult = results.get(resultKey);
      if (cachedResult !== undefined) {
        current = cachedResult;
        prefixKey = resultKey;
        return;
      }
      let proposal = proposals.get(stageKey);
      if (proposal === undefined) {
        proposal = createTrackSectionCorrectionProposal(
          current,
          Object.freeze({ ...correction, strengthPercent: 100 }),
          context,
          spiralFitParameters,
        );
        remember(proposals, stageKey, proposal, 8);
      }
      current = blendTrackSectionCorrection(current, proposal, correction);
      prefixKey = resultKey;
      remember(results, resultKey, current, 8);
    });
    return current;
  };
};