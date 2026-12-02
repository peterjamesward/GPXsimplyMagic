import { getTrackSummary, type Track } from "./gpx";
import {
  getTrackDistanceAtLocation,
  getTrackLocationAtDistance,
  type RideStartLocation,
} from "./rideStartPoint";
import {
  advanceRidePlayback,
  createRidePlaybackState,
  seekRidePlayback,
  setRidePlaybackDistance,
  setRidePlaybackPlaying,
  setRidePlaybackSpeed,
  type RidePlaybackState,
} from "./ridePlayback";
import {
  defaultTrackSmoothingOptions,
  getObviousAnomalyCount,
  type TrackSectionCorrection,
  type TrackSmoothingOption,
  type TrackSmoothingOptions,
} from "./trackSmoothing";
import {
  defaultSpiralFitParameters,
  spiralFitParameterRanges,
  type SpiralFitParameter,
  type SpiralFitParameters,
} from "./trackSpiralFit";
import { getRecommendationCorrection, type RouteAnalysis } from "./routeAnalysis";

export type ViewMode = "route" | "map" | "ride";

export type AppStatus = Readonly<{
  message: string;
  isError: boolean;
}>;

export type AppModel = Readonly<{
  activeView: ViewMode;
  track: Track | null;
  trackFileName: string | null;
  processedTrack: Track | null;
  anomalousPointCount: number;
  trackSmoothingOptions: TrackSmoothingOptions;
  spiralFitParameters: SpiralFitParameters;
  routeAnalysis: RouteAnalysis | null;
  routeSectionCorrections: readonly TrackSectionCorrection[];
  selectedAnalysisSectionId: string | null;
  selectedAnalysisRecommendationId: string | null;
  adjustingRecommendationId: string | null;
  trackSmoothingError: string | null;
  isTrackSmoothingPending: boolean;
  totalDistanceMeters: number;
  isLoadingTrack: boolean;
  trackRequestId: number;
  terrainVisible: boolean;
  roadSurfaceWhite: boolean;
  isDraggingFile: boolean;
  playback: RidePlaybackState;
  temporaryRideStartLocation: RideStartLocation | null;
  temporaryRideStartDistanceMeters: number;
  status: AppStatus;
  viewerError: string | null;
}>;

export type AppMessage =
  | Readonly<{ type: "OpenTrackRequested"; file: File }>
  | Readonly<{ type: "TrackParsed"; requestId: number; track: Track; fileName: string }>
  | Readonly<{ type: "RouteAnalysisUpdated"; requestId: number; analysis: RouteAnalysis }>
  | Readonly<{ type: "AnalysisSectionSelected"; sectionId: string | null }>
  | Readonly<{ type: "AnalysisRecommendationSelected"; recommendationId: string }>
  | Readonly<{ type: "AnalysisRecommendationToggled"; recommendationId: string }>
  | Readonly<{ type: "AnalysisRecommendationAdjustmentStarted"; recommendationId: string }>
  | Readonly<{ type: "AnalysisRecommendationStrengthChanged"; recommendationId: string; strengthPercent: number }>
  | Readonly<{ type: "AnalysisRecommendationAdjustmentEnded"; recommendationId: string }>
  | Readonly<{ type: "RouteSectionCorrectionsComputed"; requestId: number; sourceTrack: Track; corrections: readonly TrackSectionCorrection[]; previousCorrections: readonly TrackSectionCorrection[]; track: Track }>
  | Readonly<{ type: "RouteSectionCorrectionsRendered"; requestId: number; sourceTrack: Track; corrections: readonly TrackSectionCorrection[]; track: Track }>
  | Readonly<{ type: "RouteSectionCorrectionsFailed"; requestId: number; sourceTrack: Track; corrections: readonly TrackSectionCorrection[]; previousCorrections: readonly TrackSectionCorrection[]; message: string }>
  | Readonly<{ type: "DownloadTrackRequested" }>
  | Readonly<{ type: "TrackSmoothingOptionChanged"; option: TrackSmoothingOption; enabled: boolean }>
  | Readonly<{ type: "TrackSmoothingParameterChanged"; parameter: SpiralFitParameter; value: number }>
  | Readonly<{ type: "RefreshTrackSmoothing" }>
  | Readonly<{ type: "TrackSmoothingComputed"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; spiralFitParameters: SpiralFitParameters; track: Track }>
  | Readonly<{ type: "TrackSmoothingRendered"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; spiralFitParameters: SpiralFitParameters; track: Track }>
  | Readonly<{ type: "TrackSmoothingFailed"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; spiralFitParameters: SpiralFitParameters; failedOption?: TrackSmoothingOption; message: string }>
  | Readonly<{ type: "TrackReadFailed"; requestId: number; message: string }>
  | Readonly<{ type: "TrackRenderFailed"; requestId: number; message: string }>
  | Readonly<{ type: "SelectView"; view: ViewMode }>
  | Readonly<{ type: "SetTerrainVisibility"; visible: boolean }>
  | Readonly<{ type: "SetRoadSurfaceWhite"; white: boolean }>
  | Readonly<{ type: "RideActionActivated" }>
  | Readonly<{ type: "RideSpeedChanged"; speedKilometersPerHour: number }>
  | Readonly<{ type: "RideSeekChanged"; progress: number }>
  | Readonly<{ type: "RideStartPointSelected"; location: RideStartLocation; distanceMeters: number }>
  | Readonly<{ type: "RideRewindRequested" }>
  | Readonly<{ type: "RideFrameElapsed"; elapsedSeconds: number }>
  | Readonly<{ type: "SetStatus"; message: string; isError?: boolean }>
  | Readonly<{ type: "ViewerFailed"; message: string }>
  | Readonly<{ type: "FileDragChanged"; isDragging: boolean }>;

export type AppEffect =
  | Readonly<{ type: "ReadTrackFile"; file: File; requestId: number }>
  | Readonly<{ type: "RenderTrack"; track: Track; requestId: number }>
  | Readonly<{ type: "DownloadTrack"; track: Track; sourceFileName: string }>
  | Readonly<{ type: "ComputeTrackSmoothing"; track: Track; requestId: number; options: TrackSmoothingOptions; spiralFitParameters: SpiralFitParameters }>
  | Readonly<{ type: "ComputeRouteSectionCorrections"; track: Track; requestId: number; corrections: readonly TrackSectionCorrection[]; previousCorrections: readonly TrackSectionCorrection[]; spiralFitParameters: SpiralFitParameters }>
  | Readonly<{ type: "RenderRouteSectionCorrections"; track: Track; requestId: number; sourceTrack: Track; corrections: readonly TrackSectionCorrection[]; previousCorrections: readonly TrackSectionCorrection[] }>
  | Readonly<{ type: "RenderSmoothedTrack"; track: Track; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; spiralFitParameters: SpiralFitParameters }>
  | Readonly<{ type: "ActivateView"; view: ViewMode }>
  | Readonly<{ type: "SetTerrainVisibility"; visible: boolean }>
  | Readonly<{ type: "SetRoadSurfaceWhite"; white: boolean }>
  | Readonly<{ type: "RefreshRouteLandscape" }>
  | Readonly<{ type: "SetRidePaused"; paused: boolean }>
  | Readonly<{ type: "SetRideDistance"; distanceMeters: number }>
  | Readonly<{ type: "UpdateTerrainForZoom" }>
  | Readonly<{ type: "ResetRideFrameClock" }>;

export type AppUpdate = Readonly<{
  model: AppModel;
  effects: readonly AppEffect[];
}>;

export const createAppModel = (terrainVisible = true): AppModel => Object.freeze({
  activeView: "route",
  track: null,
  trackFileName: null,
  processedTrack: null,
  anomalousPointCount: 0,
  trackSmoothingOptions: defaultTrackSmoothingOptions,
  spiralFitParameters: defaultSpiralFitParameters,
  routeAnalysis: null,
  routeSectionCorrections: Object.freeze([]),
  selectedAnalysisSectionId: null,
  selectedAnalysisRecommendationId: null,
  adjustingRecommendationId: null,
  trackSmoothingError: null,
  isTrackSmoothingPending: false,
  totalDistanceMeters: 0,
  isLoadingTrack: false,
  trackRequestId: 0,
  terrainVisible,
  roadSurfaceWhite: false,
  isDraggingFile: false,
  playback: createRidePlaybackState(),
  temporaryRideStartLocation: null,
  temporaryRideStartDistanceMeters: 0,
  status: Object.freeze({ message: "Ready when you are — open a GPX route.", isError: false }),
  viewerError: null,
});

const unchanged = (model: AppModel): AppUpdate => Object.freeze({ model, effects: Object.freeze([]) });

const updated = (model: AppModel, effects: readonly AppEffect[] = []): AppUpdate => Object.freeze({
  model: Object.freeze(model),
  effects: Object.freeze(effects),
});

const status = (message: string, isError = false): AppStatus => Object.freeze({ message, isError });

const hasTrackSmoothingOptions = (options: TrackSmoothingOptions): boolean => Object.values(options).some(Boolean);

const areTrackSmoothingOptionsEqual = (left: TrackSmoothingOptions, right: TrackSmoothingOptions): boolean =>
  left.removeAnomalies === right.removeAnomalies &&
  left.simplifyByTriangleArea === right.simplifyByTriangleArea &&
  left.minimumPointSpacing === right.minimumPointSpacing &&
  left.alignToRoads === right.alignToRoads &&
  left.useDemElevations === right.useDemElevations &&
  left.minimumTurnRadius === right.minimumTurnRadius &&
  left.fitStraightsAndSpirals === right.fitStraightsAndSpirals &&
  left.smoothGradient === right.smoothGradient;

const areSpiralFitParametersEqual = (left: SpiralFitParameters, right: SpiralFitParameters): boolean =>
  left.maximumTranslationMeters === right.maximumTranslationMeters &&
  left.minimumRadiusMeters === right.minimumRadiusMeters;

const areSectionCorrectionsEqual = (
  left: readonly TrackSectionCorrection[],
  right: readonly TrackSectionCorrection[],
): boolean => left.length === right.length && left.every((correction, index) => {
  const other = right[index];
  return other !== undefined &&
    correction.id === other.id &&
    correction.option === other.option &&
    correction.sectionStartMeters === other.sectionStartMeters &&
    correction.sectionEndMeters === other.sectionEndMeters &&
    correction.strengthPercent === other.strengthPercent;
});

const matchesSmoothingRequest = (
  requestOptions: TrackSmoothingOptions,
  requestParameters: SpiralFitParameters,
  modelOptions: TrackSmoothingOptions,
  modelParameters: SpiralFitParameters,
): boolean => areTrackSmoothingOptionsEqual(requestOptions, modelOptions) &&
  (!requestOptions.fitStraightsAndSpirals || areSpiralFitParametersEqual(requestParameters, modelParameters));

const clampSpiralFitParameter = (parameter: SpiralFitParameter, value: number): number => {
  const { min, max } = spiralFitParameterRanges[parameter];
  return Math.max(min, Math.min(max, value));
};

const selectRideStartPoint = (
  model: AppModel,
  location: RideStartLocation,
  distanceMeters: number,
): AppUpdate => {
  if (model.track === null) return unchanged(model);
  const positionedPlayback = setRidePlaybackDistance(
    model.playback,
    distanceMeters,
    model.totalDistanceMeters,
  );
  const playback = setRidePlaybackPlaying(positionedPlayback, false, model.totalDistanceMeters);
  const temporaryRideStartLocation = Object.freeze({
    latitude: location.latitude,
    longitude: location.longitude,
  });
  return updated({
    ...model,
    playback,
    temporaryRideStartLocation,
    temporaryRideStartDistanceMeters: playback.distanceMeters,
  }, [
    { type: "ResetRideFrameClock" },
    { type: "SetRidePaused", paused: true },
    { type: "SetRideDistance", distanceMeters: playback.distanceMeters },
  ]);
};

export const updateApp = (model: AppModel, message: AppMessage): AppUpdate => {
  switch (message.type) {
    case "OpenTrackRequested": {
      const requestId = model.trackRequestId + 1;
      return updated({
        ...model,
        trackRequestId: requestId,
        isLoadingTrack: true,
        isTrackSmoothingPending: false,
        routeAnalysis: null,
        routeSectionCorrections: Object.freeze([]),
        selectedAnalysisSectionId: null,
        selectedAnalysisRecommendationId: null,
        adjustingRecommendationId: null,
        status: status(`Reading ${message.file.name}…`),
      }, [{ type: "ReadTrackFile", file: message.file, requestId }]);
    }
    case "TrackParsed": {
      if (message.requestId !== model.trackRequestId) {
        return unchanged(model);
      }
      const totalDistanceMeters = getTrackSummary(message.track.points).distanceKm * 1000;
      const playback = setRidePlaybackSpeed(createRidePlaybackState(), model.playback.speedKilometersPerHour);
      return updated({
        ...model,
        track: message.track,
        trackFileName: message.fileName,
        processedTrack: message.track,
        routeAnalysis: null,
        routeSectionCorrections: Object.freeze([]),
        selectedAnalysisSectionId: null,
        selectedAnalysisRecommendationId: null,
        adjustingRecommendationId: null,
        anomalousPointCount: getObviousAnomalyCount(message.track.points),
        trackSmoothingError: null,
        isTrackSmoothingPending: hasTrackSmoothingOptions(model.trackSmoothingOptions),
        totalDistanceMeters,
        isLoadingTrack: false,
        playback,
        temporaryRideStartLocation: message.track.points[0] === undefined
          ? null
          : Object.freeze({
              latitude: message.track.points[0].latitude,
              longitude: message.track.points[0].longitude,
            }),
        temporaryRideStartDistanceMeters: 0,
        status: status("Route loaded. Showing GPX-conformed terrain while elevation and map features load…"),
      }, [
        { type: "RenderTrack", track: message.track, requestId: message.requestId },
        ...(hasTrackSmoothingOptions(model.trackSmoothingOptions)
          ? [{
              type: "ComputeTrackSmoothing" as const,
              track: message.track,
              requestId: message.requestId,
              options: model.trackSmoothingOptions,
              spiralFitParameters: model.spiralFitParameters,
            }]
          : []),
        { type: "ResetRideFrameClock" },
        { type: "SetRidePaused", paused: true },
        { type: "SetRideDistance", distanceMeters: 0 },
      ]);
    }
    case "RouteAnalysisUpdated": {
      if (message.requestId !== model.trackRequestId || model.track === null) {
        return unchanged(model);
      }
      const selectedRecommendationAvailable = model.selectedAnalysisRecommendationId === null ||
        message.analysis.recommendations.some(({ id }) => id === model.selectedAnalysisRecommendationId);
      return updated({
        ...model,
        routeAnalysis: message.analysis,
        ...(selectedRecommendationAvailable ? {} : {
          selectedAnalysisRecommendationId: null,
          selectedAnalysisSectionId: null,
        }),
      });
    }
    case "AnalysisSectionSelected":
      if (message.sectionId !== null &&
        !model.routeAnalysis?.sections.some(({ id }) => id === message.sectionId) &&
        !model.routeAnalysis?.recommendations.some(({ sectionId }) => sectionId === message.sectionId)
      ) {
        return unchanged(model);
      }
      return message.sectionId === model.selectedAnalysisSectionId && model.selectedAnalysisRecommendationId === null
        ? unchanged(model)
        : updated({ ...model, selectedAnalysisSectionId: message.sectionId, selectedAnalysisRecommendationId: null });
    case "AnalysisRecommendationSelected": {
      if (model.track === null || model.routeAnalysis === null) return unchanged(model);
      const recommendation = model.routeAnalysis.recommendations.find(({ id }) => id === message.recommendationId);
      if (
        recommendation?.sectionId === null ||
        recommendation === undefined ||
        recommendation.sectionStartMeters === null
      ) return unchanged(model);
      const location = getTrackLocationAtDistance(model.track.points, recommendation.sectionStartMeters);
      if (location === null) return unchanged(model);
      const displayedTrack = model.processedTrack ?? model.track;
      const distanceMeters = getTrackDistanceAtLocation(
        displayedTrack.points,
        location,
        recommendation.sectionStartMeters,
      );
      return selectRideStartPoint({
        ...model,
        selectedAnalysisSectionId: recommendation.sectionId,
        selectedAnalysisRecommendationId: recommendation.id,
      }, location, distanceMeters);
    }
    case "AnalysisRecommendationToggled": {
      if (model.track === null || model.routeAnalysis === null || model.isTrackSmoothingPending) return unchanged(model);
      const recommendation = model.routeAnalysis.recommendations.find(({ id }) => id === message.recommendationId);
      const correction = recommendation === undefined ? null : getRecommendationCorrection(recommendation);
      if (correction === null || recommendation === undefined || recommendation.sectionId === null) return unchanged(model);
      const existing = model.routeSectionCorrections.find(({ id }) => id === correction.id);
      const nextCorrection = Object.freeze({ ...correction, strengthPercent: (existing?.strengthPercent ?? 0) > 0 ? 0 : 100 });
      const routeSectionCorrections = Object.freeze(existing === undefined
        ? [...model.routeSectionCorrections, nextCorrection]
        : model.routeSectionCorrections.map((current) => current.id === correction.id ? nextCorrection : current));
      return updated({
        ...model,
        routeSectionCorrections,
        selectedAnalysisSectionId: recommendation.sectionId,
        selectedAnalysisRecommendationId: recommendation.id,
        adjustingRecommendationId: null,
        isTrackSmoothingPending: true,
        trackSmoothingError: null,
      }, [{
        type: "ComputeRouteSectionCorrections",
        track: model.track,
        requestId: model.trackRequestId,
        corrections: routeSectionCorrections,
        previousCorrections: model.routeSectionCorrections,
        spiralFitParameters: model.spiralFitParameters,
      }]);
    }
    case "AnalysisRecommendationAdjustmentStarted": {
      if (model.track === null || model.routeAnalysis === null || model.isTrackSmoothingPending) return unchanged(model);
      const recommendation = model.routeAnalysis.recommendations.find(({ id }) => id === message.recommendationId);
      const correction = recommendation === undefined ? null : getRecommendationCorrection(recommendation);
      if (
        correction === null || recommendation === undefined || recommendation.sectionId === null ||
        recommendation.sectionStartMeters === null
      ) return unchanged(model);
      const existing = model.routeSectionCorrections.find(({ id }) => id === correction.id);
      const routeSectionCorrections = existing === undefined
        ? Object.freeze([...model.routeSectionCorrections, Object.freeze({ ...correction, strengthPercent: 0 })])
        : model.routeSectionCorrections;
      const location = getTrackLocationAtDistance(model.track.points, recommendation.sectionStartMeters);
      if (location === null) return unchanged(model);
      const displayedTrack = model.processedTrack ?? model.track;
      const distanceMeters = getTrackDistanceAtLocation(
        displayedTrack.points,
        location,
        recommendation.sectionStartMeters,
      );
      return selectRideStartPoint({
        ...model,
        routeSectionCorrections,
        selectedAnalysisSectionId: recommendation.sectionId,
        selectedAnalysisRecommendationId: recommendation.id,
        adjustingRecommendationId: recommendation.id,
      }, location, distanceMeters);
    }
    case "AnalysisRecommendationStrengthChanged": {
      if (
        model.adjustingRecommendationId !== message.recommendationId ||
        !Number.isFinite(message.strengthPercent)
      ) return unchanged(model);
      const strengthPercent = Math.max(0, Math.min(100, Math.round(message.strengthPercent)));
      const existing = model.routeSectionCorrections.find(({ id }) => id === message.recommendationId);
      if (existing === undefined || existing.strengthPercent === strengthPercent || model.track === null) return unchanged(model);
      const routeSectionCorrections = Object.freeze(model.routeSectionCorrections.map((correction) =>
        correction.id === message.recommendationId ? Object.freeze({ ...correction, strengthPercent }) : correction,
      ));
      return updated({
        ...model,
        routeSectionCorrections,
        isTrackSmoothingPending: true,
        trackSmoothingError: null,
      }, [{
        type: "ComputeRouteSectionCorrections",
        track: model.track,
        requestId: model.trackRequestId,
        corrections: routeSectionCorrections,
        previousCorrections: model.routeSectionCorrections,
        spiralFitParameters: model.spiralFitParameters,
      }]);
    }
    case "AnalysisRecommendationAdjustmentEnded":
      if (model.adjustingRecommendationId !== message.recommendationId) return unchanged(model);
      return updated({ ...model, adjustingRecommendationId: null }, model.isTrackSmoothingPending
        ? []
        : [{ type: "RefreshRouteLandscape" }]);
    case "RouteSectionCorrectionsComputed":
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !areSectionCorrectionsEqual(message.corrections, model.routeSectionCorrections)
      ) return unchanged(model);
      return updated(model, [{
        type: "RenderRouteSectionCorrections",
        track: message.track,
        requestId: message.requestId,
        sourceTrack: message.sourceTrack,
        corrections: message.corrections,
        previousCorrections: message.previousCorrections,
      }]);
    case "RouteSectionCorrectionsRendered":
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !areSectionCorrectionsEqual(message.corrections, model.routeSectionCorrections)
      ) return unchanged(model);
      return updated({
        ...model,
        processedTrack: message.track,
        totalDistanceMeters: getTrackSummary(message.track.points).distanceKm * 1000,
        isTrackSmoothingPending: false,
        status: status(message.corrections.some(({ strengthPercent }) => strengthPercent > 0)
          ? "Selected section corrections applied." : "Showing the imported GPX."),
      });
    case "RouteSectionCorrectionsFailed":
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !areSectionCorrectionsEqual(message.corrections, model.routeSectionCorrections)
      ) return unchanged(model);
      return updated({
        ...model,
        routeSectionCorrections: message.previousCorrections,
        isTrackSmoothingPending: false,
        trackSmoothingError: message.message,
        status: status(message.message, true),
      });
    case "DownloadTrackRequested":
      return model.track === null || model.processedTrack === null || model.trackFileName === null ||
        model.isLoadingTrack || model.isTrackSmoothingPending
        ? unchanged(model)
        : updated(model, [{
            type: "DownloadTrack",
            track: model.processedTrack,
            sourceFileName: model.trackFileName,
          }]);
    case "TrackSmoothingOptionChanged": {
      if (model.trackSmoothingOptions[message.option] === message.enabled) return unchanged(model);
      const trackSmoothingOptions = Object.freeze({ ...model.trackSmoothingOptions, [message.option]: message.enabled });
      return updated({
        ...model,
        trackSmoothingOptions,
        trackSmoothingError: null,
        isTrackSmoothingPending: model.track !== null,
      }, model.track === null ? [] : [{
        type: "ComputeTrackSmoothing",
        track: model.track,
        requestId: model.trackRequestId,
        options: trackSmoothingOptions,
        spiralFitParameters: model.spiralFitParameters,
      }]);
    }
    case "TrackSmoothingParameterChanged": {
      if (model.trackSmoothingOptions.fitStraightsAndSpirals || !Number.isFinite(message.value)) return unchanged(model);
      const value = clampSpiralFitParameter(message.parameter, message.value);
      if (model.spiralFitParameters[message.parameter] === value) return unchanged(model);
      return updated({
        ...model,
        spiralFitParameters: Object.freeze({ ...model.spiralFitParameters, [message.parameter]: value }),
        trackSmoothingError: null,
        status: status("Fit settings updated. Select the fit option to apply them."),
      });
    }
    case "RefreshTrackSmoothing":
      return model.track === null || !hasTrackSmoothingOptions(model.trackSmoothingOptions)
        ? unchanged(model)
        : updated({ ...model, isTrackSmoothingPending: true }, [{
            type: "ComputeTrackSmoothing",
            track: model.track,
            requestId: model.trackRequestId,
            options: model.trackSmoothingOptions,
            spiralFitParameters: model.spiralFitParameters,
          }]);
    case "TrackSmoothingComputed": {
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !matchesSmoothingRequest(message.options, message.spiralFitParameters, model.trackSmoothingOptions, model.spiralFitParameters)
      ) {
        return unchanged(model);
      }
      const totalDistanceMeters = getTrackSummary(message.track.points).distanceKm * 1000;
      const playback = setRidePlaybackDistance(model.playback, model.playback.distanceMeters, totalDistanceMeters);
      const effects: AppEffect[] = [{
        type: "RenderSmoothedTrack",
        track: message.track,
        requestId: message.requestId,
        sourceTrack: message.sourceTrack,
        options: message.options,
        spiralFitParameters: message.spiralFitParameters,
      }];
      if (playback.distanceMeters !== model.playback.distanceMeters) {
        effects.push({ type: "SetRideDistance", distanceMeters: playback.distanceMeters });
      }
      return updated({
        ...model,
        totalDistanceMeters,
        playback,
      }, effects);
    }
    case "TrackSmoothingRendered":
      return message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !matchesSmoothingRequest(message.options, message.spiralFitParameters, model.trackSmoothingOptions, model.spiralFitParameters)
        ? unchanged(model)
        : updated({
            ...model,
            processedTrack: message.track,
            temporaryRideStartDistanceMeters: model.temporaryRideStartLocation === null
              ? 0
              : getTrackDistanceAtLocation(
                  message.track.points,
                  model.temporaryRideStartLocation,
                  model.temporaryRideStartDistanceMeters,
                ),
            isTrackSmoothingPending: false,
            trackSmoothingError: message.options.fitStraightsAndSpirals ? null : model.trackSmoothingError,
            status: status(hasTrackSmoothingOptions(model.trackSmoothingOptions)
              ? "Course corrections applied across all views."
              : "Showing the imported GPX."),
          });
    case "TrackSmoothingFailed": {
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !matchesSmoothingRequest(message.options, message.spiralFitParameters, model.trackSmoothingOptions, model.spiralFitParameters)
      ) {
        return unchanged(model);
      }

      if (message.failedOption === "fitStraightsAndSpirals" && message.options.fitStraightsAndSpirals) {
        const trackSmoothingOptions = Object.freeze({ ...model.trackSmoothingOptions, fitStraightsAndSpirals: false });
        const isTrackSmoothingPending = hasTrackSmoothingOptions(trackSmoothingOptions);
        return updated({
          ...model,
          trackSmoothingOptions,
          trackSmoothingError: message.message,
          isTrackSmoothingPending,
          status: status(message.message, true),
        }, isTrackSmoothingPending ? [{
          type: "ComputeTrackSmoothing",
          track: message.sourceTrack,
          requestId: message.requestId,
          options: trackSmoothingOptions,
          spiralFitParameters: model.spiralFitParameters,
        }] : []);
      }

      return updated({
        ...model,
        isTrackSmoothingPending: false,
        status: status(message.message, true),
      });
    }
    case "TrackReadFailed":
      if (message.requestId !== model.trackRequestId) {
        return unchanged(model);
      }
      return updated({
        ...model,
        isLoadingTrack: false,
        isTrackSmoothingPending: false,
        status: status(message.message, true),
      });
    case "TrackRenderFailed":
      if (message.requestId !== model.trackRequestId) {
        return unchanged(model);
      }
      return updated({
        ...model,
        status: status(message.message, true),
        viewerError: message.message,
        isTrackSmoothingPending: false,
      });
    case "SelectView": {
      if (message.view === model.activeView) {
        return unchanged(model);
      }
      const leavingRide = model.activeView === "ride" && message.view !== "ride";
      const playback = leavingRide
        ? setRidePlaybackPlaying(model.playback, false, model.totalDistanceMeters)
        : model.playback;
      return updated({ ...model, activeView: message.view, playback }, [
        ...(leavingRide ? [
          { type: "ResetRideFrameClock" as const },
          { type: "SetRidePaused" as const, paused: true },
        ] : []),
        { type: "ActivateView", view: message.view },
        { type: "UpdateTerrainForZoom" },
      ]);
    }
    case "SetTerrainVisibility":
      if (message.visible === model.terrainVisible) {
        return unchanged(model);
      }
      return updated({ ...model, terrainVisible: message.visible }, [
        { type: "SetTerrainVisibility", visible: message.visible },
      ]);
    case "SetRoadSurfaceWhite":
      if (message.white === model.roadSurfaceWhite) {
        return unchanged(model);
      }
      return updated({ ...model, roadSurfaceWhite: message.white }, [
        { type: "SetRoadSurfaceWhite", white: message.white },
      ]);
    case "RideActionActivated": {
      if (model.track === null) {
        return unchanged(model);
      }
      const playback = setRidePlaybackPlaying(
        model.playback,
        !model.playback.isPlaying,
        model.totalDistanceMeters,
      );
      const effects: AppEffect[] = [
        { type: "ResetRideFrameClock" },
        { type: "SetRidePaused", paused: !playback.isPlaying },
      ];
      if (playback.distanceMeters !== model.playback.distanceMeters) {
        effects.push({ type: "SetRideDistance", distanceMeters: playback.distanceMeters });
      }
      return updated({ ...model, playback }, effects);
    }
    case "RideSpeedChanged": {
      const playback = setRidePlaybackSpeed(model.playback, message.speedKilometersPerHour);
      return playback.speedKilometersPerHour === model.playback.speedKilometersPerHour
        ? unchanged(model)
        : updated({ ...model, playback }, [{ type: "ResetRideFrameClock" }]);
    }
    case "RideSeekChanged": {
      if (model.track === null) {
        return unchanged(model);
      }
      const distanceMeters = (Math.max(0, Math.min(1000, message.progress)) / 1000) * model.totalDistanceMeters;
      const playback = seekRidePlayback(model.playback, distanceMeters, model.totalDistanceMeters);
      const effects: AppEffect[] = [
        { type: "ResetRideFrameClock" },
        { type: "SetRidePaused", paused: true },
        { type: "SetRideDistance", distanceMeters: playback.distanceMeters },
      ];
      return updated({ ...model, playback }, effects);
    }
    case "RideStartPointSelected": {
      return selectRideStartPoint(model, message.location, message.distanceMeters);
    }
    case "RideRewindRequested": {
      if (model.track === null) {
        return unchanged(model);
      }
      const playback = setRidePlaybackPlaying(
        setRidePlaybackDistance(
          model.playback,
          model.temporaryRideStartDistanceMeters,
          model.totalDistanceMeters,
        ),
        false,
        model.totalDistanceMeters,
      );
      return updated({ ...model, playback }, [
        { type: "ResetRideFrameClock" },
        { type: "SetRidePaused", paused: true },
        { type: "SetRideDistance", distanceMeters: playback.distanceMeters },
      ]);
    }
    case "RideFrameElapsed": {
      if (model.activeView !== "ride" || !model.playback.isPlaying || model.track === null) {
        return unchanged(model);
      }
      const playback = advanceRidePlayback(model.playback, message.elapsedSeconds, model.totalDistanceMeters);
      if (playback === model.playback) {
        return unchanged(model);
      }
      const effects: AppEffect[] = [{ type: "SetRideDistance", distanceMeters: playback.distanceMeters }];
      if (!playback.isPlaying) {
        effects.push({ type: "SetRidePaused", paused: true });
      }
      return updated({ ...model, playback }, effects);
    }
    case "SetStatus":
      return updated({ ...model, status: status(message.message, message.isError ?? false) });
    case "ViewerFailed":
      return updated({
        ...model,
        viewerError: message.message,
        status: status("3D rendering is unavailable in this browser.", true),
      });
    case "FileDragChanged":
      return message.isDragging === model.isDraggingFile
        ? unchanged(model)
        : updated({ ...model, isDraggingFile: message.isDragging });
  }
};

export type AppRuntime = Readonly<{
  dispatch: (message: AppMessage) => void;
  getModel: () => AppModel;
}>;

export const createAppRuntime = (
  initialModel: AppModel,
  render: (model: AppModel, message?: AppMessage) => void,
  runEffect: (effect: AppEffect, dispatch: (message: AppMessage) => void) => void,
): AppRuntime => {
  let model = initialModel;
  const dispatch = (message: AppMessage): void => {
    const result = updateApp(model, message);
    if (result.model === model && result.effects.length === 0) {
      return;
    }
    model = result.model;
    render(model, message);
    result.effects.forEach((effect) => runEffect(effect, dispatch));
  };
  render(model);
  return Object.freeze({ dispatch, getModel: () => model });
};