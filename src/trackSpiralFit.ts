import { getContinuousLongitudes, type TrackProjection } from "./trackGeometry";
import type { TrackPoint } from "./gpx";

export type SpiralFitParameters = Readonly<{
  maximumTranslationMeters: number;
  minimumRadiusMeters: number;
}>;

export type SpiralFitParameter = keyof SpiralFitParameters;

export const defaultSpiralFitParameters: SpiralFitParameters = Object.freeze({
  maximumTranslationMeters: 5,
  minimumRadiusMeters: 5,
});

export const spiralFitParameterRanges = Object.freeze({
  maximumTranslationMeters: Object.freeze({ min: 1, max: 20, step: 1 }),
  minimumRadiusMeters: Object.freeze({ min: 2, max: 30, step: 1 }),
});

export class SpiralFitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpiralFitError";
  }
}

type LocalPoint = Readonly<{ x: number; z: number; elevationMeters: number }>;
type Segment = Readonly<{ start: LocalPoint; end: LocalPoint; minX: number; maxX: number; minZ: number; maxZ: number; centerX: number; centerZ: number }>;
type Bounds = Readonly<{ minX: number; maxX: number; minZ: number; maxZ: number }>;
type Leaf = Readonly<Bounds & { segments: readonly Segment[] }>;
type Branch = Readonly<Bounds & { left: Node; right: Node }>;
type Node = Leaf | Branch;
type TurnImpulse = Readonly<{
  stationMeters: number;
  angleRadians: number;
  halfLengthMeters: number;
  estimatedRadiusMeters: number;
}>;
type CurvatureEvent = Readonly<{ stationMeters: number; slopeChange: number }>;

const earthMetersPerDegree = 111_320;
const minimumFitSampleSpacingMeters = 0.5;
const maximumFitSampleSpacingMeters = 2;
const maximumCurveChordErrorMeters = 0.005;
const curvatureTransitionHalfLengthMeters = 12;
const treatAsStraightRadiusMeters = 200;
const routeIndexLeafSize = 8;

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

const distanceSquaredToSegment = (point: LocalPoint, start: LocalPoint, end: LocalPoint): number => {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  const progress = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared));
  return (point.x - start.x - dx * progress) ** 2 + (point.z - start.z - dz * progress) ** 2;
};

const distanceSquaredToBounds = (point: LocalPoint, bounds: Bounds): number => {
  const dx = point.x < bounds.minX ? bounds.minX - point.x : point.x > bounds.maxX ? point.x - bounds.maxX : 0;
  const dz = point.z < bounds.minZ ? bounds.minZ - point.z : point.z > bounds.maxZ ? point.z - bounds.maxZ : 0;
  return dx * dx + dz * dz;
};

const getRadiusThroughPoints = (previous: LocalPoint, current: LocalPoint, next: LocalPoint): number => {
  const firstLength = Math.hypot(current.x - previous.x, current.z - previous.z);
  const secondLength = Math.hypot(next.x - current.x, next.z - current.z);
  const thirdLength = Math.hypot(next.x - previous.x, next.z - previous.z);
  const twiceArea = Math.abs(
    (current.x - previous.x) * (next.z - previous.z) -
    (current.z - previous.z) * (next.x - previous.x),
  );
  return twiceArea <= 1e-10 ? Number.POSITIVE_INFINITY : firstLength * secondLength * thirdLength / (2 * twiceArea);
};

const buildSegmentIndex = (route: readonly LocalPoint[]): Node => {
  const segments = route.slice(1).map((end, index): Segment => {
    const start = route[index];
    return Object.freeze({
      start,
      end,
      minX: Math.min(start.x, end.x),
      maxX: Math.max(start.x, end.x),
      minZ: Math.min(start.z, end.z),
      maxZ: Math.max(start.z, end.z),
      centerX: (start.x + end.x) / 2,
      centerZ: (start.z + end.z) / 2,
    });
  });
  const build = (items: readonly Segment[]): Node => {
    const bounds = items.reduce((result, segment) => ({
      minX: Math.min(result.minX, segment.minX),
      maxX: Math.max(result.maxX, segment.maxX),
      minZ: Math.min(result.minZ, segment.minZ),
      maxZ: Math.max(result.maxZ, segment.maxZ),
    }), {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minZ: Number.POSITIVE_INFINITY,
      maxZ: Number.NEGATIVE_INFINITY,
    });
    if (items.length <= routeIndexLeafSize) return Object.freeze({ ...bounds, segments: items });
    const splitOnX = bounds.maxX - bounds.minX >= bounds.maxZ - bounds.minZ;
    const sorted = [...items].sort((first, second) =>
      (splitOnX ? first.centerX - second.centerX : first.centerZ - second.centerZ));
    const middle = Math.floor(sorted.length / 2);
    return Object.freeze({ ...bounds, left: build(sorted.slice(0, middle)), right: build(sorted.slice(middle)) });
  };
  return build(segments);
};

const getNearestRouteDistance = (point: LocalPoint, index: Node): number => {
  let nearestSquared = Number.POSITIVE_INFINITY;
  const visit = (node: Node): void => {
    if (distanceSquaredToBounds(point, node) > nearestSquared) return;
    if ("segments" in node) {
      for (const segment of node.segments) {
        nearestSquared = Math.min(nearestSquared, distanceSquaredToSegment(point, segment.start, segment.end));
      }
      return;
    }
    const leftDistance = distanceSquaredToBounds(point, node.left);
    const rightDistance = distanceSquaredToBounds(point, node.right);
    if (leftDistance <= rightDistance) {
      visit(node.left);
      visit(node.right);
    } else {
      visit(node.right);
      visit(node.left);
    }
  };
  visit(index);
  return Math.sqrt(nearestSquared);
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
  minimumRadiusMeters: number,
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
    if (absoluteAngle >= Math.PI - 0.02) {
      throw new SpiralFitError("A near-reversal cannot be represented by the selected straight-and-spiral fit.");
    }

    const estimatedRadiusMeters = ((incomingLength + outgoingLength) / 2) / absoluteAngle;

    turns.push(Object.freeze({
      stationMeters: cumulativeDistances[index],
      angleRadians,
      halfLengthMeters: Math.max(curvatureTransitionHalfLengthMeters, absoluteAngle * minimumRadiusMeters),
      estimatedRadiusMeters,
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
  minimumRadiusMeters: number,
  events: readonly CurvatureEvent[],
): readonly number[] => {
  const maximumCurvature = 1 / minimumRadiusMeters;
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
    return Math.max(-maximumCurvature, Math.min(maximumCurvature, curvature));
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

const getCurvatureSampleSpacing = (curvature: number): number => {
  if (curvature <= 1e-9) return maximumFitSampleSpacingMeters;
  const spacingForChordError = Math.sqrt(8 * maximumCurveChordErrorMeters / curvature);
  return Math.max(
    minimumFitSampleSpacingMeters,
    Math.min(maximumFitSampleSpacingMeters, spacingForChordError),
  );
};

const createFitStations = (
  totalDistanceMeters: number,
  turns: readonly TurnImpulse[],
  curvatureEvents: readonly CurvatureEvent[],
  minimumRadiusMeters: number,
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
    minimumRadiusMeters,
    curvatureEvents,
  );
  const stations = [orderedCoarseStations[0]];
  for (let index = 1; index < orderedCoarseStations.length; index += 1) {
    const start = orderedCoarseStations[index - 1];
    const end = orderedCoarseStations[index];
    const maximumCurvature = Math.max(Math.abs(coarseCurvatures[index - 1]), Math.abs(coarseCurvatures[index]));
    const spacing = getCurvatureSampleSpacing(maximumCurvature);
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
    const headingChange = (curvatures[index - 1] + curvatures[index]) * distance / 2;
    const middleHeading = heading + headingChange / 2;
    x += Math.cos(middleHeading) * distance;
    z += Math.sin(middleHeading) * distance;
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
  parameters: SpiralFitParameters,
  turns: readonly TurnImpulse[],
): readonly LocalPoint[] => {
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  const curvatureEvents = getCurvatureEvents(turns);
  const stations = createFitStations(totalDistanceMeters, turns, curvatureEvents, parameters.minimumRadiusMeters);
  const curvatures = getCurvatureAtStations(stations, turns, parameters.minimumRadiusMeters, curvatureEvents);
  const fitted = integrateCurvature(localPoints, cumulativeDistances, stations, curvatures);
  for (let index = 1; index < fitted.length - 1; index += 1) {
    if (getRadiusThroughPoints(fitted[index - 1], fitted[index], fitted[index + 1]) < parameters.minimumRadiusMeters - 0.05) {
      throw new SpiralFitError("The fitted alignment would violate the selected minimum radius.");
    }
  }

  const fittedIndex = buildSegmentIndex(fitted);
  const sourceIndex = buildSegmentIndex(localPoints);
  let maximumDeviation = 0;
  for (const point of localPoints) {
    maximumDeviation = Math.max(maximumDeviation, getNearestRouteDistance(point, fittedIndex));
  }
  for (const point of fitted) {
    maximumDeviation = Math.max(maximumDeviation, getNearestRouteDistance(point, sourceIndex));
  }
  if (maximumDeviation > parameters.maximumTranslationMeters + 1e-6) {
    throw new SpiralFitError(
      `The fitted alignment deviates by ${maximumDeviation.toFixed(1)} m, exceeding the ${parameters.maximumTranslationMeters} m translation limit.`,
    );
  }
  return fitted;
};

export const fitTrackWithStraightsAndSpirals = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  parameters: SpiralFitParameters = defaultSpiralFitParameters,
): readonly TrackPoint[] => {
  if (points.length < 3) return points;
  if (!Number.isFinite(parameters.maximumTranslationMeters) || parameters.maximumTranslationMeters <= 0 ||
    !Number.isFinite(parameters.minimumRadiusMeters) || parameters.minimumRadiusMeters <= 0) {
    throw new SpiralFitError("Maximum translation and minimum radius must both be positive finite values.");
  }

  const localPoints = toLocalPoints(points, projection);
  const cumulativeDistances = getCumulativeDistances(localPoints);
  const totalDistanceMeters = cumulativeDistances[cumulativeDistances.length - 1];
  if (totalDistanceMeters <= 1e-6) return points;

  const allTurns = getTurnImpulses(localPoints, cumulativeDistances, parameters.minimumRadiusMeters);
  const curvedTurns = allTurns.filter((turn) => turn.estimatedRadiusMeters < treatAsStraightRadiusMeters);
  let fittedLocalPoints: readonly LocalPoint[];
  try {
    fittedLocalPoints = buildCurvatureFit(localPoints, cumulativeDistances, parameters, curvedTurns);
  } catch (error) {
    if (!(error instanceof SpiralFitError) || curvedTurns.length === allTurns.length) throw error;
    fittedLocalPoints = buildCurvatureFit(localPoints, cumulativeDistances, parameters, allTurns);
  }

  const fitted = fittedLocalPoints.map((point) => fromLocalPoint(point, projection));
  fitted[0] = points[0];
  fitted[fitted.length - 1] = points[points.length - 1];
  return Object.freeze(fitted);
};