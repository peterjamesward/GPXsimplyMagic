import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import { metersPerDegreeLatitude, normalizeLongitude } from "./geography";
import type { TrackPoint } from "./gpx";

export type RoadSpatialMatch = Readonly<{ x: number; z: number; distanceMeters: number }>;
export type RoadSpatialIndex = (
  point: Readonly<{ x: number; z: number }>,
  maximumDistanceMeters?: number,
  direction?: Readonly<{ x: number; z: number }>,
) => RoadSpatialMatch | null;
export type TrackSpiralFitResult = Readonly<{
  points: readonly TrackPoint[];
  sourceDistancesMeters: readonly number[];
}>;

type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;
type TrafficSide = "left" | "centre" | "right" | null;
type LocalTrackSpiralFitResult = Readonly<{
  points: readonly LocalPoint[];
  sourceDistancesMeters: readonly number[];
}>;
type TurnImpulse = Readonly<{
  stationMeters: number;
  angleRadians: number;
  halfLengthMeters: number;
}>;
type CurvatureEvent = Readonly<{ stationMeters: number; slopeChange: number }>;
type RoutePassageMatch = Readonly<{ partnerIndices: readonly number[] }>;
type RoutePassageCandidate = Readonly<{ partnerIndex: number; progressDirection: -1 | 1; score: number }>;
type RoutePassageGuidance = Readonly<{ points: readonly LocalPoint[]; hasSharedPassages: boolean }>;

const maximumFitSampleSpacingMeters = 2;
export const maximumCurveApproximationErrorMeters = 0.005;
const curvatureTransitionHalfLengthMeters = 12;
const roadCorridorSearchRadiusMeters = 15;
const roadHalfWidthMeters = 3;
const preferredLaneOffsetMeters = roadHalfWidthMeters / 2;
const repeatedPassageLaneOffsetMeters = preferredLaneOffsetMeters;
const spiralGuideSoftnessMeters = 0.5;
const routePassageCellSizeMeters = 4;
const routePassageMatchDistanceMeters = 4;
const routePassageElevationToleranceMeters = 4;
const routePassageMinimumRouteSeparationMeters = 20;
const routePassageMinimumLengthMeters = 6;
const routePassageCandidateClusterGapMeters = 12;
const routePassageContinuityToleranceMeters = 20;

export const getCurveApproximationErrorBoundMeters = (curvature: number, segmentLengthMeters: number): number =>
  Math.abs(curvature) * segmentLengthMeters ** 2 / 8;

export const getMaximumCurveApproximationErrorBoundMeters = (
  stations: readonly number[],
  curvatures: readonly number[],
): number => {
  if (stations.length !== curvatures.length) {
    throw new RangeError("Curve-error estimation requires matching station and curvature samples.");
  }
  let maximumError = 0;
  for (let index = 1; index < stations.length; index += 1) {
    const maximumCurvature = Math.max(Math.abs(curvatures[index - 1]), Math.abs(curvatures[index]));
    maximumError = Math.max(
      maximumError,
      getCurveApproximationErrorBoundMeters(maximumCurvature, stations[index] - stations[index - 1]),
    );
  }
  return maximumError;
};

export const getCurveApproximationSampleSpacingMeters = (
  curvature: number,
  errorToleranceMeters = maximumCurveApproximationErrorMeters,
): number => {
  if (!Number.isFinite(curvature) || !Number.isFinite(errorToleranceMeters) || errorToleranceMeters <= 0) {
    throw new RangeError("Curve sampling requires finite curvature and a positive error tolerance.");
  }
  const absoluteCurvature = Math.abs(curvature);
  if (absoluteCurvature <= 1e-9) return maximumFitSampleSpacingMeters;
  return Math.min(
    maximumFitSampleSpacingMeters,
    Math.sqrt(8 * errorToleranceMeters / absoluteCurvature),
  );
};

const toLocalPoints = (points: readonly TrackPoint[], projection: TrackProjection): readonly LocalPoint[] => {
  const longitudes = getContinuousLongitudes(points);
  return Object.freeze(points.map((point, index) => Object.freeze({
    x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * metersPerDegreeLatitude,
    z: (point.latitude - projection.centerLatitude) * metersPerDegreeLatitude,
    elevationMeters: point.elevationMeters ?? 0,
  })));
};

const fromLocalPoint = (point: LocalPoint, projection: TrackProjection): TrackPoint => {
  const longitude = projection.centerLongitude + point.x / (projection.longitudeScale * metersPerDegreeLatitude);
  return Object.freeze({
    latitude: projection.centerLatitude + point.z / metersPerDegreeLatitude,
    longitude: normalizeLongitude(longitude),
    elevationMeters: point.elevationMeters,
  });
};

const signedTurnRadians = (previous: LocalPoint, current: LocalPoint, next: LocalPoint): number => {
  const incomingX = current.x - previous.x;
  const incomingZ = current.z - previous.z;
  const outgoingX = next.x - current.x;
  const outgoingZ = next.z - current.z;
  return Math.atan2(incomingX * outgoingZ - incomingZ * outgoingX, incomingX * outgoingX + incomingZ * outgoingZ);
};

const getCumulativeDistances = (points: readonly LocalPoint[]): readonly number[] => {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].z - points[index - 1].z,
    ));
  }
  return distances;
};

const getTurnImpulses = (
  points: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
): readonly TurnImpulse[] => {
  const turns: TurnImpulse[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const next = points[index + 1];
    const incomingLength = cumulativeDistances[index] - cumulativeDistances[index - 1];
    const outgoingLength = cumulativeDistances[index + 1] - cumulativeDistances[index];
    if (incomingLength <= 1e-6 || outgoingLength <= 1e-6) continue;

    const angleRadians = signedTurnRadians(previous, current, next);
    const absoluteAngle = Math.abs(angleRadians);
    if (absoluteAngle < 1e-6) continue;

    turns.push(Object.freeze({
      stationMeters: cumulativeDistances[index],
      angleRadians,
      halfLengthMeters: curvatureTransitionHalfLengthMeters,
    }));
  }
  return Object.freeze(turns);
};

const getCurvatureEvents = (turns: readonly TurnImpulse[]): readonly CurvatureEvent[] =>
  Object.freeze(turns.flatMap(({ stationMeters, angleRadians, halfLengthMeters }) => {
    const slope = angleRadians / (halfLengthMeters * halfLengthMeters);
    return [
      Object.freeze({ stationMeters: stationMeters - halfLengthMeters, slopeChange: slope }),
      Object.freeze({ stationMeters, slopeChange: -2 * slope }),
      Object.freeze({ stationMeters: stationMeters + halfLengthMeters, slopeChange: slope }),
    ];
  }).sort((first, second) => first.stationMeters - second.stationMeters));

const getCurvatureAtStations = (
  stations: readonly number[],
  turns: readonly TurnImpulse[],
  events: readonly CurvatureEvent[],
): readonly number[] => {
  const positiveEvents = events.filter((event) => event.stationMeters > 0);
  let curvature = turns.reduce((total, turn) => {
    const distance = Math.abs(turn.stationMeters);
    return distance < turn.halfLengthMeters
      ? total + turn.angleRadians / turn.halfLengthMeters * (1 - distance / turn.halfLengthMeters)
      : total;
  }, 0);
  let slope = turns.reduce((total, turn) => {
    const start = turn.stationMeters - turn.halfLengthMeters;
    const end = turn.stationMeters + turn.halfLengthMeters;
    const impulseSlope = turn.angleRadians / (turn.halfLengthMeters * turn.halfLengthMeters);
    if (start <= 0 && turn.stationMeters > 0) return total + impulseSlope;
    if (turn.stationMeters <= 0 && end > 0) return total - impulseSlope;
    return total;
  }, 0);
  let eventIndex = 0;
  let previousStation = 0;

  return Object.freeze(stations.map((station) => {
    while (eventIndex < positiveEvents.length && positiveEvents[eventIndex].stationMeters <= station) {
      const event = positiveEvents[eventIndex];
      curvature += slope * (event.stationMeters - previousStation);
      previousStation = event.stationMeters;
      slope += event.slopeChange;
      eventIndex += 1;
    }
    curvature += slope * (station - previousStation);
    previousStation = station;
    return curvature;
  }));
};

const getPointAtDistance = (
  points: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
  distance: number,
): LocalPoint => {
  let low = 0;
  let high = points.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cumulativeDistances[middle + 1] < distance) low = middle + 1;
    else high = middle;
  }
  const start = points[low];
  const end = points[low + 1];
  const segmentLength = cumulativeDistances[low + 1] - cumulativeDistances[low];
  const progress = segmentLength <= 1e-6
    ? 0
    : Math.max(0, Math.min(1, (distance - cumulativeDistances[low]) / segmentLength));
  return Object.freeze({
    x: start.x + (end.x - start.x) * progress,
    z: start.z + (end.z - start.z) * progress,
    elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * progress,
  });
};

const getValueAtDistance = (
  values: readonly number[],
  sampleDistances: readonly number[],
  distance: number,
): number => {
  let low = 0;
  let high = sampleDistances.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sampleDistances[middle] < distance) low = middle + 1;
    else high = middle;
  }
  const endIndex = Math.max(1, low);
  const startIndex = endIndex - 1;
  const startDistance = sampleDistances[startIndex];
  const endDistance = sampleDistances[endIndex];
  const progress = endDistance <= startDistance
    ? 0
    : Math.max(0, Math.min(1, (distance - startDistance) / (endDistance - startDistance)));
  return values[startIndex] + (values[endIndex] - values[startIndex]) * progress;
};

const getPointNearestRouteStation = (
  point: LocalPoint,
  routePoints: readonly LocalPoint[],
  routeDistances: readonly number[],
  station: number,
): LocalPoint => {
  const searchStart = Math.max(0, station - routePassageCandidateClusterGapMeters);
  const searchEnd = station + routePassageCandidateClusterGapMeters;
  let low = 0;
  let high = routePoints.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (routeDistances[middle + 1] < searchStart) low = middle + 1;
    else high = middle;
  }

  let nearest: LocalPoint | null = null;
  let nearestDistanceSquared = Number.POSITIVE_INFINITY;
  for (let index = low; index < routePoints.length - 1 && routeDistances[index] <= searchEnd; index += 1) {
    const start = routePoints[index];
    const end = routePoints[index + 1];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    const progress = lengthSquared <= 1e-12
      ? 0
      : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared));
    const projected = Object.freeze({
      x: start.x + dx * progress,
      z: start.z + dz * progress,
      elevationMeters: start.elevationMeters + (end.elevationMeters - start.elevationMeters) * progress,
    });
    const distanceSquared = (point.x - projected.x) ** 2 + (point.z - projected.z) ** 2;
    if (distanceSquared < nearestDistanceSquared) {
      nearest = projected;
      nearestDistanceSquared = distanceSquared;
    }
  }
  return nearest ?? getPointAtDistance(routePoints, routeDistances, station);
};

const constrainToRoadCorridor = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  fittedPoints: readonly LocalPoint[],
  stations: readonly number[],
  findRoad: RoadSpatialIndex,
  trafficSide: TrafficSide,
  routePassageMatches: readonly (RoutePassageMatch | null)[],
): readonly LocalPoint[] => Object.freeze(fittedPoints.map((point, index) => {
  if (routePassageMatches[index] !== null) return point;
  const station = stations[index];
  const source = getPointAtDistance(sourcePoints, sourceDistances, station);
  const before = getPointAtDistance(sourcePoints, sourceDistances, Math.max(0, station - 1));
  const after = getPointAtDistance(sourcePoints, sourceDistances, Math.min(sourceDistances.at(-1)!, station + 1));
  const directionLength = Math.hypot(after.x - before.x, after.z - before.z);
  if (directionLength <= 1e-6) return point;
  const direction = Object.freeze({ x: (after.x - before.x) / directionLength, z: (after.z - before.z) / directionLength });
  const road = findRoad(source, roadCorridorSearchRadiusMeters, direction);
  if (road === null) return point;

  const offsetX = point.x - road.x;
  const offsetZ = point.z - road.z;
  const leftX = direction.z;
  const leftZ = -direction.x;
  const side = trafficSide === "left" ? 1 : trafficSide === "right" ? -1 : 0;
  const alongOffset = offsetX * direction.x + offsetZ * direction.z;
  return Object.freeze({
    ...point,
    x: road.x + direction.x * alongOffset + leftX * side * preferredLaneOffsetMeters,
    z: road.z + direction.z * alongOffset + leftZ * side * preferredLaneOffsetMeters,
  });
}));

const createRoutePassageMatches = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  stations: readonly number[],
): readonly (RoutePassageMatch | null)[] => {
  const samples = stations.map((station) => {
    const point = getPointAtDistance(sourcePoints, sourceDistances, station);
    const before = getPointAtDistance(sourcePoints, sourceDistances, Math.max(0, station - 1));
    const after = getPointAtDistance(sourcePoints, sourceDistances, Math.min(sourceDistances.at(-1)!, station + 1));
    const directionLength = Math.hypot(after.x - before.x, after.z - before.z);
    return Object.freeze({
      station,
      point,
      direction: directionLength <= 1e-6
        ? null
        : Object.freeze({ x: (after.x - before.x) / directionLength, z: (after.z - before.z) / directionLength }),
    });
  });
  const cells = new Map<string, number[]>();
  samples.forEach(({ point }, index) => {
    const key = `${Math.floor(point.x / routePassageCellSizeMeters)},${Math.floor(point.z / routePassageCellSizeMeters)}`;
    const cell = cells.get(key) ?? [];
    cell.push(index);
    cells.set(key, cell);
  });

  const candidates = samples.map((sample, index): readonly RoutePassageCandidate[] => {
    const direction = sample.direction;
    if (direction === null) return Object.freeze([]);
    const cellX = Math.floor(sample.point.x / routePassageCellSizeMeters);
    const cellZ = Math.floor(sample.point.z / routePassageCellSizeMeters);
    const nearbyCandidates: RoutePassageCandidate[] = [];
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
        const nearby = cells.get(`${cellX + offsetX},${cellZ + offsetZ}`) ?? [];
        nearby.forEach((candidateIndex) => {
          if (candidateIndex === index) return;
          const candidate = samples[candidateIndex];
          if (candidate.direction === null ||
            Math.abs(candidate.station - sample.station) < routePassageMinimumRouteSeparationMeters) return;
          const directionAgreement = direction.x * candidate.direction.x + direction.z * candidate.direction.z;
          if (Math.abs(directionAgreement) < 0.7) return;
          const elevationDifference = Math.abs(sample.point.elevationMeters - candidate.point.elevationMeters);
          if (elevationDifference > routePassageElevationToleranceMeters) return;
          const distanceSquared = (sample.point.x - candidate.point.x) ** 2 + (sample.point.z - candidate.point.z) ** 2;
          if (distanceSquared > routePassageMatchDistanceMeters ** 2) return;
          nearbyCandidates.push(Object.freeze({
            partnerIndex: candidateIndex,
            progressDirection: directionAgreement < 0 ? -1 : 1,
            score: distanceSquared + elevationDifference ** 2,
          }));
        });
      }
    }
    const sortedCandidates = nearbyCandidates.sort((first, second) =>
      samples[first.partnerIndex].station - samples[second.partnerIndex].station || first.score - second.score,
    );
    return Object.freeze(sortedCandidates.reduce<RoutePassageCandidate[]>((groups, candidate) => {
      const previous = groups.at(-1);
      if (previous === undefined || samples[candidate.partnerIndex].station - samples[previous.partnerIndex].station >
        routePassageCandidateClusterGapMeters) {
        groups.push(candidate);
      } else if (candidate.score < previous.score) {
        groups[groups.length - 1] = candidate;
      }
      return groups;
    }, []));
  });

  const findSampleIndex = (station: number): number => {
    let low = 0;
    let high = samples.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (samples[middle].station < station) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const hasNeighborSupport = (
    sourceIndex: number,
    candidate: RoutePassageCandidate,
    neighborIndex: number,
  ): boolean => {
    const source = samples[sourceIndex];
    const neighbor = samples[neighborIndex];
    const expectedPartnerStation = samples[candidate.partnerIndex].station +
      (neighbor.station - source.station) * candidate.progressDirection;
    return candidates[neighborIndex].some((neighborCandidate) =>
      neighborCandidate.progressDirection === candidate.progressDirection &&
      Math.abs(samples[neighborCandidate.partnerIndex].station - expectedPartnerStation) <=
        routePassageContinuityToleranceMeters,
    );
  };
  const matches = candidates.map((sampleCandidates, sourceIndex): RoutePassageMatch | null => {
    const station = samples[sourceIndex].station;
    const previousIndex = findSampleIndex(station - routePassageMinimumLengthMeters / 2) - 1;
    const nextIndex = findSampleIndex(station + routePassageMinimumLengthMeters / 2);
    if (previousIndex < 0 || nextIndex >= samples.length ||
      candidates[previousIndex].length === 0 || candidates[nextIndex].length === 0) return null;
    const partnerIndices = sampleCandidates
      .filter((candidate) => hasNeighborSupport(sourceIndex, candidate, previousIndex) &&
        hasNeighborSupport(sourceIndex, candidate, nextIndex))
      .map(({ partnerIndex }) => partnerIndex);
    return partnerIndices.length === 0
      ? null
      : Object.freeze({ partnerIndices: Object.freeze(partnerIndices) });
  });
  for (let startIndex = 0; startIndex < matches.length;) {
    if (matches[startIndex] === null) {
      startIndex += 1;
      continue;
    }
    let endIndex = startIndex;
    while (endIndex + 1 < matches.length && matches[endIndex + 1] !== null) endIndex += 1;
    if (stations[endIndex] - stations[startIndex] < routePassageMinimumLengthMeters) {
      for (let index = startIndex; index <= endIndex; index += 1) matches[index] = null;
    }
    startIndex = endIndex + 1;
  }
  return Object.freeze(matches);
};

const createSharedPassageLaneGuides = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  baseGuide: readonly LocalPoint[],
  stations: readonly number[],
  passageMatches: readonly (RoutePassageMatch | null)[],
  trafficSide: TrafficSide,
): RoutePassageGuidance => {
  if (trafficSide === null) {
    return Object.freeze({
      points: baseGuide,
      hasSharedPassages: passageMatches.some((match) => match !== null),
    });
  }
  const relatedSamples = passageMatches.map((_match, index) => new Set([index]));
  passageMatches.forEach((match, index) => {
    if (match === null) return;
    match.partnerIndices.forEach((partnerIndex) => {
      relatedSamples[index].add(partnerIndex);
      relatedSamples[partnerIndex].add(index);
    });
  });
  const centerlineSamples = relatedSamples.map((sampleIndices, index) => {
    if (sampleIndices.size === 1) return null;
    const point = getPointAtDistance(sourcePoints, sourceDistances, stations[index]);
    const contributions = [point, ...[...sampleIndices]
      .filter((sampleIndex) => sampleIndex !== index)
      .map((sampleIndex) => getPointNearestRouteStation(
        point,
        sourcePoints,
        sourceDistances,
        stations[sampleIndex],
      ))];
    return Object.freeze({
      x: contributions.reduce((total, point) => total + point.x, 0) / contributions.length,
      z: contributions.reduce((total, point) => total + point.z, 0) / contributions.length,
      elevationMeters: contributions.reduce((total, point) => total + point.elevationMeters, 0) / contributions.length,
    });
  });

  const strengths = new Array<number>(passageMatches.length).fill(0);
  for (let startIndex = 0; startIndex < passageMatches.length;) {
    if (centerlineSamples[startIndex] === null) {
      startIndex += 1;
      continue;
    }
    let endIndex = startIndex;
    while (endIndex + 1 < passageMatches.length && centerlineSamples[endIndex + 1] !== null) endIndex += 1;
    const runLength = stations[endIndex] - stations[startIndex];
    const transitionLength = Math.min(curvatureTransitionHalfLengthMeters, runLength / 4);
    for (let index = startIndex; index <= endIndex; index += 1) {
      const distanceFromEnd = stations[endIndex] - stations[index];
      const transitionProgress = transitionLength <= 1e-6
        ? 1
        : Math.min(stations[index] - stations[startIndex], distanceFromEnd) / transitionLength;
      const clampedProgress = Math.max(0, Math.min(1, transitionProgress));
      strengths[index] = clampedProgress * clampedProgress * (3 - 2 * clampedProgress);
    }
    startIndex = endIndex + 1;
  }

  let guidedCount = 0;
  const points = Object.freeze(baseGuide.map((point, index) => {
    const centerline = centerlineSamples[index];
    if (centerline === null || strengths[index] === 0) return point;
    const station = stations[index];
    const before = getPointAtDistance(sourcePoints, sourceDistances, Math.max(0, station - 1));
    const after = getPointAtDistance(sourcePoints, sourceDistances, Math.min(sourceDistances.at(-1)!, station + 1));
    const directionLength = Math.hypot(after.x - before.x, after.z - before.z);
    if (directionLength <= 1e-6) return point;
    const directionX = (after.x - before.x) / directionLength;
    const directionZ = (after.z - before.z) / directionLength;
    const trafficFactor = trafficSide === "left" ? 1 : trafficSide === "right" ? -1 : 0;
    const laneOffset = trafficFactor * repeatedPassageLaneOffsetMeters;
    const targetX = centerline.x + directionZ * laneOffset;
    const targetZ = centerline.z - directionX * laneOffset;
    guidedCount += 1;
    return Object.freeze({
      ...point,
      x: point.x + (targetX - point.x) * strengths[index],
      z: point.z + (targetZ - point.z) * strengths[index],
    });
  }));
  return Object.freeze({
    points,
    hasSharedPassages: guidedCount > 0,
  });
};

const createSharedPassagePreservationWeights = (
  passageMatches: readonly (RoutePassageMatch | null)[],
  stations: readonly number[],
): readonly number[] => {
  const weights = new Array<number>(passageMatches.length).fill(0);
  for (let startIndex = 0; startIndex < passageMatches.length;) {
    if (passageMatches[startIndex] === null) {
      startIndex += 1;
      continue;
    }
    let endIndex = startIndex;
    while (endIndex + 1 < passageMatches.length && passageMatches[endIndex + 1] !== null) endIndex += 1;
    const transitionLength = Math.min(
      curvatureTransitionHalfLengthMeters,
      (stations[endIndex] - stations[startIndex]) / 4,
    );
    for (let index = startIndex; index <= endIndex; index += 1) weights[index] = 1;
    for (let index = startIndex - 1; index >= 0; index -= 1) {
      const progress = 1 - (stations[startIndex] - stations[index]) / transitionLength;
      if (progress <= 0) break;
      const clampedProgress = Math.max(0, Math.min(1, progress));
      weights[index] = clampedProgress * clampedProgress * (3 - 2 * clampedProgress);
    }
    for (let index = endIndex + 1; index < passageMatches.length; index += 1) {
      const progress = 1 - (stations[index] - stations[endIndex]) / transitionLength;
      if (progress <= 0) break;
      const clampedProgress = Math.max(0, Math.min(1, progress));
      weights[index] = clampedProgress * clampedProgress * (3 - 2 * clampedProgress);
    }
    startIndex = endIndex + 1;
  }
  return Object.freeze(weights);
};

const createFitStations = (
  totalDistanceMeters: number,
  turns: readonly TurnImpulse[],
  curvatureEvents: readonly CurvatureEvent[],
): readonly number[] => {
  const coarseStations = new Set<number>([0, totalDistanceMeters]);
  for (let distance = maximumFitSampleSpacingMeters; distance < totalDistanceMeters; distance += maximumFitSampleSpacingMeters) {
    coarseStations.add(distance);
  }
  curvatureEvents.forEach(({ stationMeters }) => {
    if (stationMeters > 0 && stationMeters < totalDistanceMeters) coarseStations.add(stationMeters);
  });

  const orderedCoarseStations = [...coarseStations]
    .sort((first, second) => first - second)
    .reduce<number[]>((unique, station) => {
      const previous = unique[unique.length - 1];
      if (previous === undefined || station - previous > 1e-6) unique.push(station);
      else if (station === totalDistanceMeters) unique[unique.length - 1] = station;
      return unique;
    }, []);
  const coarseCurvatures = getCurvatureAtStations(
    orderedCoarseStations,
    turns,
    curvatureEvents,
  );
  const stations = [orderedCoarseStations[0]];
  for (let index = 1; index < orderedCoarseStations.length; index += 1) {
    const start = orderedCoarseStations[index - 1];
    const end = orderedCoarseStations[index];
    const maximumCurvature = Math.max(Math.abs(coarseCurvatures[index - 1]), Math.abs(coarseCurvatures[index]));
    const spacing = getCurveApproximationSampleSpacingMeters(maximumCurvature);
    const subdivisionCount = Math.ceil((end - start) / spacing);
    for (let subdivision = 1; subdivision <= subdivisionCount; subdivision += 1) {
      stations.push(start + (end - start) * subdivision / subdivisionCount);
    }
  }
  return Object.freeze(stations);
};

const integrateCurvature = (
  sourcePoints: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
  stations: readonly number[],
  curvatures: readonly number[],
): readonly LocalPoint[] => {
  const first = sourcePoints[0];
  const firstSegment = sourcePoints.find((_point, index) => index > 0 &&
    Math.hypot(sourcePoints[index].x - sourcePoints[index - 1].x, sourcePoints[index].z - sourcePoints[index - 1].z) > 1e-6);
  if (firstSegment === undefined) return sourcePoints;
  const firstSegmentIndex = sourcePoints.indexOf(firstSegment);
  let heading = Math.atan2(firstSegment.z - sourcePoints[firstSegmentIndex - 1].z, firstSegment.x - sourcePoints[firstSegmentIndex - 1].x);
  let x = first.x;
  let z = first.z;
  const integrated = [Object.freeze({ x, z, elevationMeters: first.elevationMeters })];

  for (let index = 1; index < stations.length; index += 1) {
    const distance = stations[index] - stations[index - 1];
    const startCurvature = curvatures[index - 1];
    const curvatureChange = curvatures[index] - startCurvature;
    const headingAt = (progress: number): number =>
      heading + startCurvature * distance * progress + curvatureChange * distance * progress ** 2 / 2;
    const outerProgress = 0.5 - Math.sqrt(15) / 10;
    const centerProgress = 0.5;
    const innerProgress = 0.5 + Math.sqrt(15) / 10;
    const outerWeight = 5 / 18;
    const centerWeight = 8 / 18;
    x += distance * (
      outerWeight * Math.cos(headingAt(outerProgress)) +
      centerWeight * Math.cos(headingAt(centerProgress)) +
      outerWeight * Math.cos(headingAt(innerProgress))
    );
    z += distance * (
      outerWeight * Math.sin(headingAt(outerProgress)) +
      centerWeight * Math.sin(headingAt(centerProgress)) +
      outerWeight * Math.sin(headingAt(innerProgress))
    );
    const headingChange = (startCurvature + curvatures[index]) * distance / 2;
    heading += headingChange;
    const sourcePoint = getPointAtDistance(sourcePoints, cumulativeDistances, stations[index]);
    integrated.push(Object.freeze({ x, z, elevationMeters: sourcePoint.elevationMeters }));
  }

  const last = sourcePoints[sourcePoints.length - 1];
  const lastIntegrated = integrated[integrated.length - 1];
  const correctionX = last.x - lastIntegrated.x;
  const correctionZ = last.z - lastIntegrated.z;
  const totalDistance = stations[stations.length - 1];
  return Object.freeze(integrated.map((point, index) => {
    const progress = stations[index] / totalDistance;
    return Object.freeze({
      ...point,
      x: point.x + correctionX * progress,
      z: point.z + correctionZ * progress,
    });
  }));
};

const softenSpiralFitTowardGuide = (
  fittedPoints: readonly LocalPoint[],
  guidePoints: readonly LocalPoint[],
): readonly LocalPoint[] => Object.freeze(fittedPoints.map((point, index) => {
  const guide = guidePoints[index];
  const offsetX = point.x - guide.x;
  const offsetZ = point.z - guide.z;
  const deviation = Math.hypot(offsetX, offsetZ);
  const spiralWeight = 1 / (1 + (deviation / spiralGuideSoftnessMeters) ** 2);
  return Object.freeze({
    ...point,
    x: guide.x + offsetX * spiralWeight,
    z: guide.z + offsetZ * spiralWeight,
    elevationMeters: guide.elevationMeters,
  });
}));

const fitCenterlineWithEulerSpirals = (
  points: readonly LocalPoint[],
): Readonly<{ points: readonly LocalPoint[]; stations: readonly number[]; totalDistance: number }> => {
  const cumulativeDistances = getCumulativeDistances(points);
  const totalDistance = cumulativeDistances.at(-1) ?? 0;
  if (points.length < 2 || totalDistance <= 1e-6) {
    return Object.freeze({ points, stations: cumulativeDistances, totalDistance });
  }
  const turns = getTurnImpulses(points, cumulativeDistances);
  const events = getCurvatureEvents(turns);
  const stations = createFitStations(totalDistance, turns, events);
  const curvatures = getCurvatureAtStations(stations, turns, events);
  const fittedPoints = integrateCurvature(points, cumulativeDistances, stations, curvatures);
  const followsGuide = fittedPoints.slice(1).every((point, index) => {
    const guideStart = getPointAtDistance(points, cumulativeDistances, stations[index]);
    const guideEnd = getPointAtDistance(points, cumulativeDistances, stations[index + 1]);
    const fitDirectionX = point.x - fittedPoints[index].x;
    const fitDirectionZ = point.z - fittedPoints[index].z;
    const guideDirectionX = guideEnd.x - guideStart.x;
    const guideDirectionZ = guideEnd.z - guideStart.z;
    return fitDirectionX * guideDirectionX + fitDirectionZ * guideDirectionZ > 0;
  });
  const guidedPoints = followsGuide ? softenSpiralFitTowardGuide(fittedPoints, stations.map((station) =>
    getPointAtDistance(points, cumulativeDistances, station),
  )) : points;
  return Object.freeze({
    points: guidedPoints,
    stations: followsGuide ? stations : cumulativeDistances,
    totalDistance,
  });
};

const buildCurvatureFit = (
  localPoints: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
  turns: readonly TurnImpulse[],
  findRoad?: RoadSpatialIndex,
  trafficSide: TrafficSide = null,
  useRoutePassageGuidance = true,
): LocalTrackSpiralFitResult => {
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  const curvatureEvents = getCurvatureEvents(turns);
  const stations = createFitStations(totalDistanceMeters, turns, curvatureEvents);
  const baseline = Object.freeze(stations.map((station) => getPointAtDistance(localPoints, cumulativeDistances, station)));
  const routePassageMatches = useRoutePassageGuidance
    ? createRoutePassageMatches(localPoints, cumulativeDistances, stations)
    : Object.freeze(stations.map((): RoutePassageMatch | null => null));
  const roadGuided = findRoad === undefined
    ? baseline
    : constrainToRoadCorridor(
      localPoints,
      cumulativeDistances,
      baseline,
      stations,
      findRoad,
      trafficSide,
      routePassageMatches,
    );
  const passageGuided = createSharedPassageLaneGuides(
    localPoints,
    cumulativeDistances,
    roadGuided,
    stations,
    routePassageMatches,
    trafficSide,
  );
  if (findRoad !== undefined || passageGuided.hasSharedPassages) {
    const fittedGuide = fitCenterlineWithEulerSpirals(passageGuided.points);
    const guideDistances = getCumulativeDistances(passageGuided.points);
    const sourceDistancesMeters = Object.freeze(fittedGuide.stations.map((distance) =>
      getValueAtDistance(stations, guideDistances, distance),
    ));
    const preservationWeights = trafficSide === null
      ? createSharedPassagePreservationWeights(routePassageMatches, stations)
      : null;
    return Object.freeze({
      points: Object.freeze(fittedGuide.points.map((point, index) => {
        const sourceDistance = sourceDistancesMeters[index];
        const original = preservationWeights === null
          ? null
          : getPointAtDistance(roadGuided, stations, sourceDistance);
        const preservation = preservationWeights === null
          ? 0
          : getValueAtDistance(preservationWeights, stations, sourceDistance);
        const source = getPointAtDistance(localPoints, cumulativeDistances, sourceDistance);
        return Object.freeze({
          x: original === null ? point.x : point.x + (original.x - point.x) * preservation,
          z: original === null ? point.z : point.z + (original.z - point.z) * preservation,
          elevationMeters: source.elevationMeters,
        });
      })),
      sourceDistancesMeters,
    });
  }
  return Object.freeze({
    points: softenSpiralFitTowardGuide(integrateCurvature(
      localPoints,
      cumulativeDistances,
      stations,
      getCurvatureAtStations(stations, turns, curvatureEvents),
    ), baseline),
    sourceDistancesMeters: stations,
  });
};

export const fitTrackWithStraightsAndSpiralsWithCorrespondence = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  findRoad?: RoadSpatialIndex,
  trafficSide: TrafficSide = null,
  useRoutePassageGuidance = true,
): TrackSpiralFitResult => {
  if (points.length < 3) {
    return Object.freeze({
      points,
      sourceDistancesMeters: Object.freeze(getCumulativeDistances(toLocalPoints(points, projection))),
    });
  }

  const localPoints = toLocalPoints(points, projection);
  const cumulativeDistances = getCumulativeDistances(localPoints);
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  if (totalDistanceMeters <= 1e-6) {
    return Object.freeze({ points, sourceDistancesMeters: cumulativeDistances });
  }

  const turns = getTurnImpulses(localPoints, cumulativeDistances);
  const fittedLocalRoute = buildCurvatureFit(
    localPoints,
    cumulativeDistances,
    turns,
    findRoad,
    trafficSide,
    useRoutePassageGuidance,
  );

  const fitted = fittedLocalRoute.points.map((point) => fromLocalPoint(point, projection));
  fitted[0] = points[0];
  fitted[fitted.length - 1] = points[points.length - 1];
  return Object.freeze({
    points: Object.freeze(fitted),
    sourceDistancesMeters: fittedLocalRoute.sourceDistancesMeters,
  });
};

export const fitTrackWithStraightsAndSpirals = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  findRoad?: RoadSpatialIndex,
  trafficSide: TrafficSide = null,
  useRoutePassageGuidance = true,
): readonly TrackPoint[] => fitTrackWithStraightsAndSpiralsWithCorrespondence(
  points,
  projection,
  findRoad,
  trafficSide,
  useRoutePassageGuidance,
).points;