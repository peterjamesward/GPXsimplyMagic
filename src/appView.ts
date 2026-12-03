import { getRidePlaybackPresentation } from "./ridePlayback";
import type { AppModel, ViewMode } from "./app";
import type { TrackSmoothingOptions } from "./trackSmoothing";
import type { SpiralFitParameters } from "./trackSpiralFit";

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
  anomalousPointCount: number;
  trackSmoothingOptions: TrackSmoothingOptions;
  spiralFitParameters: SpiralFitParameters;
  trackSmoothingError: string | null;
  trackSmoothingDisabled: boolean;
  trackSmoothingPending: boolean;
  applyProposedChangesDisabled: boolean;
  applyProposedChangesLabel: string;
  downloadDisabled: boolean;
  showRouteComparisonLegend: boolean;
  routeComparisonApplied: boolean;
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

export const viewApp = (model: AppModel): AppView => {
  const playback = getRidePlaybackPresentation(
    model.playback,
    model.totalDistanceMeters,
    model.track !== null,
  );
  const distance = model.playback.distanceMeters;
  const isRouteLoaded = model.track !== null;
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
    anomalousPointCount: model.anomalousPointCount,
    trackSmoothingOptions: model.trackSmoothingOptions,
    spiralFitParameters: model.spiralFitParameters,
    trackSmoothingError: model.trackSmoothingError,
    trackSmoothingDisabled: !isRouteLoaded,
    trackSmoothingPending: model.isTrackSmoothingPending,
    applyProposedChangesDisabled: model.track === null || model.proposedTrack === null ||
      model.proposedTrack === model.track || model.isLoadingTrack || model.isTrackSmoothingPending || model.proposedTrackApplied,
    applyProposedChangesLabel: model.proposedTrackApplied ? "Changes applied" : "Apply proposed changes",
    downloadDisabled: !isRouteLoaded || model.trackFileName === null || model.isLoadingTrack ||
      model.isTrackSmoothingPending || !model.proposedTrackApplied,
    showRouteComparisonLegend: model.proposedTrack !== null,
    routeComparisonApplied: model.proposedTrackApplied,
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