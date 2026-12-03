import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import type { TrackPoint } from "./gpx";
import { createRouteConstraintIndex } from "./routeConstraints";

export type RoadSpatialMatch = Readonly<{ x: number; z: number; distanceMeters: number }>;
export type RoadSpatialIndex = (
  point: Readonly<{ x: number; z: number }>,
  maximumDistanceMeters?: number,
  direction?: Readonly<{ x: number; z: number }>,
) => RoadSpatialMatch | null;

type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;
type TurnImpulse = Readonly<{
  stationMeters: number;
  angleRadians: number;
  halfLengthMeters: number;
}>;
type CurvatureEvent = Readonly<{ stationMeters: number; slopeChange: number }>;
type RoutePassageMatch = Readonly<{ partnerIndices: readonly number[] }>;
type RoutePassageCandidate = Readonly<{ partnerIndex: number; progressDirection: -1 | 1; score: number }>;
type RoutePassageGuidance = Readonly<{ points: readonly LocalPoint[]; unconstrained: readonly boolean[] }>;

const earthMetersPerDegree = 111_320;
const maximumFitSampleSpacingMeters = 2;
export const maximumCurveApproximationErrorMeters = 0.005;
const curvatureTransitionHalfLengthMeters = 12;
const maximumRouteDeviationMeters = 5;
const roadCorridorSearchRadiusMeters = 15;
const roadHalfWidthMeters = 3;
const preferredLaneOffsetMeters = roadHalfWidthMeters / 2;
const repeatedPassageLaneOffsetMeters = roadHalfWidthMeters * 0.75;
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
    x: (longitudes[index] - projection.centerLongitude) * projection.longitudeScale * earthMetersPerDegree,
    z: (point.latitude - projection.centerLatitude) * earthMetersPerDegree,
    elevationMeters: point.elevationMeters,
  })));
};

const fromLocalPoint = (point: LocalPoint, projection: TrackProjection): TrackPoint => {
  const longitude = projection.centerLongitude + point.x / (projection.longitudeScale * earthMetersPerDegree);
  return Object.freeze({
    latitude: projection.centerLatitude + point.z / earthMetersPerDegree,
    longitude: ((longitude + 180) % 360 + 360) % 360 - 180,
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

const constrainToRoadCorridor = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  fittedPoints: readonly LocalPoint[],
  stations: readonly number[],
  findRoad: RoadSpatialIndex,
  trafficSide: "left" | "right",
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
  const directionX = direction.x;
  const directionZ = direction.z;
  const leftX = directionZ;
  const leftZ = -directionX;
  const signedLeftOffset = offsetX * leftX + offsetZ * leftZ;
  const side = trafficSide === "left" ? 1 : -1;
  const laneOffset = side * Math.max(
    preferredLaneOffsetMeters,
    Math.min(roadHalfWidthMeters, side * signedLeftOffset),
  );
  const maximumAlongOffset = Math.sqrt(roadHalfWidthMeters ** 2 - laneOffset ** 2);
  const alongOffset = Math.max(-maximumAlongOffset, Math.min(
    maximumAlongOffset,
    offsetX * directionX + offsetZ * directionZ,
  ));
  return Object.freeze({
    ...point,
    x: road.x + directionX * alongOffset + leftX * laneOffset,
    z: road.z + directionZ * alongOffset + leftZ * laneOffset,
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

const constrainToRoutePassages = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  fittedPoints: readonly LocalPoint[],
  stations: readonly number[],
  passageMatches: readonly (RoutePassageMatch | null)[],
  trafficSide: "left" | "right",
): RoutePassageGuidance => {
  const strengths = new Array<number>(passageMatches.length).fill(0);
  const rawCenterlines = new Array<LocalPoint | null>(passageMatches.length).fill(null);
  passageMatches.forEach((match, index) => {
    if (match === null) return;
    const source = getPointAtDistance(sourcePoints, sourceDistances, stations[index]);
    const passagePoints = [source, ...match.partnerIndices.map((partnerIndex) =>
      getPointAtDistance(sourcePoints, sourceDistances, stations[partnerIndex]),
    )];
    rawCenterlines[index] = Object.freeze({
      x: passagePoints.reduce((total, passagePoint) => total + passagePoint.x, 0) / passagePoints.length,
      z: passagePoints.reduce((total, passagePoint) => total + passagePoint.z, 0) / passagePoints.length,
      elevationMeters: source.elevationMeters,
    });
  });
  const fittedCenterlines = [...rawCenterlines];

  for (let startIndex = 0; startIndex < passageMatches.length;) {
    if (passageMatches[startIndex] === null) {
      startIndex += 1;
      continue;
    }
    let endIndex = startIndex;
    while (endIndex + 1 < passageMatches.length && passageMatches[endIndex + 1] !== null) endIndex += 1;
    const centerlinePoints = rawCenterlines.slice(startIndex, endIndex + 1)
      .filter((point): point is LocalPoint => point !== null);
    const fittedCenterline = fitCenterlineWithEulerSpirals(centerlinePoints);
    const sourceRunLength = stations[endIndex] - stations[startIndex];
    for (let index = startIndex; index <= endIndex; index += 1) {
      const progress = sourceRunLength <= 1e-6 ? 0 : (stations[index] - stations[startIndex]) / sourceRunLength;
      fittedCenterlines[index] = getPointAtDistance(
        fittedCenterline.points,
        fittedCenterline.stations,
        fittedCenterline.totalDistance * progress,
      );
    }
    for (let index = startIndex; index <= endIndex; index += 1) {
      strengths[index] = 1;
    }
    startIndex = endIndex + 1;
  }
  const sharedCenterlines = fittedCenterlines.map((centerline, index) => {
    const match = passageMatches[index];
    if (match === null || centerline === null) return centerline;
    const counterparts = [centerline, ...match.partnerIndices
      .map((partnerIndex) => fittedCenterlines[partnerIndex])
      .filter((counterpart): counterpart is LocalPoint => counterpart !== null)];
    return Object.freeze({
      x: counterparts.reduce((total, counterpart) => total + counterpart.x, 0) / counterparts.length,
      z: counterparts.reduce((total, counterpart) => total + counterpart.z, 0) / counterparts.length,
      elevationMeters: centerline.elevationMeters,
    });
  });

  const points = Object.freeze(fittedPoints.map((_point, index) => {
    const match = passageMatches[index];
    if (match === null) return _point;
    const centerline = sharedCenterlines[index];
    if (centerline === null) return _point;
    const before = sharedCenterlines[Math.max(0, index - 1)] ?? centerline;
    const after = sharedCenterlines[Math.min(sharedCenterlines.length - 1, index + 1)] ?? centerline;
    const directionLength = Math.hypot(after.x - before.x, after.z - before.z);
    if (directionLength <= 1e-6) return _point;
    const directionX = (after.x - before.x) / directionLength;
    const directionZ = (after.z - before.z) / directionLength;
    const side = trafficSide === "left" ? 1 : -1;
    const laneOffset = side * repeatedPassageLaneOffsetMeters;
    const strength = strengths[index];
    return Object.freeze({
      ..._point,
      x: _point.x + (centerline.x + directionZ * laneOffset - _point.x) * strength,
      z: _point.z + (centerline.z - directionX * laneOffset - _point.z) * strength,
    });
  }));
  return Object.freeze({
    points,
    unconstrained: Object.freeze(passageMatches.map((match, index) => match !== null && strengths[index] >= 1)),
  });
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
  return Object.freeze({
    points: followsGuide ? fittedPoints : points,
    stations: followsGuide ? stations : cumulativeDistances,
    totalDistance,
  });
};

const retainRouteFidelityOutsideSharedPassages = (
  baseline: readonly LocalPoint[],
  candidate: readonly LocalPoint[],
  unconstrained: readonly boolean[],
): readonly LocalPoint[] => {
  const bounded = candidate.map((point, index) => {
    if (unconstrained[index]) return point;
    const source = baseline[index];
    const offsetX = point.x - source.x;
    const offsetZ = point.z - source.z;
    const distance = Math.hypot(offsetX, offsetZ);
    const scale = distance <= maximumRouteDeviationMeters ? 1 : maximumRouteDeviationMeters / distance;
    return Object.freeze({
      x: source.x + offsetX * scale,
      z: source.z + offsetZ * scale,
      elevationMeters: point.elevationMeters,
    });
  });

  return Object.freeze(bounded.map((point, index) => {
    if (index === 0) return point;
    const guide = baseline[index];
    const previousGuide = baseline[index - 1];
    const guideX = guide.x - previousGuide.x;
    const guideZ = guide.z - previousGuide.z;
    const outputX = point.x - bounded[index - 1].x;
    const outputZ = point.z - bounded[index - 1].z;
    return outputX * guideX + outputZ * guideZ > 0 ? point : guide;
  }));
};

const retainGlobalRouteFidelity = (
  source: readonly LocalPoint[],
  sourceDistances: readonly number[],
  baseline: readonly LocalPoint[],
  candidate: readonly LocalPoint[],
  stations: readonly number[],
): readonly LocalPoint[] => {
  const createIndex = (points: readonly LocalPoint[], distances: readonly number[]) => createRouteConstraintIndex(
    points.map((point, index) => Object.freeze({
      x: point.x,
      y: point.elevationMeters,
      z: point.z,
      pointNumber: index + 1,
      distanceMeters: distances[index],
      gradientPercent: null,
      altitudeMeters: point.elevationMeters,
    })),
  );
  const sourceIndex = createIndex(source, sourceDistances);
  const getMaximumDeviation = (points: readonly LocalPoint[], distances: readonly number[]): number => {
    const fitIndex = createIndex(points, distances);
    let maximum = 0;
    for (const point of source) maximum = Math.max(maximum, fitIndex(point.x, point.z, 0).nearest.distance);
    for (const point of points) maximum = Math.max(maximum, sourceIndex(point.x, point.z, 0).nearest.distance);
    return maximum;
  };
  const blend = (strength: number): readonly LocalPoint[] => Object.freeze(candidate.map((point, index) => {
    const original = baseline[index];
    return Object.freeze({
      x: original.x + (point.x - original.x) * strength,
      z: original.z + (point.z - original.z) * strength,
      elevationMeters: point.elevationMeters,
    });
  }));
  if (getMaximumDeviation(candidate, stations) <= maximumRouteDeviationMeters) return candidate;

  let validStrength = 0;
  let invalidStrength = 1;
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const strength = (validStrength + invalidStrength) / 2;
    if (getMaximumDeviation(blend(strength), stations) <= maximumRouteDeviationMeters) validStrength = strength;
    else invalidStrength = strength;
  }
  return blend(validStrength);
};

const buildCurvatureFit = (
  localPoints: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
  turns: readonly TurnImpulse[],
  findRoad?: RoadSpatialIndex,
  trafficSide: "left" | "right" = "left",
  useRoutePassageGuidance = true,
): readonly LocalPoint[] => {
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  const curvatureEvents = getCurvatureEvents(turns);
  const stations = createFitStations(totalDistanceMeters, turns, curvatureEvents);
  const curvatures = getCurvatureAtStations(stations, turns, curvatureEvents);
  const integrated = integrateCurvature(localPoints, cumulativeDistances, stations, curvatures);
  const baseline = Object.freeze(stations.map((station) => getPointAtDistance(localPoints, cumulativeDistances, station)));
  const routePassageMatches = useRoutePassageGuidance
    ? createRoutePassageMatches(localPoints, cumulativeDistances, stations)
    : Object.freeze(stations.map((): RoutePassageMatch | null => null));
  const roadGuided = findRoad === undefined
    ? integrated
    : constrainToRoadCorridor(
      localPoints,
      cumulativeDistances,
      integrated,
      stations,
      findRoad,
      trafficSide,
      routePassageMatches,
    );
  const passageGuided = constrainToRoutePassages(
    localPoints,
    cumulativeDistances,
    roadGuided,
    stations,
    routePassageMatches,
    trafficSide,
  );
  return useRoutePassageGuidance
    ? retainRouteFidelityOutsideSharedPassages(baseline, passageGuided.points, passageGuided.unconstrained)
    : retainGlobalRouteFidelity(localPoints, cumulativeDistances, baseline, passageGuided.points, stations);
};

export const fitTrackWithStraightsAndSpirals = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  findRoad?: RoadSpatialIndex,
  trafficSide: "left" | "right" = "right",
  useRoutePassageGuidance = true,
): readonly TrackPoint[] => {
  if (points.length < 3) return points;

  const localPoints = toLocalPoints(points, projection);
  const cumulativeDistances = getCumulativeDistances(localPoints);
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  if (totalDistanceMeters <= 1e-6) return points;

  const turns = getTurnImpulses(localPoints, cumulativeDistances);
  const fittedLocalPoints = buildCurvatureFit(
    localPoints,
    cumulativeDistances,
    turns,
    findRoad,
    trafficSide,
    useRoutePassageGuidance,
  );

  const fitted = fittedLocalPoints.map((point) => fromLocalPoint(point, projection));
  fitted[0] = points[0];
  fitted[fitted.length - 1] = points[points.length - 1];
  return Object.freeze(fitted);
};