import { getTrackSummary, type Track } from "./gpx";
import type { RoadDrivingSide } from "./openStreetMap";
import { getTrackDistanceAtLocation, type RideStartLocation } from "./rideStartPoint";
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
  trackSmoothingParameterBounds,
  type TrackSmoothingOption,
  type TrackSmoothingParameter,
  type TrackSmoothingOptions,
  type TrackElevationSource,
  type TrackProposalStage,
  type TrackProposalStageId,
} from "./trackSmoothing";
import { createTrackBlendPlan, interpolateTrackPlan, type TrackBlendPlan } from "./trackBlend";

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
  proposedTrack: Track | null;
  proposalStages: readonly TrackProposalStage[];
  selectedPipelineStageId: TrackProposalStageId;
  previewTrack: Track | null;
  trackBlendPlan: TrackBlendPlan | null;
  proposedTrackApplied: boolean;
  correctionStrengthPercent: number;
  appliedCorrectionStrengthPercent: number | null;
  previewRequestId: number;
  reversalAnalysisAvailable: boolean | null;
  reversalDistancesMeters: readonly number[];
  trackSmoothingOptions: TrackSmoothingOptions;
  countryDrivingSide: RoadDrivingSide | null;
  trackSmoothingError: string | null;
  isTrackSmoothingPending: boolean;
  totalDistanceMeters: number;
  isLoadingTrack: boolean;
  trackRequestId: number;
  terrainVisible: boolean;
  roadSurfaceWhite: boolean;
  controlsPanelOpen: boolean;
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
  | Readonly<{ type: "DownloadTrackRequested" }>
  | Readonly<{ type: "ApplyProposedChanges" }>
  | Readonly<{ type: "RevertAppliedChanges" }>
  | Readonly<{ type: "CorrectionStrengthChanged"; strengthPercent: number }>
  | Readonly<{ type: "TrackSmoothingOptionChanged"; option: TrackSmoothingOption; enabled: boolean }>
  | Readonly<{ type: "TrackSmoothingParameterChanged"; parameter: TrackSmoothingParameter; value: number }>
  | Readonly<{ type: "TrackElevationSourceChanged"; source: TrackElevationSource }>
  | Readonly<{ type: "TrackLaneAlignmentChanged"; alignment: Exclude<TrackSmoothingOptions["laneAlignment"], "country"> }>
  | Readonly<{ type: "PipelineStageSelected"; stageId: TrackProposalStageId }>
  | Readonly<{ type: "RouteDrivingSideDetected"; drivingSide: RoadDrivingSide | null }>
  | Readonly<{ type: "RefreshTrackSmoothing" }>
  | Readonly<{ type: "TrackSmoothingComputed"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; track: Track; stages: readonly TrackProposalStage[]; reversalAnalysisAvailable: boolean; reversalDistancesMeters: readonly number[] }>
  | Readonly<{ type: "TrackPreviewRendered"; requestId: number; previewRequestId: number; sourceTrack: Track; options: TrackSmoothingOptions; track: Track }>
  | Readonly<{ type: "TrackSmoothingApplied"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; strengthPercent: number; track: Track }>
  | Readonly<{ type: "TrackReverted"; requestId: number; sourceTrack: Track; proposalTrack: Track; options: TrackSmoothingOptions }>
  | Readonly<{ type: "TrackSmoothingFailed"; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; message: string }>
  | Readonly<{ type: "TrackReadFailed"; requestId: number; message: string }>
  | Readonly<{ type: "TrackRenderFailed"; requestId: number; message: string }>
  | Readonly<{ type: "SelectView"; view: ViewMode }>
  | Readonly<{ type: "SetTerrainVisibility"; visible: boolean }>
  | Readonly<{ type: "SetRoadSurfaceWhite"; white: boolean }>
  | Readonly<{ type: "SetControlsPanelOpen"; open: boolean }>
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
  | Readonly<{ type: "RenderTrackBaseline"; track: Track; requestId: number }>
  | Readonly<{ type: "DownloadTrack"; track: Track; sourceFileName: string }>
  | Readonly<{ type: "RenderTrackPreview"; track: Track; requestId: number; previewRequestId: number; sourceTrack: Track; options: TrackSmoothingOptions; strengthPercent: number }>
  | Readonly<{ type: "RenderPipelineStagePreview"; track: Track; stageId: TrackProposalStageId; requestId: number; previewRequestId: number; sourceTrack: Track; options: TrackSmoothingOptions }>
  | Readonly<{ type: "ComputeTrackSmoothing"; track: Track; requestId: number; options: TrackSmoothingOptions }>
  | Readonly<{ type: "RenderSmoothedTrack"; track: Track; requestId: number; sourceTrack: Track; options: TrackSmoothingOptions; strengthPercent: number }>
  | Readonly<{ type: "RenderRevertedTrack"; requestId: number; sourceTrack: Track; proposalTrack: Track; previewTrack: Track; options: TrackSmoothingOptions }>
  | Readonly<{ type: "ActivateView"; view: ViewMode }>
  | Readonly<{ type: "SetTerrainVisibility"; visible: boolean }>
  | Readonly<{ type: "SetRoadSurfaceWhite"; white: boolean }>
  | Readonly<{ type: "SetRidePaused"; paused: boolean }>
  | Readonly<{ type: "SetRideDistance"; distanceMeters: number }>
  | Readonly<{ type: "UpdateTerrainForZoom" }>
  | Readonly<{ type: "ResetRideFrameClock" }>;

export type AppUpdate = Readonly<{
  model: AppModel;
  effects: readonly AppEffect[];
}>;

export const createAppModel = (
  terrainVisible = true,
  trackSmoothingOptions = defaultTrackSmoothingOptions,
): AppModel => Object.freeze({
  activeView: "route",
  track: null,
  trackFileName: null,
  processedTrack: null,
  proposedTrack: null,
  proposalStages: Object.freeze([]),
  selectedPipelineStageId: "output",
  previewTrack: null,
  trackBlendPlan: null,
  proposedTrackApplied: false,
  correctionStrengthPercent: 100,
  appliedCorrectionStrengthPercent: null,
  previewRequestId: 0,
  reversalAnalysisAvailable: null,
  reversalDistancesMeters: Object.freeze([]),
  trackSmoothingOptions,
  countryDrivingSide: null,
  trackSmoothingError: null,
  isTrackSmoothingPending: false,
  totalDistanceMeters: 0,
  isLoadingTrack: false,
  trackRequestId: 0,
  terrainVisible,
  roadSurfaceWhite: false,
  controlsPanelOpen: true,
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

const areTrackSmoothingOptionsEqual = (left: TrackSmoothingOptions, right: TrackSmoothingOptions): boolean =>
  left.alignToRoads === right.alignToRoads &&
  left.laneAlignment === right.laneAlignment &&
  left.cleanupRemovalPercent === right.cleanupRemovalPercent &&
  left.passageMatchToleranceMeters === right.passageMatchToleranceMeters &&
  left.spiralFitToleranceMeters === right.spiralFitToleranceMeters &&
  left.curvatureSmoothingDistanceMeters === right.curvatureSmoothingDistanceMeters &&
  left.elevationSource === right.elevationSource;

const matchesSmoothingRequest = (
  requestOptions: TrackSmoothingOptions,
  modelOptions: TrackSmoothingOptions,
): boolean => areTrackSmoothingOptionsEqual(requestOptions, modelOptions);

const requestTrackSmoothingOptionsUpdate = (
  model: AppModel,
  trackSmoothingOptions: TrackSmoothingOptions,
): AppUpdate => {
  if (areTrackSmoothingOptionsEqual(model.trackSmoothingOptions, trackSmoothingOptions)) return unchanged(model);
  const sourceTrack = model.track;
  const totalDistanceMeters = sourceTrack === null
    ? model.totalDistanceMeters
    : getTrackSummary(sourceTrack.points).distanceKm * 1000;
  const playback = setRidePlaybackDistance(model.playback, model.playback.distanceMeters, totalDistanceMeters);
  return updated({
    ...model,
    processedTrack: sourceTrack,
    proposalStages: Object.freeze([]),
    trackSmoothingOptions,
    proposedTrack: null,
    previewTrack: null,
    trackBlendPlan: null,
    proposedTrackApplied: false,
    appliedCorrectionStrengthPercent: null,
    previewRequestId: model.previewRequestId + 1,
    trackSmoothingError: null,
    isTrackSmoothingPending: sourceTrack !== null,
    totalDistanceMeters,
    playback,
    temporaryRideStartDistanceMeters: sourceTrack === null || model.temporaryRideStartLocation === null
      ? model.temporaryRideStartDistanceMeters
      : getTrackDistanceAtLocation(sourceTrack.points, model.temporaryRideStartLocation, model.temporaryRideStartDistanceMeters),
  }, sourceTrack === null ? [] : [
    { type: "RenderTrackBaseline", track: sourceTrack, requestId: model.trackRequestId },
    {
      type: "ComputeTrackSmoothing",
      track: sourceTrack,
      requestId: model.trackRequestId,
      options: trackSmoothingOptions,
    },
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
        status: status(`Reading ${message.file.name}…`),
      }, [{ type: "ReadTrackFile", file: message.file, requestId }]);
    }
    case "TrackParsed": {
      if (message.requestId !== model.trackRequestId) {
        return unchanged(model);
      }
      const totalDistanceMeters = getTrackSummary(message.track.points).distanceKm * 1000;
      const playback = setRidePlaybackSpeed(createRidePlaybackState(), model.playback.speedKilometersPerHour);
      const trackSmoothingOptions = Object.freeze({ ...model.trackSmoothingOptions, laneAlignment: "country" as const });
      return updated({
        ...model,
        track: message.track,
        trackFileName: message.fileName,
        processedTrack: message.track,
        proposedTrack: null,
        proposalStages: Object.freeze([]),
        selectedPipelineStageId: "output",
        previewTrack: null,
        trackBlendPlan: null,
        proposedTrackApplied: false,
        correctionStrengthPercent: 100,
        appliedCorrectionStrengthPercent: null,
        previewRequestId: model.previewRequestId + 1,
        reversalAnalysisAvailable: null,
        reversalDistancesMeters: Object.freeze([]),
        trackSmoothingOptions,
        countryDrivingSide: null,
        trackSmoothingError: null,
        isTrackSmoothingPending: true,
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
        {
          type: "ComputeTrackSmoothing" as const,
          track: message.track,
          requestId: message.requestId,
          options: trackSmoothingOptions,
        },
        { type: "ResetRideFrameClock" },
        { type: "SetRidePaused", paused: true },
        { type: "SetRideDistance", distanceMeters: 0 },
      ]);
    }
    case "DownloadTrackRequested":
      return model.track === null || model.processedTrack === null || model.trackFileName === null ||
        model.isLoadingTrack || model.isTrackSmoothingPending || !model.proposedTrackApplied
        ? unchanged(model)
        : updated(model, [{
            type: "DownloadTrack",
            track: model.processedTrack,
            sourceFileName: model.trackFileName,
          }]);
    case "ApplyProposedChanges": {
      const shouldRevert = model.proposedTrackApplied && (
        model.correctionStrengthPercent === 0 ||
        model.appliedCorrectionStrengthPercent === model.correctionStrengthPercent
      );
      if (shouldRevert) return updateApp(model, { type: "RevertAppliedChanges" });
      if (
        model.track === null || model.proposedTrack === null || model.previewTrack === null ||
        model.correctionStrengthPercent === 0 || model.previewTrack === model.track ||
        model.isLoadingTrack || model.isTrackSmoothingPending
      ) return unchanged(model);
      return updated({
        ...model,
        selectedPipelineStageId: "output",
        previewRequestId: model.previewRequestId + 1,
        isTrackSmoothingPending: true,
        status: status(`Applying the ${model.correctionStrengthPercent}% route correction across all views…`),
      }, [{
        type: "RenderSmoothedTrack",
        track: model.previewTrack,
        requestId: model.trackRequestId,
        sourceTrack: model.track,
        options: model.trackSmoothingOptions,
        strengthPercent: model.correctionStrengthPercent,
      }]);
    }
    case "RevertAppliedChanges": {
      if (
        model.track === null || model.proposedTrack === null || model.previewTrack === null ||
        !model.proposedTrackApplied ||
        model.isLoadingTrack || model.isTrackSmoothingPending
      ) return unchanged(model);
      return updated({
        ...model,
        selectedPipelineStageId: "output",
        previewRequestId: model.previewRequestId + 1,
        isTrackSmoothingPending: true,
        status: status("Restoring the original GPX across all views…"),
      }, [{
        type: "RenderRevertedTrack",
        requestId: model.trackRequestId,
        sourceTrack: model.track,
        proposalTrack: model.proposedTrack,
        previewTrack: model.previewTrack,
        options: model.trackSmoothingOptions,
      }]);
    }
    case "CorrectionStrengthChanged": {
      if (!Number.isFinite(message.strengthPercent)) return unchanged(model);
      const correctionStrengthPercent = Math.round(Math.max(0, Math.min(100, message.strengthPercent)));
      if (correctionStrengthPercent === model.correctionStrengthPercent) return unchanged(model);
      if (model.track === null || model.proposedTrack === null || model.trackBlendPlan === null) {
        return updated({ ...model, correctionStrengthPercent });
      }

      const previewTrack = interpolateTrackPlan(model.trackBlendPlan, correctionStrengthPercent);
      const previewRequestId = model.previewRequestId + 1;
      return updated({ ...model, correctionStrengthPercent, previewTrack, previewRequestId, selectedPipelineStageId: "output" }, [{
        type: "RenderTrackPreview",
        track: previewTrack,
        requestId: model.trackRequestId,
        previewRequestId,
        sourceTrack: model.track,
        options: model.trackSmoothingOptions,
        strengthPercent: correctionStrengthPercent,
      }]);
    }
    case "TrackSmoothingApplied": {
      if (
        message.requestId !== model.trackRequestId || message.sourceTrack !== model.track ||
        message.track !== model.previewTrack || message.strengthPercent !== model.correctionStrengthPercent ||
        !model.isTrackSmoothingPending ||
        !matchesSmoothingRequest(message.options, model.trackSmoothingOptions)
      ) return unchanged(model);
      const totalDistanceMeters = getTrackSummary(message.track.points).distanceKm * 1000;
      const playback = setRidePlaybackDistance(model.playback, model.playback.distanceMeters, totalDistanceMeters);
      const effects: AppEffect[] = [];
      if (playback.distanceMeters !== model.playback.distanceMeters) {
        effects.push({ type: "SetRideDistance", distanceMeters: playback.distanceMeters });
      }
      return updated({
        ...model,
        processedTrack: message.track,
        proposedTrackApplied: message.strengthPercent > 0,
        appliedCorrectionStrengthPercent: message.strengthPercent > 0 ? message.strengthPercent : null,
        totalDistanceMeters,
        playback,
        temporaryRideStartDistanceMeters: model.temporaryRideStartLocation === null
          ? 0
          : getTrackDistanceAtLocation(
              message.track.points,
              model.temporaryRideStartLocation,
              model.temporaryRideStartDistanceMeters,
            ),
        isTrackSmoothingPending: false,
        status: status(`${message.strengthPercent}% route correction applied across all views. The imported route remains available for comparison.`),
      }, effects);
    }
    case "TrackReverted": {
      if (
        message.requestId !== model.trackRequestId || message.sourceTrack !== model.track ||
        message.proposalTrack !== model.proposedTrack || !model.proposedTrackApplied ||
        !model.isTrackSmoothingPending || !matchesSmoothingRequest(message.options, model.trackSmoothingOptions)
      ) return unchanged(model);
      const totalDistanceMeters = getTrackSummary(message.sourceTrack.points).distanceKm * 1000;
      const playback = setRidePlaybackDistance(model.playback, model.playback.distanceMeters, totalDistanceMeters);
      const effects: AppEffect[] = playback.distanceMeters === model.playback.distanceMeters
        ? []
        : [{ type: "SetRideDistance", distanceMeters: playback.distanceMeters }];
      return updated({
        ...model,
        processedTrack: message.sourceTrack,
        proposedTrackApplied: false,
        appliedCorrectionStrengthPercent: null,
        totalDistanceMeters,
        playback,
        temporaryRideStartDistanceMeters: model.temporaryRideStartLocation === null
          ? 0
          : getTrackDistanceAtLocation(
              message.sourceTrack.points,
              model.temporaryRideStartLocation,
              model.temporaryRideStartDistanceMeters,
            ),
        isTrackSmoothingPending: false,
        status: status("Original GPX restored. The proposed route remains visible for comparison."),
      }, effects);
    }
    case "TrackSmoothingOptionChanged": {
      if (model.trackSmoothingOptions[message.option] === message.enabled) return unchanged(model);
      const trackSmoothingOptions = Object.freeze({ ...model.trackSmoothingOptions, [message.option]: message.enabled });
      return requestTrackSmoothingOptionsUpdate(model, trackSmoothingOptions);
    }
    case "TrackSmoothingParameterChanged": {
      if (!Number.isFinite(message.value)) return unchanged(model);
      const bounds = trackSmoothingParameterBounds[message.parameter];
      const scale = 10 ** bounds.decimalPlaces;
      const value = Math.round(Math.max(bounds.min, Math.min(bounds.max, message.value)) * scale) / scale;
      if (model.trackSmoothingOptions[message.parameter] === value) return unchanged(model);
      return requestTrackSmoothingOptionsUpdate(model, Object.freeze({
        ...model.trackSmoothingOptions,
        [message.parameter]: value,
      }));
    }
    case "TrackElevationSourceChanged":
      return model.trackSmoothingOptions.elevationSource === message.source
        ? unchanged(model)
        : requestTrackSmoothingOptionsUpdate(model, Object.freeze({
            ...model.trackSmoothingOptions,
            elevationSource: message.source,
          }));
    case "TrackLaneAlignmentChanged":
      return requestTrackSmoothingOptionsUpdate(model, Object.freeze({
        ...model.trackSmoothingOptions,
        laneAlignment: message.alignment,
      }));
    case "PipelineStageSelected": {
      const stage = model.proposalStages.find(({ id }) => id === message.stageId);
      if (
        stage === undefined || message.stageId === model.selectedPipelineStageId ||
        model.track === null || model.isTrackSmoothingPending
      ) {
        return unchanged(model);
      }
      const previewRequestId = model.previewRequestId + 1;
      const stageTrack = stage.id === "output" ? model.previewTrack ?? stage.track : stage.track;
      return updated({ ...model, selectedPipelineStageId: stage.id, previewRequestId }, [{
        type: "RenderPipelineStagePreview",
        track: stageTrack,
        stageId: stage.id,
        requestId: model.trackRequestId,
        previewRequestId,
        sourceTrack: model.track,
        options: model.trackSmoothingOptions,
      }]);
    }
    case "RouteDrivingSideDetected":
      return model.countryDrivingSide === message.drivingSide
        ? unchanged(model)
        : updated({ ...model, countryDrivingSide: message.drivingSide });
    case "RefreshTrackSmoothing":
      return model.track === null || model.proposedTrackApplied
        ? unchanged(model)
        : updated({
            ...model,
            processedTrack: model.track,
            proposedTrack: null,
            proposalStages: Object.freeze([]),
            selectedPipelineStageId: "output",
            previewTrack: null,
            trackBlendPlan: null,
            previewRequestId: model.previewRequestId + 1,
            isTrackSmoothingPending: true,
          }, [
            { type: "RenderTrackBaseline", track: model.track, requestId: model.trackRequestId },
            {
              type: "ComputeTrackSmoothing",
              track: model.track,
              requestId: model.trackRequestId,
              options: model.trackSmoothingOptions,
            },
          ]);
    case "TrackSmoothingComputed": {
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !matchesSmoothingRequest(message.options, model.trackSmoothingOptions)
      ) {
        return unchanged(model);
      }
      const trackBlendPlan = createTrackBlendPlan(model.track, message.track);
      const previewTrack = interpolateTrackPlan(trackBlendPlan, model.correctionStrengthPercent);
      const previewRequestId = model.previewRequestId + 1;
      const selectedStage = message.stages.find(({ id }) => id === model.selectedPipelineStageId);
      const previewEffect: AppEffect = selectedStage === undefined || selectedStage.id === "output"
        ? {
            type: "RenderTrackPreview",
            track: previewTrack,
            requestId: message.requestId,
            previewRequestId,
            sourceTrack: message.sourceTrack,
            options: message.options,
            strengthPercent: model.correctionStrengthPercent,
          }
        : {
            type: "RenderPipelineStagePreview",
            track: selectedStage.track,
            stageId: selectedStage.id,
            requestId: message.requestId,
            previewRequestId,
            sourceTrack: message.sourceTrack,
            options: message.options,
          };
      return updated({
        ...model,
        proposedTrack: message.track,
        proposalStages: message.stages,
        previewTrack,
        trackBlendPlan,
        previewRequestId,
        reversalAnalysisAvailable: message.reversalAnalysisAvailable,
        reversalDistancesMeters: message.reversalDistancesMeters,
      }, [previewEffect]);
    }
    case "TrackPreviewRendered":
      return message.requestId !== model.trackRequestId ||
        message.previewRequestId !== model.previewRequestId ||
        message.sourceTrack !== model.track ||
        model.proposedTrack === null || message.track !== model.previewTrack ||
        !matchesSmoothingRequest(message.options, model.trackSmoothingOptions)
        ? unchanged(model)
        : updated({
          ...model,
          isTrackSmoothingPending: false,
          trackSmoothingError: null,
          status: status(model.proposedTrackApplied
            ? `Preview at ${model.correctionStrengthPercent}% is ready; ${model.appliedCorrectionStrengthPercent}% remains applied.`
            : message.track === model.track
                ? "The imported route already satisfies the available correction heuristics."
                : `Route preview ready at ${model.correctionStrengthPercent}%. Apply it to use this correction strength.`),
        });
    case "TrackSmoothingFailed": {
      if (
        message.requestId !== model.trackRequestId ||
        message.sourceTrack !== model.track ||
        !matchesSmoothingRequest(message.options, model.trackSmoothingOptions)
      ) {
        return unchanged(model);
      }

      return updated({
        ...model,
        proposedTrack: null,
        proposalStages: Object.freeze([]),
        previewTrack: null,
        trackBlendPlan: null,
        reversalAnalysisAvailable: false,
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
        reversalAnalysisAvailable: false,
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
    case "SetControlsPanelOpen":
      return model.controlsPanelOpen === message.open
        ? unchanged(model)
        : updated({ ...model, controlsPanelOpen: message.open });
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
      if (model.track === null) {
        return unchanged(model);
      }
      const positionedPlayback = setRidePlaybackDistance(
        model.playback,
        message.distanceMeters,
        model.totalDistanceMeters,
      );
      const playback = setRidePlaybackPlaying(positionedPlayback, false, model.totalDistanceMeters);
      const temporaryRideStartLocation = Object.freeze({
        latitude: message.location.latitude,
        longitude: message.location.longitude,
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