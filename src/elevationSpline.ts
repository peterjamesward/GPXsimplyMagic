const quadraticControlSpacingMeters = 20;
const splineDegree = 2;

const getElevationAtDistance = (
  distances: readonly number[],
  elevations: readonly number[],
  distance: number,
): number => {
  if (distance <= distances[0]) return elevations[0];
  if (distance >= distances[distances.length - 1]) return elevations[elevations.length - 1];

  let low = 0;
  let high = distances.length - 1;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (distances[middle] <= distance) low = middle;
    else high = middle;
  }

  const progress = (distance - distances[low]) / (distances[high] - distances[low]);
  return elevations[low] + (elevations[high] - elevations[low]) * progress;
};

const findSpan = (
  distance: number,
  knots: readonly number[],
  controlCount: number,
): number => {
  const lastControl = controlCount - 1;
  if (distance >= knots[lastControl + 1]) return lastControl;

  let low = splineDegree;
  let high = lastControl + 1;
  let middle = Math.floor((low + high) / 2);
  while (distance < knots[middle] || distance >= knots[middle + 1]) {
    if (distance < knots[middle]) high = middle;
    else low = middle;
    middle = Math.floor((low + high) / 2);
  }
  return middle;
};

const getBasisFunctions = (
  span: number,
  distance: number,
  knots: readonly number[],
): readonly number[] => {
  const basis = new Array<number>(splineDegree + 1).fill(0);
  const left = new Array<number>(splineDegree + 1).fill(0);
  const right = new Array<number>(splineDegree + 1).fill(0);
  basis[0] = 1;

  for (let degree = 1; degree <= splineDegree; degree += 1) {
    left[degree] = distance - knots[span + 1 - degree];
    right[degree] = knots[span + degree] - distance;
    let saved = 0;
    for (let index = 0; index < degree; index += 1) {
      const denominator = right[index + 1] + left[degree - index];
      const contribution = denominator === 0 ? 0 : basis[index] / denominator;
      basis[index] = saved + right[index + 1] * contribution;
      saved = left[degree - index] * contribution;
    }
    basis[degree] = saved;
  }
  return basis;
};

export const createQuadraticElevationBSpline = (
  distancesMeters: readonly number[],
  elevationsMeters: readonly number[],
): ((distanceMeters: number) => number) => {
  if (distancesMeters.length !== elevationsMeters.length || distancesMeters.length === 0) {
    throw new RangeError("Elevation spline requires matching, non-empty distance and elevation samples.");
  }

  const distances: number[] = [];
  const elevations: number[] = [];
  distancesMeters.forEach((distance, index) => {
    if (!Number.isFinite(distance) || !Number.isFinite(elevationsMeters[index])) {
      throw new RangeError("Elevation spline samples must be finite.");
    }
    if (distances.length > 0 && distance < distances[distances.length - 1]) {
      throw new RangeError("Elevation spline distances must be ordered.");
    }
    if (distances.length > 0 && distance === distances[distances.length - 1]) {
      elevations[elevations.length - 1] = elevationsMeters[index];
    } else {
      distances.push(distance);
      elevations.push(elevationsMeters[index]);
    }
  });

  if (distances.length === 1) return () => elevations[0];

  const startDistance = distances[0];
  const endDistance = distances[distances.length - 1];
  const routeLength = endDistance - startDistance;
  const spanCount = Math.max(1, Math.ceil(routeLength / quadraticControlSpacingMeters));
  const controlCount = spanCount + splineDegree;
  const spanLength = routeLength / spanCount;
  const knots = [startDistance, startDistance, startDistance];
  for (let span = 1; span < spanCount; span += 1) {
    knots.push(startDistance + span * spanLength);
  }
  knots.push(endDistance, endDistance, endDistance);

  const controlElevations = Array.from({ length: controlCount }, (_value, index) => {
    const grevilleDistance = (knots[index + 1] + knots[index + 2]) / splineDegree;
    return getElevationAtDistance(distances, elevations, grevilleDistance);
  });
  if (controlElevations.every((elevation) => elevation === controlElevations[0])) {
    return () => controlElevations[0];
  }

  return (distanceMeters: number): number => {
    if (distanceMeters <= startDistance) return elevations[0];
    if (distanceMeters >= endDistance) return elevations[elevations.length - 1];

    const span = findSpan(distanceMeters, knots, controlCount);
    const basis = getBasisFunctions(span, distanceMeters, knots);
    return basis.reduce((elevation, weight, index) =>
      elevation + weight * controlElevations[span - splineDegree + index], 0,
    );
  };
};