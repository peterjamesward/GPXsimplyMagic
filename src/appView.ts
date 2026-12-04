import { getRidePlaybackPresentation } from "./ridePlayback";
import type { AppModel, ViewMode } from "./app";
import type { LaneAlignment, TrackProposalStageId, TrackSmoothingOptions } from "./trackSmoothing";

export type AppView = Readonly<{
  activeView: ViewMode;
  tabs: readonly Readonly<{ view: ViewMode; selected: boolean; tabIndex: 0 | -1 }>[];
  routePanelHidden: boolean;
  mapPanelHidden: boolean;
  rideControlsHidden: boolean;
  terrainControlHidden: boolean;
  routeTitle: string;
  emptyStateHidden: boolean;
  isDraggingFile: boolean;
  terrainVisible: boolean;
  roadSurfaceWhite: boolean;
  controlsPanelOpen: boolean;
  reversalSummaryHidden: boolean;
  reversalAnalysisAvailable: boolean | null;
  reversalDistancesMeters: readonly number[];
  trackSmoothingOptions: TrackSmoothingOptions;
  cleanupRemovalPercent: number;
  passageMatchToleranceMeters: number;
  spiralFitToleranceMeters: number;
  curvatureSmoothingDistanceMeters: number;
  elevationSource: TrackSmoothingOptions["elevationSource"];
  laneAlignment: LaneAlignment | null;
  laneAlignmentDescription: string;
  laneAlignmentDisabled: boolean;
  selectedPipelineStageId: TrackProposalStageId;
  pipelineStages: readonly Readonly<{ id: TrackProposalStageId; selected: boolean; summary: string }>[];
  trackSmoothingError: string | null;
  trackSmoothingDisabled: boolean;
  trackSmoothingPending: boolean;
  correctionStrengthPercent: number;
  correctionStrengthDisabled: boolean;
  applyProposedChangesDisabled: boolean;
  applyProposedChangesLabel: string;
  downloadDisabled: boolean;
  showRouteComparisonLegend: boolean;
  routeComparisonApplied: boolean;
  routeComparisonCurrentLabel: string;
  routeComparisonPreviewLabel: string;
  ride: Readonly<{
    isDisabled: boolean;
    rewindDisabled: boolean;
    buttonLabel: string;
    isPressed: boolean;
    progress: number;
    speedKilometersPerHour: number;
    readout: string;
  }>;
  statusMessage: string;
  statusIsError: boolean;
  viewerError: string | null;
}>;

const views: readonly ViewMode[] = ["route", "map", "ride"];
const pipelineStageIds: readonly TrackProposalStageId[] = ["preparation", "passages", "spirals", "output"];
const pipelineStageDescriptions: Readonly<Record<TrackProposalStageId, string>> = Object.freeze({
  preparation: "input cleanup",
  passages: "passage guides",
  spirals: "Euler fitting and sampling",
  output: "elevation and output",
});

export const viewApp = (model: AppModel): AppView => {
  const playback = getRidePlaybackPresentation(
    model.playback,
    model.totalDistanceMeters,
    model.track !== null,
  );
  const distance = model.playback.distanceMeters;
  const isRouteLoaded = model.track !== null;
  const isSelectedStrengthApplied = model.proposedTrackApplied &&
    model.appliedCorrectionStrengthPercent === model.correctionStrengthPercent;
  const shouldRevert = model.proposedTrackApplied &&
    (model.correctionStrengthPercent === 0 || isSelectedStrengthApplied);
  const progress = model.totalDistanceMeters > 0
    ? Math.round((distance / model.totalDistanceMeters) * 1000)
    : 0;
  const readout = model.totalDistanceMeters > 0
    ? `${playback.statusLabel} · ${(distance / 1000).toFixed(2)} / ${(model.totalDistanceMeters / 1000).toFixed(2)} km · ${model.playback.speedKilometersPerHour} km/h`
    : playback.statusLabel;

  return Object.freeze({
    activeView: model.activeView,
    tabs: Object.freeze(views.map((view) => Object.freeze({
      view,
      selected: view === model.activeView,
      tabIndex: view === model.activeView ? 0 : -1,
    }))),
    routePanelHidden: model.activeView === "map",
    mapPanelHidden: model.activeView !== "map",
    rideControlsHidden: model.activeView !== "ride",
    terrainControlHidden: model.activeView !== "route",
    routeTitle: model.track?.name ?? "No route loaded",
    emptyStateHidden: isRouteLoaded,
    isDraggingFile: model.isDraggingFile,
    terrainVisible: model.terrainVisible,
    roadSurfaceWhite: model.roadSurfaceWhite,
    controlsPanelOpen: model.controlsPanelOpen,
    reversalSummaryHidden: !isRouteLoaded,
    reversalAnalysisAvailable: model.reversalAnalysisAvailable,
    reversalDistancesMeters: model.reversalDistancesMeters,
    trackSmoothingOptions: model.trackSmoothingOptions,
    cleanupRemovalPercent: model.trackSmoothingOptions.cleanupRemovalPercent,
    passageMatchToleranceMeters: model.trackSmoothingOptions.passageMatchToleranceMeters,
    spiralFitToleranceMeters: model.trackSmoothingOptions.spiralFitToleranceMeters,
    curvatureSmoothingDistanceMeters: model.trackSmoothingOptions.curvatureSmoothingDistanceMeters,
    elevationSource: model.trackSmoothingOptions.elevationSource,
    laneAlignment: model.trackSmoothingOptions.laneAlignment === "country"
      ? model.countryDrivingSide
      : model.trackSmoothingOptions.laneAlignment,
    laneAlignmentDescription: model.trackSmoothingOptions.laneAlignment !== "country"
      ? "Manual lane alignment applies where a mapped or shared GPX centreline is available."
      : model.countryDrivingSide === null
        ? "Country driving side unavailable; retaining recorded passage positions."
        : `Country default: ${model.countryDrivingSide}-hand traffic.`,
    laneAlignmentDisabled: !isRouteLoaded,
    selectedPipelineStageId: model.selectedPipelineStageId,
    pipelineStages: Object.freeze(pipelineStageIds.map((id) => Object.freeze({
      id,
      selected: id === model.selectedPipelineStageId,
      summary: model.proposalStages.find((stage) => stage.id === id)?.summary ??
        `Open a GPX route to inspect ${pipelineStageDescriptions[id]}.`,
    }))),
    trackSmoothingError: model.trackSmoothingError,
    trackSmoothingDisabled: !isRouteLoaded,
    trackSmoothingPending: model.isTrackSmoothingPending,
    correctionStrengthPercent: model.correctionStrengthPercent,
    correctionStrengthDisabled: !isRouteLoaded || model.isLoadingTrack || model.isTrackSmoothingPending ||
      model.proposedTrack === null,
    applyProposedChangesDisabled: model.track === null || model.isLoadingTrack || model.isTrackSmoothingPending ||
      model.proposedTrack === null || model.previewTrack === null ||
      (!shouldRevert && (model.correctionStrengthPercent === 0 || model.previewTrack === model.track)),
    applyProposedChangesLabel: shouldRevert
      ? "Revert to original GPX"
      : `Apply ${model.correctionStrengthPercent}% correction`,
    downloadDisabled: !isRouteLoaded || model.trackFileName === null || model.isLoadingTrack ||
      model.isTrackSmoothingPending || !model.proposedTrackApplied,
    showRouteComparisonLegend: model.proposedTrack !== null,
    routeComparisonApplied: model.proposedTrackApplied,
    routeComparisonCurrentLabel: model.proposedTrackApplied
      ? `Applied ${model.appliedCorrectionStrengthPercent}%`
      : "Loaded GPX",
    routeComparisonPreviewLabel: `Preview ${model.correctionStrengthPercent}%`,
    ride: Object.freeze({
      isDisabled: !isRouteLoaded,
      rewindDisabled: !isRouteLoaded,
      buttonLabel: playback.buttonLabel,
      isPressed: playback.isPressed,
      progress,
      speedKilometersPerHour: model.playback.speedKilometersPerHour,
      readout,
    }),
    statusMessage: model.status.message,
    statusIsError: model.status.isError,
    viewerError: model.viewerError,
  });
};