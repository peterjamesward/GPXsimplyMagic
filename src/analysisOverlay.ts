import { getTrackSegmentDistanceMeters, type TrackPoint } from "./gpx";
import type { TrackRoutePoint } from "./trackGeometry";

export type AnalysisDistanceRange = Readonly<{
  startDistanceMeters: number;
  endDistanceMeters: number;
}>;

export type AnalysisRouteOverlay = Readonly<{
  id: string;
  color: string;
  points: readonly TrackPoint[];
  profilePoints: readonly TrackRoutePoint[];
}>;

export type AnalysisSectionSelection = Readonly<{
  points: readonly TrackPoint[];
  profilePoints: readonly TrackRoutePoint[];
}>;

export const originalRouteOverlayColor = "#ff5d73";
export const analysisSelectionColor = "#46f2d5";

export const getTrackSectionPoints = (
  points: readonly TrackPoint[],
  range: AnalysisDistanceRange,
): readonly TrackPoint[] => {
  const indices = getTrackSectionIndices(points, range);
  return indices === null ? Object.freeze([]) : Object.freeze(points.slice(indices[0], indices[1] + 1));
};

export const getTrackSectionIndices = (
  points: readonly TrackPoint[],
  range: AnalysisDistanceRange,
): readonly [number, number] | null => {
  if (points.length < 2 || range.endDistanceMeters <= range.startDistanceMeters) return null;

  const distances = [0];
  let distance = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    distance += getTrackSegmentDistanceMeters(points[index], points[index + 1]);
    distances.push(distance);
  }

  let startIndex = 0;
  while (startIndex < points.length - 1 && distances[startIndex + 1] <= range.startDistanceMeters) {
    startIndex += 1;
  }
  startIndex = Math.min(points.length - 2, startIndex);
  let endIndex = Math.min(points.length - 1, startIndex + 1);
  while (endIndex < points.length - 1 && distances[endIndex] < range.endDistanceMeters) {
    endIndex += 1;
  }
  return Object.freeze([startIndex, Math.max(startIndex + 1, endIndex)] as const);
};

export const getCorrespondingTrackSectionIndices = (
  sourcePoints: readonly TrackPoint[],
  transformedPoints: readonly TrackPoint[],
  range: AnalysisDistanceRange,
): readonly [number, number] | null => {
  const sourceIndices = getTrackSectionIndices(sourcePoints, range);
  if (sourceIndices === null) return null;
  const start = sourcePoints[sourceIndices[0]];
  const end = sourcePoints[sourceIndices[1]];
  if (start === undefined || end === undefined) return null;
  const transformedStartIndex = transformedPoints.indexOf(start);
  const transformedEndIndex = transformedPoints.indexOf(end, transformedStartIndex + 1);
  return transformedStartIndex < 0 || transformedEndIndex <= transformedStartIndex
    ? null
    : Object.freeze([transformedStartIndex, transformedEndIndex] as const);
};

export const getCorrespondingTrackSectionPoints = (
  sourcePoints: readonly TrackPoint[],
  transformedPoints: readonly TrackPoint[],
  range: AnalysisDistanceRange,
): readonly TrackPoint[] | null => {
  const indices = getCorrespondingTrackSectionIndices(sourcePoints, transformedPoints, range);
  return indices === null
    ? null
    : Object.freeze(transformedPoints.slice(indices[0], indices[1] + 1));
};

export const createAnalysisRouteOverlay = (
  id: string,
  color: string,
  sourcePoints: readonly TrackPoint[],
  range: AnalysisDistanceRange,
  profilePoints: readonly TrackRoutePoint[] = createProfileRoutePoints(sourcePoints),
): AnalysisRouteOverlay | null => {
  const indices = getTrackSectionIndices(sourcePoints, range);
  if (indices === null) return null;
  const [startIndex, endIndex] = indices;
  return Object.freeze({
    id,
    color,
    points: Object.freeze(sourcePoints.slice(startIndex, endIndex + 1)),
    profilePoints: Object.freeze(profilePoints.slice(startIndex, endIndex + 1)),
  });
};

export const createProfileRoutePoints = (points: readonly TrackPoint[]): readonly TrackRoutePoint[] => {
  let distanceMeters = 0;
  return Object.freeze(points.map((point, index) => {
    const previous = points[index - 1];
    const next = points[index + 1];
    if (previous !== undefined) distanceMeters += getTrackSegmentDistanceMeters(previous, point);
    const nextDistance = next === undefined ? 0 : getTrackSegmentDistanceMeters(point, next);
    return Object.freeze({
      x: 0,
      y: point.elevationMeters,
      z: 0,
      pointNumber: index + 1,
      distanceMeters,
      gradientPercent: next === undefined || nextDistance === 0
        ? null
        : ((next.elevationMeters - point.elevationMeters) / nextDistance) * 100,
      altitudeMeters: point.elevationMeters,
    });
  }));
};

export const createAnalysisSectionSelection = (
  sourcePoints: readonly TrackPoint[],
  displayedPoints: readonly TrackPoint[],
  range: AnalysisDistanceRange,
): AnalysisSectionSelection | null => {
  const indices = getCorrespondingTrackSectionIndices(sourcePoints, displayedPoints, range);
  if (indices === null) return null;
  const [startIndex, endIndex] = indices;
  const displayedProfilePoints = createProfileRoutePoints(displayedPoints);
  return Object.freeze({
    points: Object.freeze(displayedPoints.slice(startIndex, endIndex + 1)),
    profilePoints: Object.freeze(displayedProfilePoints.slice(startIndex, endIndex + 1)),
  });
};

export const getProfileSectionPoints = (
  points: readonly TrackRoutePoint[],
  range: AnalysisDistanceRange,
): readonly TrackRoutePoint[] => {
  if (points.length < 2 || range.endDistanceMeters <= range.startDistanceMeters) return Object.freeze([]);
  let startIndex = points.findIndex(({ distanceMeters }) => distanceMeters >= range.startDistanceMeters);
  if (startIndex < 0) startIndex = points.length - 2;
  startIndex = Math.max(0, startIndex - 1);
  let endIndex = points.findIndex(({ distanceMeters }) => distanceMeters >= range.endDistanceMeters);
  if (endIndex < 0) endIndex = points.length - 1;
  if (endIndex <= startIndex) endIndex = Math.min(points.length - 1, startIndex + 1);
  return Object.freeze(points.slice(startIndex, endIndex + 1));
};