import { type TrackPoint } from "./gpx";
import type { TrackProjection } from "./trackGeometry";
import { fromLocalPoint, routeDistances, toLocalPoint, type LocalPoint } from "./trackSmoothingCoordinates";

const maximumLoopClosureGapMeters = 20;
const maximumLoopClosureGapFraction = 0.1;
const loopEndpointLookaheadMeters = 5;
const loopEndpointDirectionToleranceRadians = Math.PI / 6;
const loopClosureAdjustmentLengthMeters = 20;
const loopClosureSampleSpacingMeters = 1;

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

export const isLoopRoute = (points: readonly TrackPoint[], projection: TrackProjection): boolean => {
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

export const closeLoopRoute = (
  points: readonly TrackPoint[],
  projection: TrackProjection,
  shouldClose = isLoopRoute(points, projection),
): readonly TrackPoint[] => {
  if (!shouldClose) return points;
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
  const adjustedDistances = [...sampleDistances].sort((first, second) => first - second);
  const adjusted = adjustedDistances.map((distance) => {
    const point = sourcePointAtDistance.get(distance) ?? localPointAtDistance(local, distances, distance);
    if (distance <= adjustmentLength) {
      return adjustEndpoint(point, startPositionChange, startTangentChange, distance / adjustmentLength, adjustmentLength);
    }
    const distanceFromEnd = totalDistance - distance;
    if (distanceFromEnd <= adjustmentLength) {
      return adjustEndpoint(point, endPositionChange, endTangentChange, distanceFromEnd / adjustmentLength, adjustmentLength);
    }
    return point;
  });
  const startStep = adjustedDistances[1];
  const endStep = totalDistance - adjustedDistances[adjustedDistances.length - 2];
  adjusted[1] = Object.freeze({
    x: closurePoint.x + targetTangent.x * startStep,
    z: closurePoint.z + targetTangent.z * startStep,
    elevationMeters: closurePoint.elevationMeters + targetTangent.elevationPerMeter * startStep,
  });
  adjusted[adjusted.length - 2] = Object.freeze({
    x: closurePoint.x - targetTangent.x * endStep,
    z: closurePoint.z - targetTangent.z * endStep,
    elevationMeters: closurePoint.elevationMeters - targetTangent.elevationPerMeter * endStep,
  });
  return Object.freeze(adjusted.map((point) => fromLocalPoint(point, projection)));
};