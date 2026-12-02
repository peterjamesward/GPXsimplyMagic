import type { Track } from "./gpx";
import type { OpenStreetMapFeatures } from "./openStreetMap";
import { createLandUseSpatialIndex } from "./openStreetMap";
import type { TrackMeshData, TrackRoutePoint } from "./trackGeometry";
import { createTrackMeshData } from "./trackGeometry";
import {
  applyTrackSectionCorrection,
  createRoadSpatialIndex,
  type TrackSectionCorrection,
  type TrackSectionCorrectionOption,
} from "./trackSmoothing";
import { defaultSpiralFitParameters, type SpiralFitParameters } from "./trackSpiralFit";

export type RouteAnalysisStatus = "loading" | "available" | "unavailable";
export type RouteElevationStatus = "not-loaded" | "view-only" | "route-loading" | "route-loaded" | "route-unavailable";

export type RouteAnalysisSection = Readonly<{
  id: string;
  startDistanceMeters: number;
  endDistanceMeters: number;
  startDistanceKm: number;
  endDistanceKm: number;
  characteristics: readonly string[];
}>;

export type RouteAnalysisRecommendation = Readonly<{
  id: string;
  title: string;
  reason: string;
  explanation: string;
  option: TrackSectionCorrectionOption | null;
  sectionId: string | null;
  sectionStartMeters: number | null;
  sectionEndMeters: number | null;
}>;

export const getRecommendationCorrection = (
  recommendation: RouteAnalysisRecommendation,
): TrackSectionCorrection | null => recommendation.option === null ||
  recommendation.sectionId === null ||
  recommendation.sectionStartMeters === null ||
  recommendation.sectionEndMeters === null
  ? null
  : Object.freeze({
      id: recommendation.id,
      option: recommendation.option,
      sectionStartMeters: recommendation.sectionStartMeters,
      sectionEndMeters: recommendation.sectionEndMeters,
      strengthPercent: 100,
    });

export const getAppliedRecommendationCorrection = (
  recommendation: RouteAnalysisRecommendation,
  corrections: readonly TrackSectionCorrection[],
): TrackSectionCorrection | null => {
  const proposal = getRecommendationCorrection(recommendation);
  if (proposal === null) return null;
  return corrections.find(({ id, strengthPercent }) => id === proposal.id && strengthPercent > 0) ?? null;
};

export const getRecommendationPreviewCorrection = (
  recommendation: RouteAnalysisRecommendation,
  corrections: readonly TrackSectionCorrection[],
  adjustingRecommendationId: string | null,
): TrackSectionCorrection | null => {
  const proposal = getRecommendationCorrection(recommendation);
  if (proposal === null) return null;
  if (adjustingRecommendationId !== proposal.id) return proposal;
  return corrections.find(({ id }) => id === proposal.id) ?? proposal;
};

export type RouteAnalysis = Readonly<{
  sourceDescription: string;
  pointCount: number;
  distanceKm: number;
  pointsPerKm: number;
  timestampedPointCount: number;
  mapStatus: RouteAnalysisStatus;
  mappedRoadCount: number;
  roadSnapEligiblePercent: number | null;
  roadMatchPercent: number | null;
  mainRoadPercent: number | null;
  bridgeSampleCount: number;
  tunnelSampleCount: number;
  elevationStatus: RouteElevationStatus;
  elevationSource: string | null;
  elevationSampleCount: number | null;
  elevationSampleTotal: number | null;
  sections: readonly RouteAnalysisSection[];
  recommendations: readonly RouteAnalysisRecommendation[];
}>;

export type RouteAnalysisContext = Readonly<{
  geometry?: TrackMeshData;
  mapStatus?: RouteAnalysisStatus;
  mapFeatures?: OpenStreetMapFeatures;
  elevationStatus?: RouteElevationStatus;
  elevationAt?: (latitude: number, longitude: number) => number | null;
  elevationSource?: string | null;
  spiralFitParameters?: SpiralFitParameters;
  appliedCorrectionIds?: readonly string[];
}>;

type LocalPosition = Readonly<{ x: number; z: number; altitudeMeters: number }>;
type CurveSignal = Readonly<{
  distanceMeters: number;
  radiusMeters: number;
  turnDegrees: number;
  gradePercent: number;
}>;
type RoadSignal = Readonly<{
  distanceMeters: number;
  snapEligible: boolean;
  matched: boolean;
  bridgeOrTunnel: boolean;
}>;
type ElevationSignal = Readonly<{ distanceMeters: number; available: boolean }>;
type MutableSection = {
  startDistanceMeters: number;
  endDistanceMeters: number;
  pointCount: number;
  mapSamples: number;
  snapEligibleRoadSamples: number;
  builtUpSamples: number;
  mainRoadSamples: number;
  waterSamples: number;
  bridgeSamples: number;
  tunnelSamples: number;
  tightBendSamples: number;
  sweepingBendSamples: number;
  elevationSamples: number;
  elevationSampleTotal: number;
};

const sectionLengthMeters = 500;
const mapSampleSpacingMeters = 50;
const curvatureSampleSpacingMeters = 25;
const curvatureLookaroundMeters = 30;
const tightBendRadiusMeters = 60;
const sweepingBendRadiusMeters = 300;
const maximumRoadMatchMeters = 20;
const roadSnapToleranceMeters = 5;
const hairpinTurnDegrees = 105;
const hairpinMaximumRadiusMeters = 60;
const hairpinMinimumClimbPercent = 4;
const hairpinClusterDistanceMeters = 200;
const hairpinRangePaddingMeters = 50;
const maximumElevationSamples = 256;
const majorRoadTypes = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link"]);

const createMutableSection = (index: number, totalDistanceMeters: number): MutableSection => ({
  startDistanceMeters: index * sectionLengthMeters,
  endDistanceMeters: Math.min(totalDistanceMeters, (index + 1) * sectionLengthMeters),
  pointCount: 0,
  mapSamples: 0,
  snapEligibleRoadSamples: 0,
  builtUpSamples: 0,
  mainRoadSamples: 0,
  waterSamples: 0,
  bridgeSamples: 0,
  tunnelSamples: 0,
  tightBendSamples: 0,
  sweepingBendSamples: 0,
  elevationSamples: 0,
  elevationSampleTotal: 0,
});

const positionAtDistance = (points: readonly TrackRoutePoint[], distanceMeters: number): LocalPosition => {
  if (distanceMeters <= points[0].distanceMeters) return points[0];
  const last = points[points.length - 1];
  if (distanceMeters >= last.distanceMeters) return last;

  let low = 1;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].distanceMeters < distanceMeters) low = middle + 1;
    else high = middle;
  }

  const start = points[low - 1];
  const end = points[low];
  const segmentDistance = end.distanceMeters - start.distanceMeters;
  if (segmentDistance <= 0) return end;
  const ratio = (distanceMeters - start.distanceMeters) / segmentDistance;
  return Object.freeze({
    x: start.x + (end.x - start.x) * ratio,
    z: start.z + (end.z - start.z) * ratio,
    altitudeMeters: start.altitudeMeters + (end.altitudeMeters - start.altitudeMeters) * ratio,
  });
};

const estimateTurnRadiusMeters = (previous: LocalPosition, current: LocalPosition, next: LocalPosition, sceneUnitsPerMeter: number): number => {
  const firstX = current.x - previous.x;
  const firstZ = current.z - previous.z;
  const secondX = next.x - current.x;
  const secondZ = next.z - current.z;
  const firstLength = Math.hypot(firstX, firstZ);
  const secondLength = Math.hypot(secondX, secondZ);
  const twiceArea = Math.abs(firstX * secondZ - firstZ * secondX);
  if (twiceArea <= 1e-9) return Number.POSITIVE_INFINITY;
  const chordLength = Math.hypot(next.x - previous.x, next.z - previous.z);
  return (firstLength * secondLength * chordLength) / (2 * twiceArea * sceneUnitsPerMeter);
};

const estimateTurnDegrees = (previous: LocalPosition, current: LocalPosition, next: LocalPosition): number => {
  const firstX = current.x - previous.x;
  const firstZ = current.z - previous.z;
  const secondX = next.x - current.x;
  const secondZ = next.z - current.z;
  const firstLength = Math.hypot(firstX, firstZ);
  const secondLength = Math.hypot(secondX, secondZ);
  if (firstLength <= 1e-9 || secondLength <= 1e-9) return 0;
  const cosine = (firstX * secondX + firstZ * secondZ) / (firstLength * secondLength);
  return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
};

const lowerBound = (values: readonly number[], target: number): number => {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
};

const createDistanceSamples = (totalDistanceMeters: number, spacingMeters: number): readonly number[] =>
  Object.freeze(Array.from(
    { length: Math.max(1, Math.ceil(totalDistanceMeters / spacingMeters)) },
    (_value, index) => Math.min(totalDistanceMeters, (index + 0.5) * spacingMeters),
  ));

const createCurveSignals = (geometry: TrackMeshData, totalDistanceMeters: number): readonly CurveSignal[] => {
  if (totalDistanceMeters <= curvatureLookaroundMeters * 2) return Object.freeze([]);
  const signals: CurveSignal[] = [];
  for (
    let distance = curvatureLookaroundMeters;
    distance < totalDistanceMeters - curvatureLookaroundMeters;
    distance += curvatureSampleSpacingMeters
  ) {
    const previous = positionAtDistance(geometry.routePoints, distance - curvatureLookaroundMeters);
    const current = positionAtDistance(geometry.routePoints, distance);
    const next = positionAtDistance(geometry.routePoints, distance + curvatureLookaroundMeters);
    signals.push(Object.freeze({
      distanceMeters: distance,
      radiusMeters: estimateTurnRadiusMeters(previous, current, next, geometry.projection.sceneUnitsPerMeter),
      turnDegrees: estimateTurnDegrees(previous, current, next),
      gradePercent: ((next.altitudeMeters - previous.altitudeMeters) / (2 * curvatureLookaroundMeters)) * 100,
    }));
  }
  return Object.freeze(signals);
};

const findSignalRanges = <T extends Readonly<{ distanceMeters: number }>>(
  signals: readonly T[],
  isActive: (signal: T) => boolean,
  sampleSpacingMeters: number,
  totalDistanceMeters: number,
  minimumActiveSamples = 2,
  maximumInactiveSamples = 1,
): readonly Readonly<{ startDistanceMeters: number; endDistanceMeters: number }>[] => {
  const ranges: { startDistanceMeters: number; endDistanceMeters: number }[] = [];
  let firstActiveIndex = -1;
  let lastActiveIndex = -1;
  let activeCount = 0;

  const finishRange = (): void => {
    if (firstActiveIndex < 0 || activeCount < minimumActiveSamples) return;
    const first = signals[firstActiveIndex];
    const last = signals[lastActiveIndex];
    if (first === undefined || last === undefined) return;
    const startDistanceMeters = Math.max(0, first.distanceMeters - sampleSpacingMeters / 2);
    const endDistanceMeters = Math.min(totalDistanceMeters, last.distanceMeters + sampleSpacingMeters / 2);
    if (endDistanceMeters > startDistanceMeters) {
      ranges.push(Object.freeze({ startDistanceMeters, endDistanceMeters }));
    }
  };

  signals.forEach((signal, index) => {
    if (isActive(signal)) {
      if (firstActiveIndex < 0 || index - lastActiveIndex > maximumInactiveSamples + 1) {
        finishRange();
        firstActiveIndex = index;
        activeCount = 0;
      }
      lastActiveIndex = index;
      activeCount += 1;
    } else if (firstActiveIndex >= 0 && index - lastActiveIndex > maximumInactiveSamples) {
      finishRange();
      firstActiveIndex = -1;
      lastActiveIndex = -1;
      activeCount = 0;
    }
  });
  finishRange();
  return Object.freeze(ranges);
};

const countElevationSamples = (
  geometry: TrackMeshData,
  totalDistanceMeters: number,
  elevationAt: (latitude: number, longitude: number) => number | null,
  sections: MutableSection[],
): Readonly<{ sampled: number; total: number; signals: readonly ElevationSignal[] }> => {
  const total = Math.max(2, Math.min(maximumElevationSamples, Math.ceil(totalDistanceMeters / 100) + 1));
  const { projection } = geometry;
  let sampled = 0;
  const signals: ElevationSignal[] = [];
  for (let index = 0; index < total; index += 1) {
    const distanceMeters = (index / (total - 1)) * totalDistanceMeters;
    const section = sections[Math.min(sections.length - 1, Math.floor(distanceMeters / sectionLengthMeters))];
    section.elevationSampleTotal += 1;
    const position = positionAtDistance(geometry.routePoints, distanceMeters);
    const latitude = projection.centerLatitude + position.z / (111_320 * projection.sceneUnitsPerMeter);
    const longitude = projection.centerLongitude + position.x / (
      111_320 * projection.sceneUnitsPerMeter * projection.longitudeScale
    );
    const available = elevationAt(latitude, longitude) !== null;
    signals.push(Object.freeze({ distanceMeters, available }));
    if (available) {
      sampled += 1;
      section.elevationSamples += 1;
    }
  }
  return Object.freeze({ sampled, total, signals: Object.freeze(signals) });
};

const characteristicsForSection = (section: MutableSection, mapStatus: RouteAnalysisStatus): readonly string[] => {
  const characteristics: string[] = [];
  const lengthKm = (section.endDistanceMeters - section.startDistanceMeters) / 1000;
  const pointsPerKm = lengthKm > 0 ? section.pointCount / lengthKm : 0;
  if (pointsPerKm >= 100) characteristics.push("Dense point sampling");
  if (mapStatus === "available") {
    const sampleCount = Math.max(1, section.mapSamples);
    if (section.builtUpSamples / sampleCount >= 0.2) characteristics.push("Built-up area");
    if (section.mainRoadSamples / sampleCount >= 0.25) characteristics.push("Main-road corridor");
    if (section.snapEligibleRoadSamples / sampleCount >= 0.1) characteristics.push("Road centre line within 5 m");
    if (section.waterSamples / sampleCount >= 0.1) characteristics.push("Mapped water nearby");
    if (section.bridgeSamples > 0) characteristics.push("Bridge crossing · DEM caution");
    if (section.tunnelSamples > 0) characteristics.push("Tunnel · DEM caution");
  }
  if (section.tightBendSamples >= 3) characteristics.push("Tight bends");
  if (section.sweepingBendSamples >= 5) characteristics.push("Sweeping bends");
  if (
    section.elevationSampleTotal > 0 &&
    section.elevationSamples / section.elevationSampleTotal >= 0.8 &&
    section.bridgeSamples === 0 &&
    section.tunnelSamples === 0
  ) characteristics.push("Digital height data available");
  return Object.freeze(characteristics);
};

const createSections = (sections: readonly MutableSection[], mapStatus: RouteAnalysisStatus): readonly RouteAnalysisSection[] => {
  const classified = sections
    .map((section) => ({
      startDistanceMeters: section.startDistanceMeters,
      endDistanceMeters: section.endDistanceMeters,
      characteristics: characteristicsForSection(section, mapStatus),
    }))
    .filter(({ characteristics }) => characteristics.length > 0);

  const merged: RouteAnalysisSection[] = [];
  classified.forEach((section) => {
    const previous = merged.at(-1);
    const sameCharacteristics = previous?.characteristics.join("|") === section.characteristics.join("|");
    if (previous !== undefined && sameCharacteristics && Math.abs(previous.endDistanceKm * 1000 - section.startDistanceMeters) < 1e-6) {
      merged[merged.length - 1] = Object.freeze({
        ...previous,
        endDistanceMeters: section.endDistanceMeters,
        endDistanceKm: section.endDistanceMeters / 1000,
      });
      return;
    }
    merged.push(Object.freeze({
      id: `${Math.round(section.startDistanceMeters)}-${Math.round(section.endDistanceMeters)}`,
      startDistanceMeters: section.startDistanceMeters,
      endDistanceMeters: section.endDistanceMeters,
      startDistanceKm: section.startDistanceMeters / 1000,
      endDistanceKm: section.endDistanceMeters / 1000,
      characteristics: section.characteristics,
    }));
  });
  return Object.freeze(merged);
};

const getHairpinRanges = (
  curves: readonly CurveSignal[],
  roads: readonly RoadSignal[],
  totalDistanceMeters: number,
): readonly Readonly<{ startDistanceMeters: number; endDistanceMeters: number }>[] => {
  const events = curves.filter((curve) => {
    if (
      curve.turnDegrees < hairpinTurnDegrees ||
      curve.radiusMeters > hairpinMaximumRadiusMeters ||
      curve.gradePercent < hairpinMinimumClimbPercent
    ) return false;
    const nearestRoadSignal = roads.reduce<RoadSignal | null>((nearest, road) =>
      nearest === null || Math.abs(road.distanceMeters - curve.distanceMeters) < Math.abs(nearest.distanceMeters - curve.distanceMeters)
        ? road
        : nearest,
    null);
    return nearestRoadSignal !== null && nearestRoadSignal.snapEligible &&
      Math.abs(nearestRoadSignal.distanceMeters - curve.distanceMeters) <= mapSampleSpacingMeters;
  });
  const clusters: CurveSignal[][] = [];
  events.forEach((event) => {
    const cluster = clusters.at(-1);
    const previous = cluster?.at(-1);
    if (cluster !== undefined && previous !== undefined && event.distanceMeters - previous.distanceMeters <= hairpinClusterDistanceMeters) {
      cluster.push(event);
    } else {
      clusters.push([event]);
    }
  });

  return Object.freeze(clusters
    .filter((cluster) => cluster.length >= 2)
    .map((cluster) => Object.freeze({
      startDistanceMeters: Math.max(0, cluster[0].distanceMeters - hairpinRangePaddingMeters),
      endDistanceMeters: Math.min(totalDistanceMeters, cluster[cluster.length - 1].distanceMeters + hairpinRangePaddingMeters),
    })));
};

const createRecommendations = (
  trackPointDistances: readonly number[],
  totalDistanceMeters: number,
  curveSignals: readonly CurveSignal[],
  roadSignals: readonly RoadSignal[],
  elevationSignals: readonly ElevationSignal[],
  mapStatus: RouteAnalysisStatus,
): readonly RouteAnalysisRecommendation[] => {
  const recommendations: RouteAnalysisRecommendation[] = [];
  const add = (
    option: TrackSectionCorrectionOption,
    title: string,
    reason: string,
    explanation: string,
    range: Readonly<{ startDistanceMeters: number; endDistanceMeters: number }>,
  ): void => {
    const id = `${option}:${Math.round(range.startDistanceMeters)}-${Math.round(range.endDistanceMeters)}`;
    recommendations.push(Object.freeze({
      id,
      title,
      reason,
      explanation,
      option,
      sectionId: id,
      sectionStartMeters: range.startDistanceMeters,
      sectionEndMeters: range.endDistanceMeters,
    }));
  };
  const densitySpacingMeters = 50;
  const densitySignals = createDistanceSamples(totalDistanceMeters, densitySpacingMeters).map((distanceMeters) => {
    const start = Math.max(0, distanceMeters - 100);
    const end = Math.min(totalDistanceMeters, distanceMeters + 100);
    const pointCount = lowerBound(trackPointDistances, end + 1e-6) - lowerBound(trackPointDistances, start);
    const lengthKm = (end - start) / 1000;
    return Object.freeze({ distanceMeters, pointsPerKm: lengthKm > 0 ? pointCount / lengthKm : 0 });
  });
  findSignalRanges(densitySignals, ({ pointsPerKm }) => pointsPerKm >= 100, densitySpacingMeters, totalDistanceMeters, 3)
    .forEach((range) => {
      const localDensity = densitySignals
        .filter((signal) => signal.distanceMeters >= range.startDistanceMeters && signal.distanceMeters <= range.endDistanceMeters)
        .reduce((sum, signal, _index, matched) => sum + signal.pointsPerKm / matched.length, 0);
      add(
        "simplifyByTriangleArea",
        "Shape-preserving prune",
        `Dense recording here: about ${Math.round(localDensity)} points per kilometre.`,
        "Prune only this dense interval, preserving route endpoints and the least significant local shape. Select this recommendation to highlight its section; apply it to inspect the result.",
        range,
      );
    });

  findSignalRanges(curveSignals, ({ radiusMeters }) => radiusMeters < sweepingBendRadiusMeters, curvatureSampleSpacingMeters, totalDistanceMeters, 4)
    .forEach((range) => {
      const radii = curveSignals.filter((signal) =>
        signal.distanceMeters >= range.startDistanceMeters && signal.distanceMeters <= range.endDistanceMeters,
      ).map(({ radiusMeters }) => radiusMeters).filter(Number.isFinite);
      const minimumRadius = radii.length === 0 ? null : Math.min(...radii);
      add(
        "fitStraightsAndSpirals",
        "Fit curve",
        `Sustained bends${minimumRadius === null ? "" : `, with sampled radius down to about ${Math.round(minimumRadius)} m`}.`,
        "Fit a gradual curve through this bend sequence. The configured translation and minimum-radius limits are applied locally; selecting this recommendation highlights its section.",
        range,
      );
    });

  if (mapStatus === "available") {
    findSignalRanges(roadSignals, ({ snapEligible }) => snapEligible, mapSampleSpacingMeters, totalDistanceMeters, 2)
      .forEach((range) => {
        const samples = roadSignals.filter((signal) =>
          signal.distanceMeters >= range.startDistanceMeters && signal.distanceMeters <= range.endDistanceMeters,
        );
        const matchPercent = Math.round((samples.filter(({ snapEligible }) => snapEligible).length / Math.max(1, samples.length)) * 100);
        add(
          "alignToRoads",
          "Align to road centre line",
          `Mapped road centre line is within 5 m for ${matchPercent}% of nearby samples.`,
          "Align only this interval to nearby OpenStreetMap road centre lines. Parallel roads can still be confused; selecting this recommendation highlights the section before you apply it.",
          range,
        );
      });
  }

  const cautionAt = (distanceMeters: number): boolean => roadSignals.some((signal) =>
    signal.bridgeOrTunnel && Math.abs(signal.distanceMeters - distanceMeters) <= mapSampleSpacingMeters,
  );
  const usableElevationSignals = elevationSignals.map((signal) => Object.freeze({
    ...signal,
    usable: signal.available && !cautionAt(signal.distanceMeters),
  }));
  const elevationSpacingMeters = usableElevationSignals.length < 2
    ? 100
    : totalDistanceMeters / (usableElevationSignals.length - 1);
  findSignalRanges(usableElevationSignals, ({ usable }) => usable, elevationSpacingMeters, totalDistanceMeters, 3, 0)
    .forEach((range) => {
      const localSamples = usableElevationSignals.filter((signal) =>
        signal.distanceMeters >= range.startDistanceMeters && signal.distanceMeters <= range.endDistanceMeters,
      );
      add(
        "useDemElevations",
        "Use digital height data",
        `Digital height data covers ${localSamples.length} samples in this interval.`,
        "Use the available LiDAR or Terrarium heights only in this interval. This checks coverage, not vertical accuracy; bridge and tunnel samples are excluded.",
        range,
      );
    });

  if (mapStatus === "available") {
    getHairpinRanges(curveSignals, roadSignals, totalDistanceMeters).forEach((range) => {
      const turns = curveSignals.filter((signal) =>
        signal.distanceMeters >= range.startDistanceMeters + hairpinRangePaddingMeters &&
        signal.distanceMeters <= range.endDistanceMeters - hairpinRangePaddingMeters &&
        signal.turnDegrees >= hairpinTurnDegrees && signal.radiusMeters <= hairpinMaximumRadiusMeters,
      );
      const averageGrade = turns.length === 0
        ? hairpinMinimumClimbPercent
        : turns.reduce((total, signal) => total + signal.gradePercent, 0) / turns.length;
      const localRoadSignals = roadSignals.filter((signal) =>
        signal.distanceMeters >= range.startDistanceMeters && signal.distanceMeters <= range.endDistanceMeters,
      );
      const snapPercent = Math.round((localRoadSignals.filter(({ snapEligible }) => snapEligible).length /
        Math.max(1, localRoadSignals.length)) * 100);
      const availablePercent = Math.round((localRoadSignals.filter(({ matched }) => matched).length /
        Math.max(1, localRoadSignals.length)) * 100);
      add(
        "smoothHairpin",
        "Smooth hairpin",
        `Steep climb (~${averageGrade.toFixed(1)}%) with ${turns.length} tight bends; mapped centre lines are within 5 m at ${snapPercent}% of samples (${availablePercent}% have a road within 20 m).`,
        "Adds route samples at about 2 m spacing, matches them to a continuous nearby road centre line, then applies a modest clothoid fit with a 3 m minimum radius and at most 2.25 m movement from that aligned line. Selecting this recommendation highlights its section; mapped geometry is a guide, not a verified pavement boundary.",
        range,
      );
    });
  }

  return Object.freeze(recommendations.sort((left, right) =>
    (left.sectionStartMeters ?? 0) - (right.sectionStartMeters ?? 0) || left.title.localeCompare(right.title),
  ));
};

export const analyzeRoute = (track: Track, context: RouteAnalysisContext = {}): RouteAnalysis => {
  const geometry = context.geometry ?? createTrackMeshData(track.points);
  const totalDistanceMeters = geometry.routePoints.at(-1)?.distanceMeters ?? 0;
  const distanceKm = totalDistanceMeters / 1000;
  const pointsPerKm = distanceKm > 0 ? track.points.length / distanceKm : 0;
  const timestampedPointCount = Math.min(track.points.length, Math.max(0, track.timestampedPointCount ?? 0));
  const sourceDescription = timestampedPointCount > 0
    ? `Timestamp metadata is present on ${timestampedPointCount.toLocaleString()} of ${track.points.length.toLocaleString()} points. This is consistent with a recorded activity, but not conclusive.`
    : "No timestamps found. The source is unknown; their absence does not mean this is a planned route.";
  const mapStatus = context.mapStatus ?? "loading";
  const elevationStatus = context.elevationStatus ?? "not-loaded";
  const features = context.mapFeatures;
  const mutableSections = Array.from(
    { length: Math.max(1, Math.ceil(totalDistanceMeters / sectionLengthMeters)) },
    (_value, index) => createMutableSection(index, totalDistanceMeters),
  );
  geometry.routePoints.forEach((point) => {
    const section = mutableSections[Math.min(mutableSections.length - 1, Math.floor(point.distanceMeters / sectionLengthMeters))];
    section.pointCount += 1;
  });

  const curveSignals = createCurveSignals(geometry, totalDistanceMeters);
  curveSignals.forEach(({ distanceMeters, radiusMeters }) => {
    const section = mutableSections[Math.min(mutableSections.length - 1, Math.floor(distanceMeters / sectionLengthMeters))];
    if (radiusMeters < tightBendRadiusMeters) section.tightBendSamples += 1;
    else if (radiusMeters < sweepingBendRadiusMeters) section.sweepingBendSamples += 1;
  });

  const roads = features?.roads ?? [];
  const roadIndex = createRoadSpatialIndex(roads, geometry.projection);
  const landUseIndex = createLandUseSpatialIndex(features?.areas ?? [], features?.buildings ?? []);
  const mapSampleCount = Math.max(1, Math.ceil(totalDistanceMeters / mapSampleSpacingMeters));
  let matchedRoadSamples = 0;
  let snapEligibleRoadSamples = 0;
  let mainRoadSamples = 0;
  let bridgeSampleCount = 0;
  let tunnelSampleCount = 0;
  let waterSampleCount = 0;
  const roadSignals: RoadSignal[] = [];
  if (mapStatus === "available") {
    for (let index = 0; index < mapSampleCount; index += 1) {
      const distance = Math.min(totalDistanceMeters, index * mapSampleSpacingMeters + mapSampleSpacingMeters / 2);
      const position = positionAtDistance(geometry.routePoints, distance);
      const section = mutableSections[Math.min(mutableSections.length - 1, Math.floor(distance / sectionLengthMeters))];
      section.mapSamples += 1;
      const category = landUseIndex.getCategoryAt(position.x, position.z);
      if (category === "residential" || category === "industrial") section.builtUpSamples += 1;
      if (category === "water") {
        section.waterSamples += 1;
        waterSampleCount += 1;
      }
      const roadMatch = roadIndex.nearest({
        x: position.x / geometry.projection.sceneUnitsPerMeter,
        z: position.z / geometry.projection.sceneUnitsPerMeter,
      }, maximumRoadMatchMeters);
      roadSignals.push(Object.freeze({
        distanceMeters: distance,
        matched: roadMatch !== null,
        snapEligible: roadMatch !== null && roadMatch.distanceMeters <= roadSnapToleranceMeters,
        bridgeOrTunnel: roadMatch !== null && (roadMatch.road.bridge || roadMatch.road.tunnel),
      }));
      if (roadMatch === null) continue;
      matchedRoadSamples += 1;
      if (roadMatch.distanceMeters <= roadSnapToleranceMeters) {
        snapEligibleRoadSamples += 1;
        section.snapEligibleRoadSamples += 1;
      }
      if (majorRoadTypes.has(roadMatch.road.highway)) {
        section.mainRoadSamples += 1;
        mainRoadSamples += 1;
      }
      if (roadMatch.road.bridge) {
        section.bridgeSamples += 1;
        bridgeSampleCount += 1;
      }
      if (roadMatch.road.tunnel) {
        section.tunnelSamples += 1;
        tunnelSampleCount += 1;
      }
    }
  }

  const roadMatchPercent = mapStatus === "available" && roads.length > 0
    ? Math.round((matchedRoadSamples / mapSampleCount) * 100)
    : null;
  const roadSnapEligiblePercent = mapStatus === "available" && roads.length > 0
    ? Math.round((snapEligibleRoadSamples / mapSampleCount) * 100)
    : null;
  const mainRoadPercent = mapStatus === "available" && roads.length > 0
    ? Math.round((mainRoadSamples / mapSampleCount) * 100)
    : null;
  const elevationSamples = context.elevationAt === undefined
    ? null
    : countElevationSamples(geometry, totalDistanceMeters, context.elevationAt, mutableSections);
  const elevationSampleCount = elevationSamples?.sampled ?? null;
  const elevationSampleTotal = elevationSamples?.total ?? null;
  const sections = createSections(mutableSections, mapStatus);
  const recommendations = createRecommendations(
    geometry.routePoints.map(({ distanceMeters }) => distanceMeters),
    totalDistanceMeters,
    curveSignals,
    roadSignals,
    elevationSamples?.signals ?? [],
    mapStatus,
  ).filter((recommendation) => {
    if (context.appliedCorrectionIds?.includes(recommendation.id) === true) return true;
    const correction = getRecommendationCorrection(recommendation);
    if (correction === null) return false;
    try {
      const correctedTrack = applyTrackSectionCorrection(track, correction, {
        projection: geometry.projection,
        roads,
        ...(context.elevationAt === undefined ? {} : { elevationAt: context.elevationAt }),
      }, context.spiralFitParameters ?? defaultSpiralFitParameters);
      return correctedTrack !== track;
    } catch {
      return false;
    }
  });

  return Object.freeze({
    sourceDescription,
    pointCount: track.points.length,
    distanceKm,
    pointsPerKm,
    timestampedPointCount,
    mapStatus,
    mappedRoadCount: roads.length,
    roadSnapEligiblePercent,
    roadMatchPercent,
    mainRoadPercent,
    bridgeSampleCount,
    tunnelSampleCount,
    elevationStatus,
    elevationSource: context.elevationSource ?? null,
    elevationSampleCount,
    elevationSampleTotal,
    sections,
    recommendations,
  });
};