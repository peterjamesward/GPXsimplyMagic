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

const earthMetersPerDegree = 111_320;
const maximumFitSampleSpacingMeters = 2;
export const maximumCurveApproximationErrorMeters = 0.005;
const curvatureTransitionHalfLengthMeters = 12;
const maximumRouteDeviationMeters = 5;
const roadCorridorSearchRadiusMeters = 15;
const roadCorridorHalfWidthMeters = 3;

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

const createRouteIndex = (
  points: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
) => createRouteConstraintIndex(points.map((point, index) => Object.freeze({
  x: point.x,
  y: point.elevationMeters,
  z: point.z,
  pointNumber: index + 1,
  distanceMeters: cumulativeDistances[index],
  gradientPercent: null,
  altitudeMeters: point.elevationMeters,
})));

const getMaximumRouteDeviation = (
  sourceIndex: ReturnType<typeof createRouteIndex>,
  sourcePoints: readonly LocalPoint[],
  fittedPoints: readonly LocalPoint[],
  fittedDistances: readonly number[],
): number => {
  const fittedIndex = createRouteIndex(fittedPoints, fittedDistances);
  let maximumDistance = 0;
  for (const point of sourcePoints) {
    maximumDistance = Math.max(maximumDistance, fittedIndex(point.x, point.z, 0).nearest.distance);
  }
  for (const point of fittedPoints) {
    maximumDistance = Math.max(maximumDistance, sourceIndex(point.x, point.z, 0).nearest.distance);
  }
  return maximumDistance;
};

const blendFits = (
  baseline: readonly LocalPoint[],
  candidate: readonly LocalPoint[],
  strength: number,
): readonly LocalPoint[] => Object.freeze(candidate.map((point, index) => {
  const source = baseline[index];
  return Object.freeze({
    x: source.x + (point.x - source.x) * strength,
    z: source.z + (point.z - source.z) * strength,
    elevationMeters: point.elevationMeters,
  });
}));

const retainRouteFidelity = (
  source: readonly LocalPoint[],
  sourceDistances: readonly number[],
  baseline: readonly LocalPoint[],
  candidate: readonly LocalPoint[],
  stations: readonly number[],
): readonly LocalPoint[] => {
  const sourceIndex = createRouteIndex(source, sourceDistances);
  const getDeviation = (points: readonly LocalPoint[]): number =>
    getMaximumRouteDeviation(sourceIndex, source, points, stations);
  if (getDeviation(candidate) <= maximumRouteDeviationMeters) {
    return candidate;
  }

  let lowestValidStrength = 0;
  let highestInvalidStrength = 1;
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const strength = (lowestValidStrength + highestInvalidStrength) / 2;
    const blended = blendFits(baseline, candidate, strength);
    if (getDeviation(blended) <= maximumRouteDeviationMeters) {
      lowestValidStrength = strength;
    } else {
      highestInvalidStrength = strength;
    }
  }
  return blendFits(baseline, candidate, lowestValidStrength);
};

const constrainToRoadCorridor = (
  sourcePoints: readonly LocalPoint[],
  sourceDistances: readonly number[],
  fittedPoints: readonly LocalPoint[],
  stations: readonly number[],
  findRoad: RoadSpatialIndex,
): readonly LocalPoint[] => Object.freeze(fittedPoints.map((point, index) => {
  const station = stations[index];
  const source = getPointAtDistance(sourcePoints, sourceDistances, station);
  const before = getPointAtDistance(sourcePoints, sourceDistances, Math.max(0, station - 1));
  const after = getPointAtDistance(sourcePoints, sourceDistances, Math.min(sourceDistances.at(-1)!, station + 1));
  const directionLength = Math.hypot(after.x - before.x, after.z - before.z);
  const direction = directionLength <= 1e-6
    ? undefined
    : Object.freeze({ x: (after.x - before.x) / directionLength, z: (after.z - before.z) / directionLength });
  const road = findRoad(source, roadCorridorSearchRadiusMeters, direction);
  if (road === null) return point;

  const offsetX = point.x - road.x;
  const offsetZ = point.z - road.z;
  const offsetLength = Math.hypot(offsetX, offsetZ);
  if (offsetLength <= roadCorridorHalfWidthMeters) return point;
  const ratio = roadCorridorHalfWidthMeters / offsetLength;
  return Object.freeze({
    ...point,
    x: road.x + offsetX * ratio,
    z: road.z + offsetZ * ratio,
  });
}));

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

const buildCurvatureFit = (
  localPoints: readonly LocalPoint[],
  cumulativeDistances: readonly number[],
  turns: readonly TurnImpulse[],
  findRoad?: RoadSpatialIndex,
): readonly LocalPoint[] => {
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  const curvatureEvents = getCurvatureEvents(turns);
  const stations = createFitStations(totalDistanceMeters, turns, curvatureEvents);
  const curvatures = getCurvatureAtStations(stations, turns, curvatureEvents);
  const integrated = integrateCurvature(localPoints, cumulativeDistances, stations, curvatures);
  const baseline = Object.freeze(stations.map((station) => getPointAtDistance(localPoints, cumulativeDistances, station)));
  const roadGuided = findRoad === undefined
    ? integrated
    : constrainToRoadCorridor(localPoints, cumulativeDistances, integrated, stations, findRoad);
  return retainRouteFidelity(localPoints, cumulativeDistances, baseline, roadGuided, stations);
};

export const fitTrackWithStraightsAndSpirals = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  findRoad?: RoadSpatialIndex,
): readonly TrackPoint[] => {
  if (points.length < 3) return points;

  const localPoints = toLocalPoints(points, projection);
  const cumulativeDistances = getCumulativeDistances(localPoints);
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  if (totalDistanceMeters <= 1e-6) return points;

  const turns = getTurnImpulses(localPoints, cumulativeDistances);
  const fittedLocalPoints = buildCurvatureFit(localPoints, cumulativeDistances, turns, findRoad);

  const fitted = fittedLocalPoints.map((point) => fromLocalPoint(point, projection));
  fitted[0] = points[0];
  fitted[fitted.length - 1] = points[points.length - 1];
  return Object.freeze(fitted);
};