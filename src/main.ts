import {
  getCameraFitViewport,
  getCameraSyncViewport,
  getMapCameraView,
  getRouteCameraMetersPerPixel,
  getRouteCameraRadiusForMetersPerPixel,
} from "./mapCameraSync";
import type { RouteCamera } from "./cameraControls";
import {
  attachRouteCameraControls,
  centerCameraOnTrackPoint,
  fitCameraToBounds,
  resetRouteCamera,
} from "./cameraControls";
import { parseGpx, type Track } from "./gpx";
import { createTimestampedGpxFilename, serializeGpx } from "./gpxExport";
import {
  createTrackMeshData,
  getContinuousLongitudes,
  type TrackMeshData,
  type TrackProjection,
} from "./trackGeometry";
import {
  createLandUseSpatialIndex,
  emptyOpenStreetMapFeatures,
  loadOpenStreetMapFeatures,
  type OpenStreetMapFeatures,
} from "./openStreetMap";
import { createTrackPointRayIndex } from "./trackHover";
import { createTrackHoverOverlay } from "./trackHoverOverlay";
import { getTrackHoverLayout, getTrackHoverTolerance } from "./trackHoverLayout";
import { createTrackHoverCard } from "./trackHoverCard";
import { createGradientCurtainMeshData } from "./gradientCurtain";
import { createTrackProfileView } from "./trackProfileView";
import {
  createTerrainDemLoader,
  getTerrainElevationSourceLabel,
  getTerrainElevationSamplerForSource,
  getTerrainTileCoverage,
  retainBestTerrainElevation,
  type TerrainDemData,
  type TerrainView,
} from "./terrainDem";
import { createTerrainMeshData, type TerrainElevationSampler } from "./terrainGeometry";
import { createRouteConstraintIndex } from "./routeConstraints";
import { createTerrainScenery } from "./terrainScenery";
import { getLidarPatchBounds } from "./lidarBounds";
import {
  createRideRoadMarkings,
  getRideCameraPose,
  getRideViewportSize,
} from "./riderScene";
import { createRideFrameLoop } from "./rideFrameLoop";
import { createRouteMapSync } from "./routeMapSync";
import { createRouteDataRequestSession, loadWithRetries } from "./routeDataRequests";
import { createTerrainCoverageRequestController, type TerrainCoverageRequestController } from "./terrainCoverageRequests";
import { getGeographicPointFromOffset } from "./geography";
import {
  createAppModel,
  createAppRuntime,
  type AppEffect,
  type AppMessage,
  type AppModel,
  type ViewMode,
} from "./app";
import { renderReversalSummary, renderRideControls } from "./appDom";
import { viewApp } from "./appView";
import type { RideSceneRenderer } from "./rideRenderer";
import {
  defaultTrackSmoothingOptions,
  createTrackProposal,
  type LaneAlignment,
  type TrackProposalStageId,
  type TrackSmoothingOption,
  type TrackSmoothingParameter,
  type TrackElevationSource,
} from "./trackSmoothing";
import "./styles.css";

type TerrainMap = ReturnType<typeof import("./maplibreTerrain").createTerrainMap>;

const canvas = document.querySelector<HTMLCanvasElement>("#route-canvas");
const fileInput = document.querySelector<HTMLInputElement>("#gpx-file");
const viewer = document.querySelector<HTMLElement>("#viewer");
const showRouteViewButton = document.querySelector<HTMLButtonElement>("#show-route-view");
const showMapViewButton = document.querySelector<HTMLButtonElement>("#show-map-view");
const showRideViewButton = document.querySelector<HTMLButtonElement>("#show-ride-view");
const rideCanvas = document.querySelector<HTMLCanvasElement>("#ride-canvas");
const terrainControl = document.querySelector<HTMLElement>("#terrain-control");
const terrainVisibilityToggle = document.querySelector<HTMLInputElement>("#show-terrain");
const roadSurfaceControl = document.querySelector<HTMLElement>("#road-surface-control");
const whiteRoadSurfaceToggle = document.querySelector<HTMLInputElement>("#white-road-surface");
const rideControls = document.querySelector<HTMLElement>("#ride-controls");
const rideRewindButton = document.querySelector<HTMLButtonElement>("#ride-rewind");
const ridePlayButton = document.querySelector<HTMLButtonElement>("#ride-play");
const rideProgress = document.querySelector<HTMLInputElement>("#ride-progress");
const rideSpeed = document.querySelector<HTMLSelectElement>("#ride-speed");
const rideReadout = document.querySelector<HTMLOutputElement>("#ride-readout");
const routeViewPanel = document.querySelector<HTMLElement>("#route-view-panel");
const terrainViewPanel = document.querySelector<HTMLElement>("#terrain-view-panel");
const mapContainer = document.querySelector<HTMLElement>("#map-canvas");
const profileCanvas = document.querySelector<HTMLCanvasElement>("#profile-canvas");
const mapError = document.querySelector<HTMLElement>("#map-error");
const emptyState = document.querySelector<HTMLElement>("#empty-state");
const statusMessage = document.querySelector<HTMLElement>("#status-message");
const engineError = document.querySelector<HTMLElement>("#engine-error");
const viewerRouteTitle = document.querySelector<HTMLElement>("#viewer-route-title");
const elevationSource = document.querySelector<HTMLElement>("#elevation-source");
const trackSmoothingStatus = document.querySelector<HTMLElement>("#track-smoothing-status");
const trackSmoothingLoading = document.querySelector<HTMLElement>(".track-smoothing-loading");
const applyProposedChangesButton = document.querySelector<HTMLButtonElement>("#apply-proposed-changes");
const correctionStrengthSlider = document.querySelector<HTMLInputElement>("#correction-strength");
const correctionStrengthValue = document.querySelector<HTMLOutputElement>("#correction-strength-value");
const routeComparisonLegend = document.querySelector<HTMLElement>("#route-comparison-legend");
const routeComparisonCurrent = document.querySelector<HTMLElement>("#route-comparison-current");
const routeComparisonProposed = document.querySelector<HTMLElement>("#route-comparison-proposed");
const downloadTrackButton = document.querySelector<HTMLButtonElement>("#download-track");
const trackSmoothingPanel = document.querySelector<HTMLElement>("#track-smoothing-panel");
const closeControlsButton = document.querySelector<HTMLButtonElement>("#close-controls");
const showControlsButton = document.querySelector<HTMLButtonElement>("#show-controls");
const reversalCount = document.querySelector<HTMLElement>("#reversal-count");
const reversalInformation = document.querySelector<HTMLElement>("#reversal-information");
const reversalSummary = document.querySelector<HTMLElement>("#reversal-summary");
const cleanupRemovalSlider = document.querySelector<HTMLInputElement>("#cleanup-removal-percent");
const cleanupRemovalValue = document.querySelector<HTMLOutputElement>("#cleanup-removal-percent-value");
const passageToleranceSlider = document.querySelector<HTMLInputElement>("#passage-match-tolerance");
const passageToleranceValue = document.querySelector<HTMLOutputElement>("#passage-match-tolerance-value");
const spiralToleranceSlider = document.querySelector<HTMLInputElement>("#spiral-fit-tolerance");
const spiralToleranceValue = document.querySelector<HTMLOutputElement>("#spiral-fit-tolerance-value");
const routeElevationSourceControl = document.querySelector<HTMLSelectElement>("#route-elevation-source");
const pipelineStageControls = [...document.querySelectorAll<HTMLButtonElement>("[data-pipeline-stage]")];
const pipelineStageSummary = document.querySelector<HTMLElement>("#pipeline-stage-summary");
const pipelineStageDetails = document.querySelector<HTMLElement>("#pipeline-stage-details");
const pipelineStageSpecificControls = [...document.querySelectorAll<HTMLElement>("[data-pipeline-stage-control]")];
const smoothingOptionControls = [...document.querySelectorAll<HTMLInputElement>("[data-smoothing-option]")]
  .map((input) => Object.freeze({
    input,
    option: input.dataset.smoothingOption as TrackSmoothingOption,
  }));
const laneAlignmentControls = [...document.querySelectorAll<HTMLInputElement>("[data-lane-alignment]")];
const laneAlignmentStatus = document.querySelector<HTMLElement>("#lane-alignment-status");

if (
  canvas === null ||
  fileInput === null ||
  viewer === null ||
  showRouteViewButton === null ||
  showMapViewButton === null ||
  showRideViewButton === null ||
  rideCanvas === null ||
  terrainControl === null ||
  terrainVisibilityToggle === null ||
  roadSurfaceControl === null ||
  whiteRoadSurfaceToggle === null ||
  rideControls === null ||
  rideRewindButton === null ||
  ridePlayButton === null ||
  rideProgress === null ||
  rideSpeed === null ||
  rideReadout === null ||
  routeViewPanel === null ||
  terrainViewPanel === null ||
  mapContainer === null ||
  profileCanvas === null ||
  mapError === null ||
  emptyState === null ||
  statusMessage === null ||
  engineError === null ||
  viewerRouteTitle === null ||
  elevationSource === null ||
  trackSmoothingStatus === null ||
  trackSmoothingLoading === null ||
  applyProposedChangesButton === null ||
  correctionStrengthSlider === null ||
  correctionStrengthValue === null ||
  routeComparisonLegend === null ||
  routeComparisonCurrent === null ||
  routeComparisonProposed === null ||
  downloadTrackButton === null ||
  trackSmoothingPanel === null ||
  closeControlsButton === null ||
  showControlsButton === null ||
  reversalCount === null ||
  reversalInformation === null ||
  reversalSummary === null ||
  cleanupRemovalSlider === null ||
  cleanupRemovalValue === null ||
  passageToleranceSlider === null ||
  passageToleranceValue === null ||
  spiralToleranceSlider === null ||
  spiralToleranceValue === null ||
  routeElevationSourceControl === null ||
  pipelineStageSummary === null ||
  pipelineStageDetails === null ||
  pipelineStageControls.length !== 4 ||
  laneAlignmentStatus === null ||
  laneAlignmentControls.length !== 3 ||
  smoothingOptionControls.length !== 1
) {
  throw new Error("The route viewer page is missing required elements.");
}

const viewTabs = [showRouteViewButton, showMapViewButton, showRideViewButton] as const;

const rideControlElements = {
  rewindButton: rideRewindButton,
  playButton: ridePlayButton,
  progress: rideProgress,
  speed: rideSpeed,
  readout: rideReadout,
};

let roadSmoothingDataReady = false;
let demSmoothingDataReady = false;
let synchronizeRideFrameLoop = (): void => {};
let resetRideFrameLoopClock = (): void => {};

const renderAppView = (model: AppModel, message?: AppMessage): void => {
  const view = viewApp(model);
  if (message?.type === "RideFrameElapsed") {
    renderRideControls(rideControlElements, view.ride);
    synchronizeRideFrameLoop();
    return;
  }
  view.tabs.forEach(({ selected, tabIndex }, index) => {
    viewTabs[index].setAttribute("aria-selected", String(selected));
    viewTabs[index].tabIndex = tabIndex;
  });
  const isRideActive = view.activeView === "ride";
  routeViewPanel.setAttribute("aria-hidden", String(view.routePanelHidden));
  routeViewPanel.setAttribute("aria-labelledby", isRideActive ? "show-ride-view" : "show-route-view");
  routeViewPanel.setAttribute("aria-label", isRideActive ? "First-person bicycle ride view" : "Three.js 3D route view");
  terrainViewPanel.setAttribute("aria-hidden", String(view.mapPanelHidden));
  routeViewPanel.inert = view.routePanelHidden;
  terrainViewPanel.inert = view.mapPanelHidden;
  routeViewPanel.classList.toggle("is-riding", isRideActive);
  trackSmoothingPanel.hidden = !view.controlsPanelOpen;
  showControlsButton.hidden = view.controlsPanelOpen;
  terrainControl.hidden = view.terrainControlHidden;
  roadSurfaceControl.hidden = view.terrainControlHidden;
  rideControls.hidden = view.rideControlsHidden;
  viewerRouteTitle.textContent = view.routeTitle;
  emptyState.hidden = view.emptyStateHidden;
  viewer.classList.toggle("is-dragging", view.isDraggingFile);
  terrainVisibilityToggle.checked = view.terrainVisible;
  whiteRoadSurfaceToggle.checked = view.roadSurfaceWhite;
  smoothingOptionControls.forEach(({ input, option }) => {
    input.checked = view.trackSmoothingOptions[option];
  });
  cleanupRemovalSlider.value = String(view.cleanupRemovalPercent);
  cleanupRemovalSlider.disabled = view.trackSmoothingDisabled;
  cleanupRemovalValue.value = `${view.cleanupRemovalPercent}%`;
  cleanupRemovalValue.textContent = `${view.cleanupRemovalPercent}%`;
  passageToleranceSlider.value = String(view.passageMatchToleranceMeters);
  passageToleranceSlider.disabled = view.trackSmoothingDisabled;
  passageToleranceValue.value = `${view.passageMatchToleranceMeters} m`;
  passageToleranceValue.textContent = `${view.passageMatchToleranceMeters} m`;
  spiralToleranceSlider.value = String(view.spiralFitToleranceMeters);
  spiralToleranceSlider.disabled = view.trackSmoothingDisabled;
  const spiralToleranceLabel = view.spiralFitToleranceMeters < 1
    ? `${Math.round(view.spiralFitToleranceMeters * 100)} cm`
    : `${view.spiralFitToleranceMeters.toFixed(2)} m`;
  spiralToleranceValue.value = spiralToleranceLabel;
  spiralToleranceValue.textContent = spiralToleranceLabel;
  routeElevationSourceControl.value = view.elevationSource;
  routeElevationSourceControl.disabled = view.trackSmoothingDisabled;
  laneAlignmentControls.forEach((input) => {
    input.checked = view.laneAlignment === input.value;
    input.disabled = view.laneAlignmentDisabled;
  });
  laneAlignmentStatus.textContent = view.laneAlignmentDescription;
  pipelineStageSpecificControls.forEach((control) => {
    const stages = control.dataset.pipelineStageControl?.split(" ") ?? [];
    control.hidden = !stages.includes(view.selectedPipelineStageId);
  });
  view.pipelineStages.forEach((stage) => {
    const control = pipelineStageControls.find((button) => button.dataset.pipelineStage === stage.id);
    if (control === undefined) return;
    control.disabled = stage.disabled;
    control.setAttribute("aria-selected", String(stage.selected));
    control.tabIndex = stage.selected ? 0 : -1;
  });
  pipelineStageSummary.textContent = view.pipelineStageSummary;
  pipelineStageDetails.setAttribute("aria-labelledby", `pipeline-stage-${view.selectedPipelineStageId}`);
  renderReversalSummary(
    reversalSummary,
    reversalCount,
    reversalInformation,
    view.reversalSummaryHidden,
    view.reversalAnalysisAvailable,
    view.reversalDistancesMeters,
  );
  applyProposedChangesButton.disabled = view.applyProposedChangesDisabled;
  applyProposedChangesButton.textContent = view.applyProposedChangesLabel;
  applyProposedChangesButton.setAttribute("aria-label", view.applyProposedChangesLabel);
  applyProposedChangesButton.classList.toggle(
    "is-revert",
    view.applyProposedChangesLabel === "Revert to original GPX",
  );
  correctionStrengthSlider.disabled = view.correctionStrengthDisabled;
  correctionStrengthSlider.value = String(view.correctionStrengthPercent);
  correctionStrengthValue.value = `${view.correctionStrengthPercent}%`;
  correctionStrengthValue.textContent = `${view.correctionStrengthPercent}%`;
  downloadTrackButton.disabled = view.downloadDisabled;
  trackSmoothingLoading.hidden = !view.trackSmoothingPending;
  trackSmoothingStatus.classList.toggle("is-loading", view.trackSmoothingPending);
  trackSmoothingStatus.classList.toggle("is-error", view.statusIsError || view.trackSmoothingError !== null);
  trackSmoothingStatus.setAttribute("aria-busy", String(view.trackSmoothingPending));
  if (view.trackSmoothingError !== null) {
    trackSmoothingStatus.textContent = `Some corrections could not be proposed: ${view.trackSmoothingError}`;
  } else if (view.trackSmoothingPending) {
    trackSmoothingStatus.textContent = view.statusMessage.startsWith("Applying the")
      ? view.statusMessage
      : view.statusMessage.startsWith("Restoring the original GPX")
        ? "Restoring the original GPX across all views…"
        : "Preparing a proposal with available road and elevation data…";
  } else if (view.statusIsError) {
    trackSmoothingStatus.textContent = view.statusMessage;
  } else if (view.trackSmoothingDisabled) {
    trackSmoothingStatus.textContent = "Open a GPX route to prepare a correction proposal.";
  } else if (view.routeComparisonApplied) {
    trackSmoothingStatus.textContent = view.correctionStrengthPercent === 0
      ? "The 0% preview is the original GPX. Revert to make it the active route."
      : view.applyProposedChangesLabel === "Revert to original GPX"
        ? "This correction strength is already applied. Revert to restore the original GPX."
        : `The applied route remains active. Preview ${view.correctionStrengthPercent}% and apply it to replace the current correction.`;
  } else if (!view.showRouteComparisonLegend) {
    trackSmoothingStatus.textContent = "No correction proposal is available.";
  } else if (view.applyProposedChangesDisabled) {
    trackSmoothingStatus.textContent = "The available heuristics suggest no changes to this route.";
  } else {
    trackSmoothingStatus.textContent = "Compare the loaded route with the proposed preview, then apply it.";
  }
  routeComparisonLegend.hidden = !view.showRouteComparisonLegend;
  routeComparisonLegend.classList.toggle("is-applied", view.routeComparisonApplied);
  routeComparisonCurrent.textContent = view.routeComparisonCurrentLabel;
  routeComparisonProposed.textContent = view.routeComparisonPreviewLabel;
  routeComparisonCurrent.classList.add("route-comparison-loaded");
  routeComparisonCurrent.classList.remove("route-comparison-preview", "route-comparison-baseline");
  routeComparisonProposed.classList.add("route-comparison-preview");
  routeComparisonProposed.classList.remove("route-comparison-loaded", "route-comparison-baseline");
  renderRideControls(rideControlElements, view.ride);
  statusMessage.textContent = view.statusMessage;
  statusMessage.classList.toggle("is-error", view.statusIsError);
  engineError.hidden = view.viewerError === null;
  engineError.textContent = view.viewerError ?? "";
  synchronizeRideFrameLoop();
};

let runAppEffect = (_effect: AppEffect, _dispatch: (message: AppMessage) => void): void => {};
const app = createAppRuntime(
  createAppModel(terrainVisibilityToggle.checked, defaultTrackSmoothingOptions),
  renderAppView,
  (effect, dispatch) => runAppEffect(effect, dispatch),
);
const dispatch = app.dispatch;
const model = app.getModel;

const initializeViewer = async (): Promise<void> => {
  try {
    const routeRenderer = await import("./routeRenderer").then(({ createRouteRenderer }) => createRouteRenderer(canvas));
    const camera: RouteCamera = routeRenderer.camera;
    let terrainMap: TerrainMap | null = null;
    try {
      const { createTerrainMap } = await import("./maplibreTerrain");
      terrainMap = createTerrainMap(mapContainer, mapError);
    } catch (error) {
      const message = error instanceof Error ? `Map view unavailable: ${error.message}` : "Map view unavailable.";
      mapError.hidden = false;
      mapError.textContent = message;
      showMapViewButton.disabled = true;
      showMapViewButton.title = "The map view could not be initialized.";
      dispatch({ type: "SetStatus", message });
    }
    const mapController = terrainMap;
    let trackProjection: TrackProjection | null = null;
    let activeGeometry: TrackMeshData | null = null;
    let activeTrackPoints: Track["points"] = [];
    let activeTrackLongitudes: readonly number[] = [];
    let activeTrackPointRayIndex = createTrackPointRayIndex([]);
    let syncMapCameraToRoute = (): void => {};
    let updateTerrainForZoom = (): void => {};
    let terrainCoverageRequests: TerrainCoverageRequestController | null = null;
    let profileView: ReturnType<typeof createTrackProfileView> | null = null;
    let lastTerrainCoverageCheckMs = Number.NEGATIVE_INFINITY;
    let rideRenderer: RideSceneRenderer | null = null;
    let rideRendererLoad: Promise<void> | null = null;
    let updateRideCamera = (): void => {};
    let clearSceneHover = (): void => {};
    let refreshRouteLandscape = (): void => {};
    let renderSmoothedTrack = (_track: Track): void => {};
    let renderTrackBaseline = (_track: Track): void => {};
    let renderTrackPreview = (_track: Track, _activeTrack?: Track): void => {};
    let loadFullRouteDem = (): void => {};
    let smoothingComputeTimer: number | null = null;
    let previewRenderFrame = 0;
    let queuedPreviewEffect: Extract<AppEffect, { type: "RenderTrackPreview" }> | null = null;
    let routeLandscapeNeedsRefresh = false;
    let activateSceneView = (_view: ViewMode): void => {};
    const getCameraViewport = () => getCameraSyncViewport(
      model().activeView,
      canvas.getBoundingClientRect(),
      mapContainer.getBoundingClientRect(),
    );
    const getCameraFitSize = () => getCameraFitViewport(
      model().activeView,
      canvas.getBoundingClientRect(),
      mapContainer.getBoundingClientRect(),
      rideCanvas.getBoundingClientRect(),
    );

    const focusTrackPoint = (index: number, metersPerPixel?: number): void => {
      const point = activeGeometry?.routePoints[index];
      const trackPoint = activeTrackPoints[index];
      if (point !== undefined && trackPoint !== undefined) {
        dispatch({
          type: "RideStartPointSelected",
          location: { latitude: trackPoint.latitude, longitude: trackPoint.longitude },
          distanceMeters: point.distanceMeters,
        });
        if (model().activeView === "ride") {
          return;
        }
        const viewport = getCameraViewport();
        const currentMetersPerPixel = trackProjection === null
          ? null
          : getRouteCameraMetersPerPixel(
              camera,
              { width: viewport.width, height: viewport.height },
              trackProjection,
            );
        const focusMetersPerPixel = metersPerPixel ?? currentMetersPerPixel;
        centerCameraOnTrackPoint(camera, point);
        if (metersPerPixel !== undefined && trackProjection !== null) {
          const radius = getRouteCameraRadiusForMetersPerPixel(
            metersPerPixel,
            activeTrackPoints[index].latitude,
            { width: viewport.width, height: viewport.height },
            trackProjection,
            camera.fov,
          );
          if (radius !== null) {
            camera.radius = radius;
          }
        }
        if (focusMetersPerPixel !== null) {
          profileView?.focusOnPoint(index, focusMetersPerPixel);
        }
        routeRenderer.requestRender();
        syncMapCameraToRoute();
      }
    };

    const routeMapSync = createRouteMapSync({
      map: mapController,
      camera,
      getTrackPoints: () => activeTrackPoints,
      getTrackLongitudes: () => activeTrackLongitudes,
      getProjection: () => trackProjection,
      getActiveView: () => model().activeView,
      getViewport: getCameraViewport,
      onFocusTrackPoint: (index) => focusTrackPoint(index),
      onMapMove: () => updateTerrainForZoom(),
    });
    syncMapCameraToRoute = routeMapSync.syncMapCameraToRoute;
    const mapResizeObserver = mapController === null
      ? null
      : new ResizeObserver(() => mapController.map.resize());
    mapResizeObserver?.observe(mapContainer);

    activateSceneView = (view): void => {
      const isRideActive = view === "ride";
      rideCanvas.hidden = !isRideActive;
      routeRenderer.setActive(view === "route");
      if (view === "route") {
        refreshRouteLandscape();
      }
      syncMapCameraToRoute();
      if (isRideActive && rideRenderer === null && rideRendererLoad === null) {
        rideRendererLoad = import("./rideRenderer").then(({ createRideRenderer }) => {
          rideRenderer = createRideRenderer(rideCanvas);
          if (activeGeometry !== null) {
            rideRenderer.setRoute(activeGeometry);
            rideRenderer.setEnvironment(bestTerrainDem, activeTerrainFeatures);
            updateRideCamera();
          }
          rideRenderer.setPlaybackPaused(!model().playback.isPlaying);
          rideRenderer.setActive(model().activeView === "ride");
        }).catch((error: unknown) => {
          dispatch({
            type: "ViewerFailed",
            message: error instanceof Error
              ? `The Ride renderer could not start: ${error.message}`
              : "The Ride renderer could not start.",
          });
          rideRendererLoad = null;
        });
      } else {
        rideRenderer?.setActive(isRideActive);
      }
      clearSceneHover();
      if (view === "ride") {
        updateRideCamera();
      }
      updateTerrainForZoom();
    };
    activateSceneView(model().activeView);
    const hoverOverlay = createTrackHoverOverlay(routeRenderer, camera, canvas);
    const profileHoverCard = createTrackHoverCard(viewer);
    attachRouteCameraControls(camera, canvas, routeRenderer.pickRoad, () => {
      routeRenderer.requestRender();
      syncMapCameraToRoute();
      updateTerrainForZoom();
      hoverOverlay.refresh();
    });
    const routeResizeObserver = new ResizeObserver(() => {
      syncMapCameraToRoute();
      updateTerrainForZoom();
      hoverOverlay.refresh();
    });
    routeResizeObserver.observe(canvas.parentElement ?? canvas);
    clearSceneHover = (): void => {
      hoverOverlay.hide();
      profileHoverCard.hide();
    };
    profileView = createTrackProfileView(profileCanvas, (hover) => {
      if (hover === null) {
        profileHoverCard.hide();
        return;
      }
      if (model().activeView === "ride") {
        profileHoverCard.hide();
        return;
      }

      hoverOverlay.hide();
      const profileBounds = profileCanvas.getBoundingClientRect();
      const viewerBounds = viewer.getBoundingClientRect();
      const layout = getTrackHoverLayout(
        {
          x: profileBounds.left - viewerBounds.left + hover.position.x,
          y: profileBounds.top - viewerBounds.top + hover.position.y,
        },
        { width: viewerBounds.width, height: viewerBounds.height },
      );
      if (layout === null) {
        profileHoverCard.hide();
        return;
      }

      profileHoverCard.setPoint(hover.point);
      profileHoverCard.setLayout(layout, { x: 0, y: 0 });
      profileHoverCard.show();
    }, focusTrackPoint);
    updateRideCamera = (): void => {
      if (activeGeometry === null) {
        return;
      }
      const pose = getRideCameraPose(
        activeGeometry.routePoints,
        model().playback.distanceMeters,
        activeGeometry.projection.sceneUnitsPerMeter,
      );
      rideRenderer?.setCameraPose(pose);
    };
    ridePlayButton.addEventListener("click", () => dispatch({ type: "RideActionActivated" }));
    rideRewindButton.addEventListener("click", () => dispatch({ type: "RideRewindRequested" }));
    rideProgress.addEventListener("input", () => {
      dispatch({ type: "RideSeekChanged", progress: Number(rideProgress.value) });
    });
    rideSpeed.addEventListener("change", () => {
      dispatch({ type: "RideSpeedChanged", speedKilometersPerHour: Number(rideSpeed.value) });
    });
    const profileResizeObserver = new ResizeObserver(() => profileView.refresh());
    profileResizeObserver.observe(profileCanvas.parentElement ?? profileCanvas);
    canvas.addEventListener("dblclick", (event: MouseEvent) => {
      if (activeGeometry === null) {
        return;
      }

      const pickingRay = routeRenderer.getPointerRay(event.clientX, event.clientY);
      const bounds = canvas.getBoundingClientRect();
      const tolerance = getTrackHoverTolerance(
        activeGeometry.roadHalfWidth,
        camera.radius,
        camera.fov,
        bounds.height,
      );
      const point = pickingRay === null ? null : activeTrackPointRayIndex(pickingRay, tolerance);
      if (point !== null) {
        event.preventDefault();
        focusTrackPoint(point.pointNumber - 1);
      }
    });
    canvas.addEventListener("pointermove", (event: PointerEvent) => {
      profileHoverCard.hide();
      hoverOverlay.updatePointer(event.clientX, event.clientY);
    });
    canvas.addEventListener("pointerleave", hoverOverlay.hide);
    const rideFrameLoop = createRideFrameLoop(() => {
      const currentModel = model();
      return {
        active: currentModel.activeView === "ride",
        isPlaying: currentModel.playback.isPlaying,
        hasRoute: activeGeometry !== null,
        documentHidden: document.hidden,
      };
    }, (elapsedSeconds, now) => {
      dispatch({ type: "RideFrameElapsed", elapsedSeconds });
      if (now - lastTerrainCoverageCheckMs >= 500) {
        lastTerrainCoverageCheckMs = now;
        updateTerrainForZoom();
      }
    }, window);
    synchronizeRideFrameLoop = rideFrameLoop.synchronize;
    resetRideFrameLoopClock = rideFrameLoop.resetClock;
    document.addEventListener("visibilitychange", synchronizeRideFrameLoop);
    synchronizeRideFrameLoop();

    const terrainRequestSession = createRouteDataRequestSession();
    let activeTerrainLoader: ((mapZoom: number, view?: TerrainView) => Promise<TerrainDemData>) | null = null;
    let bestTerrainDem: TerrainDemData | null = null;
    let activeTerrainFeatures: OpenStreetMapFeatures = emptyOpenStreetMapFeatures;
    terrainVisibilityToggle.addEventListener("change", () => {
      dispatch({ type: "SetTerrainVisibility", visible: terrainVisibilityToggle.checked });
    });
    whiteRoadSurfaceToggle.addEventListener("change", () => {
      dispatch({ type: "SetRoadSurfaceWhite", white: whiteRoadSurfaceToggle.checked });
    });

    const renderTrack = (track: Track): void => {
      terrainCoverageRequests?.dispose();
      terrainCoverageRequests = null;
      const requestToken = terrainRequestSession.begin();
      const isRequestCurrent = (): boolean => terrainRequestSession.isCurrent(requestToken);
      let fullRouteDemLoadPending = false;
      let fullRouteDemLoadAttempted = false;
      const baseGeometry = createTrackMeshData(track.points);
      let geometry = baseGeometry;
      let routeConstraintIndex = createRouteConstraintIndex(geometry.routePoints);
      let gradientCurtain = createGradientCurtainMeshData(geometry);
      let cameraBounds = Object.freeze({
        ...geometry.bounds,
        minY: Math.min(geometry.bounds.minY, gradientCurtain.bounds.minY),
      });
      const captureCamera = () => ({
        alpha: camera.alpha,
        beta: camera.beta,
        radius: camera.radius,
        targetX: camera.target.x,
        targetY: camera.target.y,
        targetZ: camera.target.z,
      });
      let fittedCamera = captureCamera();
      trackProjection = geometry.projection;
      const currentTerrainView = (): TerrainView | null => {
        const viewport = getRideViewportSize(
          model().activeView,
          canvas.getBoundingClientRect(),
          rideCanvas.getBoundingClientRect(),
        );
        if (trackProjection === null || viewport === null) {
          return null;
        }
        const { width, height } = viewport;
        if (model().activeView === "ride") {
          const sceneUnitsPerMeter = trackProjection.sceneUnitsPerMeter;
          const pose = getRideCameraPose(geometry.routePoints, model().playback.distanceMeters, sceneUnitsPerMeter);
          const center = getGeographicPointFromOffset(
            { latitude: trackProjection.centerLatitude, longitude: trackProjection.centerLongitude },
            { east: -pose.position.x / sceneUnitsPerMeter, north: pose.position.z / sceneUnitsPerMeter },
          );
          return { center: [center.longitude, center.latitude], zoom: 15, width, height, pitch: 0 };
        }
        const view = getMapCameraView(camera, { width, height }, trackProjection);
        return view === null ? null : { center: view.center, zoom: view.zoom, width, height, pitch: view.pitch };
      };
      const renderLandscape = (
        elevationData: TerrainDemData | null,
        features: OpenStreetMapFeatures,
        gridSize: number,
        fitCamera: boolean,
        updateRideEnvironment = true,
      ): void => {
        if (updateRideEnvironment) {
          rideRenderer?.setEnvironment(elevationData, features);
        }
        if (model().activeView === "ride") {
          routeLandscapeNeedsRefresh = true;
          return;
        }
        routeLandscapeNeedsRefresh = false;
        const landUseIndex = createLandUseSpatialIndex(features.areas, features.buildings);
        const terrainColorAt = features.areas.length === 0
          ? undefined
          : (x: number, z: number) => landUseIndex.getColorAt(x, z) ?? [0.3, 0.4, 0.24] as const;
        const noElevation: TerrainElevationSampler = () => null;
        const terrain = createTerrainMeshData(
          geometry,
          elevationData?.elevationAt ?? noElevation,
          gridSize,
          terrainColorAt,
          routeConstraintIndex,
        );
        const scenery = createTerrainScenery(terrain, geometry, undefined, features, landUseIndex, routeConstraintIndex);
        routeRenderer.setLandscape(terrain, scenery);
        routeRenderer.setTerrainVisible(model().terrainVisible);

        const cameraUnchanged =
          Math.abs(camera.alpha - fittedCamera.alpha) < 1e-6 &&
          Math.abs(camera.beta - fittedCamera.beta) < 1e-6 &&
          Math.abs(camera.radius - fittedCamera.radius) < 1e-6 &&
          Math.abs(camera.target.x - fittedCamera.targetX) < 1e-6 &&
          Math.abs(camera.target.y - fittedCamera.targetY) < 1e-6 &&
          Math.abs(camera.target.z - fittedCamera.targetZ) < 1e-6;
        if (fitCamera && cameraUnchanged) {
          fitCameraToBounds(camera, getCameraFitSize(), {
            ...terrain.bounds,
            minY: Math.min(terrain.bounds.minY, gradientCurtain.bounds.minY),
          });
          fittedCamera = captureCamera();
        }
      };

      activeTerrainFeatures = emptyOpenStreetMapFeatures;
      bestTerrainDem = null;
      roadSmoothingDataReady = false;
      demSmoothingDataReady = false;
      elevationSource.textContent = "Elevation: loading";
      const refreshSmoothingWhenReady = (): void => {
        const options = model().trackSmoothingOptions;
        if (!roadSmoothingDataReady) return;
        if (options.elevationSource !== "gpx" && !demSmoothingDataReady) {
          loadFullRouteDem();
          return;
        }
        dispatch({ type: "RefreshTrackSmoothing" });
      };
      const setDisplayedTrack = (displayTrack: Track, fitCamera: boolean, comparisonTrack: Track | null = null): void => {
        geometry = createTrackMeshData(displayTrack.points, baseGeometry.projection, bestTerrainDem?.elevationAt);
        const comparisonGeometry = comparisonTrack === null
          ? null
          : createTrackMeshData(comparisonTrack.points, geometry.projection, bestTerrainDem?.elevationAt);
        routeConstraintIndex = createRouteConstraintIndex(geometry.routePoints);
        trackProjection = geometry.projection;
        activeGeometry = geometry;
        activeTrackPoints = displayTrack.points;
        activeTrackLongitudes = getContinuousLongitudes(displayTrack.points);
        activeTrackPointRayIndex = createTrackPointRayIndex(geometry.routePoints);
        profileView.setRoute(geometry.routePoints, !fitCamera);
        profileView.setRouteComparison(comparisonGeometry?.routePoints ?? null, "#c1cbc7");
        mapController?.setRoute(displayTrack.points);
        mapController?.setRouteComparison(comparisonTrack?.points ?? null, "#c1cbc7");
        gradientCurtain = createGradientCurtainMeshData(geometry);
        cameraBounds = Object.freeze({
          ...geometry.bounds,
          minY: Math.min(geometry.bounds.minY, gradientCurtain.bounds.minY),
        });
        const roadMarkings = createRideRoadMarkings(
          geometry.routePoints,
          geometry.roadHalfWidth,
          geometry.projection.sceneUnitsPerMeter,
        );
        routeRenderer.setRoute(geometry, gradientCurtain, roadMarkings);
        routeRenderer.setRouteOverlay(comparisonGeometry, "#c1cbc7");
        routeRenderer.setTerrainVisible(model().terrainVisible);
        hoverOverlay.setRoute(geometry);
        rideRenderer?.setRoute(geometry);
        if (fitCamera) {
          resetRouteCamera(camera);
          fitCameraToBounds(camera, getCameraFitSize(), cameraBounds);
          fittedCamera = captureCamera();
        } else {
          updateRideCamera();
        }
        syncMapCameraToRoute();
      };
      activeTerrainLoader = createTerrainDemLoader(geometry, requestToken.signal);
      setDisplayedTrack(track, true);
      renderTrackPreview = (previewTrack, activeTrack = model().processedTrack ?? track): void => {
        const shouldShowPreview = previewTrack !== activeTrack;
        const previewGeometry = shouldShowPreview
          ? createTrackMeshData(previewTrack.points, baseGeometry.projection, bestTerrainDem?.elevationAt)
          : null;
        routeRenderer.setRouteOverlay(previewGeometry, "#ffd166");
        mapController?.setRouteComparison(shouldShowPreview ? previewTrack.points : null, "#ffd166");
        profileView?.setRouteComparison(previewGeometry?.routePoints ?? null, "#ffd166");
      };
      renderLandscape(null, activeTerrainFeatures, 65, true);
      const initialMapZoom = currentTerrainView()?.zoom ?? 8;
      const getGridSizeAtZoom = (mapZoom: number): number =>
        Math.max(17, Math.min(129, Math.round(65 * 2 ** (mapZoom - initialMapZoom))));
      refreshRouteLandscape = (): void => {
        if (!routeLandscapeNeedsRefresh) {
          return;
        }
        renderLandscape(
          bestTerrainDem,
          activeTerrainFeatures,
          getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
          true,
          false,
        );
      };
      loadFullRouteDem = (): void => {
        if (fullRouteDemLoadPending || fullRouteDemLoadAttempted || activeTerrainLoader === null) return;
        fullRouteDemLoadPending = true;
        const loader = activeTerrainLoader;
        void loader(15).then((terrainDem) => {
          if (!isRequestCurrent()) return;
          fullRouteDemLoadPending = false;
          fullRouteDemLoadAttempted = true;
          demSmoothingDataReady = true;
          bestTerrainDem = retainBestTerrainElevation(bestTerrainDem, terrainDem);
          const hasMissingHeights = track.points.some((point) => point.elevationMeters === null);
          elevationSource.textContent = `Elevation: ${getTerrainElevationSourceLabel(bestTerrainDem)}` +
            (hasMissingHeights ? "; fills missing GPX heights" : "");
          const currentModel = model();
          const displayedTrack = currentModel.processedTrack ?? track;
          setDisplayedTrack(displayedTrack, false, currentModel.proposedTrackApplied ? track : null);
          if (currentModel.previewTrack !== null) renderTrackPreview(currentModel.previewTrack, displayedTrack);
          renderLandscape(
            bestTerrainDem,
            activeTerrainFeatures,
            getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
            true,
          );
          refreshSmoothingWhenReady();
        }).catch(() => {
          if (!isRequestCurrent()) return;
          fullRouteDemLoadPending = false;
          fullRouteDemLoadAttempted = true;
          demSmoothingDataReady = true;
          dispatch({ type: "SetStatus", message: "Full-route DEM unavailable; retaining GPX elevations where samples are missing." });
          refreshSmoothingWhenReady();
        });
      };
      renderSmoothedTrack = (processedTrack): void => {
        setDisplayedTrack(processedTrack, false, track);
        renderLandscape(
          bestTerrainDem,
          activeTerrainFeatures,
          getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
          false,
        );
        updateTerrainForZoom();
      };
      renderTrackBaseline = (sourceTrack): void => {
        setDisplayedTrack(sourceTrack, false);
        renderLandscape(
          bestTerrainDem,
          activeTerrainFeatures,
          getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
          false,
        );
        updateTerrainForZoom();
      };
      terrainCoverageRequests = createTerrainCoverageRequestController({
        getView: currentTerrainView,
        getKey: (view) => {
          const coverage = getTerrainTileCoverage(geometry, view.zoom, view);
          return `${coverage.zoom}:${coverage.minX}:${coverage.maxX}:${coverage.minY}:${coverage.maxY}:` +
            JSON.stringify(getLidarPatchBounds(coverage, view));
        },
        isCurrent: isRequestCurrent,
        load: (view) => {
          if (activeTerrainLoader === null) throw new Error("Terrain loader is unavailable.");
          return activeTerrainLoader(view.zoom, view);
        },
        onLoaded: (terrainDem) => {
          bestTerrainDem = retainBestTerrainElevation(bestTerrainDem, terrainDem);
          elevationSource.textContent = `Elevation: ${getTerrainElevationSourceLabel(bestTerrainDem)}`;
          if (track.points.some((point) => point.elevationMeters === null)) {
            const currentModel = model();
            const displayedTrack = currentModel.processedTrack ?? track;
            setDisplayedTrack(displayedTrack, false, currentModel.proposedTrackApplied ? track : null);
            if (currentModel.previewTrack !== null) renderTrackPreview(currentModel.previewTrack, displayedTrack);
          }
          renderLandscape(
            bestTerrainDem,
            activeTerrainFeatures,
            getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
            true,
          );
          dispatch({ type: "SetStatus", message: `Terrain updated with elevation tiles at zoom ${terrainDem.zoom}.` });
        },
        onError: (_error, attempt) => {
          if (bestTerrainDem === null) {
            elevationSource.textContent = track.points.some((point) => point.elevationMeters !== null)
              ? "Elevation: GPX samples; missing values unavailable"
              : "Elevation unavailable: GPX has no altitude samples";
          }
          const message = attempt < 3
            ? `Elevation data unavailable; retrying this area (${attempt}/3).`
            : "Elevation data unavailable after three attempts; showing the best available terrain.";
          dispatch({ type: "SetStatus", message });
        },
        debounceMilliseconds: 180,
        maximumAttempts: 3,
        maximumCachedKeys: 256,
        retryDelayMilliseconds: (attempt) => 1000 * attempt,
      });
      updateTerrainForZoom = (): void => terrainCoverageRequests?.request();

      const loadMapFeatures = (): void => {
        void loadWithRetries(
          () => loadOpenStreetMapFeatures(geometry, requestToken.signal),
          {
            attempts: 3,
            delayMilliseconds: (attempt) => attempt * 1000,
            signal: requestToken.signal,
            isCurrent: isRequestCurrent,
            onRetry: (attempt) => dispatch({
              type: "SetStatus",
              message: `Map features unavailable; retrying (${attempt}/3).`,
            }),
          },
        ).then((features) => {
          if (!isRequestCurrent()) return;
          activeTerrainFeatures = features;
          dispatch({ type: "RouteDrivingSideDetected", drivingSide: features.drivingSide });
          roadSmoothingDataReady = true;
          renderLandscape(
            bestTerrainDem,
            features,
            getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
            true,
          );
          refreshSmoothingWhenReady();
        }).catch(() => {
          if (!isRequestCurrent()) return;
          dispatch({ type: "RouteDrivingSideDetected", drivingSide: null });
          roadSmoothingDataReady = true;
          dispatch({ type: "SetStatus", message: "Map features remain unavailable; using procedural scenery and unsnapped routes." });
          refreshSmoothingWhenReady();
        });
      };
      loadMapFeatures();
      updateTerrainForZoom();

    };

    runAppEffect = (effect, send): void => {
      switch (effect.type) {
        case "ReadTrackFile":
          void (async () => {
            let xml: string;
            try {
              xml = await effect.file.text();
            } catch (error) {
              send({
                type: "TrackReadFailed",
                requestId: effect.requestId,
                message: error instanceof Error ? error.message : "Unable to read this GPX file.",
              });
              return;
            }
            try {
              send({
                type: "TrackParsed",
                requestId: effect.requestId,
                track: parseGpx(xml),
                fileName: effect.file.name,
              });
            } catch (error) {
              send({
                type: "TrackReadFailed",
                requestId: effect.requestId,
                message: error instanceof Error ? error.message : "Unable to read this GPX file.",
              });
            }
          })();
          break;
        case "DownloadTrack":
          try {
            const blob = new Blob([serializeGpx(effect.track)], { type: "application/gpx+xml;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = createTimestampedGpxFilename(effect.sourceFileName, new Date());
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (error) {
            send({
              type: "SetStatus",
              message: error instanceof Error ? error.message : "Unable to download the processed GPX route.",
              isError: true,
            });
          }
          break;
        case "RenderTrack":
          try {
            renderTrack(effect.track);
          } catch (error) {
            send({
              type: "TrackRenderFailed",
              requestId: effect.requestId,
              message: error instanceof Error ? error.message : "Unable to render this GPX route.",
            });
          }
          break;
        case "RenderTrackBaseline":
          if (model().trackRequestId === effect.requestId && model().track === effect.track) {
            renderTrackBaseline(effect.track);
          }
          break;
        case "ComputeTrackSmoothing":
          if (smoothingComputeTimer !== null) window.clearTimeout(smoothingComputeTimer);
          smoothingComputeTimer = window.setTimeout(() => {
            smoothingComputeTimer = null;
            const currentModel = model();
            if (currentModel.track !== effect.track ||
              currentModel.trackRequestId !== effect.requestId ||
              JSON.stringify(currentModel.trackSmoothingOptions) !== JSON.stringify(effect.options)
            ) return;
            try {
              if (activeGeometry === null) throw new Error("The route geometry is not ready yet.");
              if (effect.options.elevationSource !== "gpx" && !demSmoothingDataReady) {
                loadFullRouteDem();
                return;
              }
              if (!roadSmoothingDataReady) return;
              const proposal = createTrackProposal(effect.track, effect.options, {
                projection: activeGeometry.projection,
                roads: activeTerrainFeatures.roads,
                drivingSide: activeTerrainFeatures.drivingSide,
                ...(bestTerrainDem === null || effect.options.elevationSource === "gpx"
                  ? {}
                  : { elevationAt: getTerrainElevationSamplerForSource(bestTerrainDem, effect.options.elevationSource) }),
              });
              send({
                type: "TrackSmoothingComputed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                options: effect.options,
                track: proposal.track,
                stages: proposal.stages,
                reversalAnalysisAvailable: proposal.reversalAnalysisAvailable,
                reversalDistancesMeters: proposal.reversalDistancesMeters,
              });
            } catch (error) {
              send({
                type: "TrackSmoothingFailed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                options: effect.options,
                message: error instanceof Error ? error.message : "Unable to update the route.",
              });
            }
          }, 32);
          break;
        case "RenderTrackPreview":
          queuedPreviewEffect = effect;
          if (previewRenderFrame === 0) {
            previewRenderFrame = requestAnimationFrame(() => {
              previewRenderFrame = 0;
              const previewEffect = queuedPreviewEffect;
              queuedPreviewEffect = null;
              if (
                previewEffect === null ||
                model().trackRequestId !== previewEffect.requestId ||
                model().previewRequestId !== previewEffect.previewRequestId ||
                model().track !== previewEffect.sourceTrack ||
                model().previewTrack !== previewEffect.track ||
                model().correctionStrengthPercent !== previewEffect.strengthPercent ||
                model().proposedTrack === null ||
                model().trackSmoothingOptions !== previewEffect.options
              ) return;
              try {
                renderTrackPreview(previewEffect.track);
                send({
                  type: "TrackPreviewRendered",
                  requestId: previewEffect.requestId,
                  previewRequestId: previewEffect.previewRequestId,
                  sourceTrack: previewEffect.sourceTrack,
                  options: previewEffect.options,
                  track: previewEffect.track,
                });
              } catch (error) {
                send({
                  type: "TrackSmoothingFailed",
                  requestId: previewEffect.requestId,
                  sourceTrack: previewEffect.sourceTrack,
                  options: previewEffect.options,
                  message: error instanceof Error ? error.message : "Unable to render the route proposal.",
                });
              }
            });
          }
          break;
        case "RenderPipelineStagePreview": {
          const currentModel = model();
          const stage = currentModel.proposalStages.find(({ id }) => id === effect.stageId);
          const expectedTrack = effect.stageId === "output"
            ? currentModel.previewTrack
            : stage?.track;
          if (
            currentModel.trackRequestId !== effect.requestId ||
            currentModel.previewRequestId !== effect.previewRequestId ||
            currentModel.track !== effect.sourceTrack ||
            currentModel.selectedPipelineStageId !== effect.stageId ||
            JSON.stringify(currentModel.trackSmoothingOptions) !== JSON.stringify(effect.options) ||
            stage === undefined || expectedTrack !== effect.track
          ) break;
          try {
            renderTrackPreview(effect.track, currentModel.processedTrack ?? effect.sourceTrack);
            if (currentModel.previewTrack !== null) {
              send({
                type: "TrackPreviewRendered",
                requestId: effect.requestId,
                previewRequestId: effect.previewRequestId,
                sourceTrack: effect.sourceTrack,
                options: effect.options,
                track: currentModel.previewTrack,
              });
            }
          } catch (error) {
            send({
              type: "TrackSmoothingFailed",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              options: effect.options,
              message: error instanceof Error ? error.message : "Unable to render the selected processing stage.",
            });
          }
          break;
        }
        case "RenderSmoothedTrack":
          if (
            model().trackRequestId !== effect.requestId ||
            model().track !== effect.sourceTrack ||
            model().previewTrack !== effect.track ||
            model().correctionStrengthPercent !== effect.strengthPercent ||
            model().proposedTrack === null || !model().isTrackSmoothingPending ||
            model().trackSmoothingOptions !== effect.options
          ) break;
          try {
            renderSmoothedTrack(effect.track);
            send({
              type: "TrackSmoothingApplied",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              options: effect.options,
              strengthPercent: effect.strengthPercent,
              track: effect.track,
            });
          } catch (error) {
            send({
              type: "TrackSmoothingFailed",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              options: effect.options,
              message: error instanceof Error ? error.message : "Unable to render the updated route.",
            });
          }
          break;
        case "RenderRevertedTrack":
          if (
            model().trackRequestId !== effect.requestId ||
            model().track !== effect.sourceTrack ||
            model().proposedTrack !== effect.proposalTrack ||
            model().previewTrack !== effect.previewTrack ||
            !model().proposedTrackApplied || !model().isTrackSmoothingPending ||
            model().trackSmoothingOptions !== effect.options
          ) break;
          try {
            renderTrackBaseline(effect.sourceTrack);
            renderTrackPreview(effect.previewTrack, effect.sourceTrack);
            send({
              type: "TrackReverted",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              proposalTrack: effect.proposalTrack,
              options: effect.options,
            });
          } catch (error) {
            send({
              type: "TrackRenderFailed",
              requestId: effect.requestId,
              message: error instanceof Error ? error.message : "Unable to restore the original GPX route.",
            });
          }
          break;
        case "ActivateView":
          activateSceneView(effect.view);
          break;
        case "SetTerrainVisibility":
          routeRenderer.setTerrainVisible(effect.visible);
          break;
        case "SetRoadSurfaceWhite":
          routeRenderer.setRoadSurfaceWhite(effect.white);
          break;
        case "SetRidePaused":
          rideRenderer?.setPlaybackPaused(effect.paused);
          break;
        case "SetRideDistance":
          updateRideCamera();
          profileView?.setRiderDistance(effect.distanceMeters > 0 ? effect.distanceMeters : null);
          break;
        case "UpdateTerrainForZoom":
          updateTerrainForZoom();
          break;
        case "ResetRideFrameClock":
          resetRideFrameLoopClock();
          break;
      }
    };

    showRouteViewButton.addEventListener("click", () => dispatch({ type: "SelectView", view: "route" }));
    showMapViewButton.addEventListener("click", () => dispatch({ type: "SelectView", view: "map" }));
    showRideViewButton.addEventListener("click", () => dispatch({ type: "SelectView", view: "ride" }));
    closeControlsButton.addEventListener("click", () => dispatch({ type: "SetControlsPanelOpen", open: false }));
    showControlsButton.addEventListener("click", () => dispatch({ type: "SetControlsPanelOpen", open: true }));
    viewTabs.forEach((tab, index) => {
      tab.addEventListener("keydown", (event: KeyboardEvent) => {
        const nextIndex = event.key === "ArrowRight" || event.key === "ArrowDown"
          ? (index + 1) % viewTabs.length
          : event.key === "ArrowLeft" || event.key === "ArrowUp"
            ? (index + viewTabs.length - 1) % viewTabs.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? viewTabs.length - 1
                : null;
        if (nextIndex !== null) {
          event.preventDefault();
          viewTabs[nextIndex].focus();
          const nextView = (["route", "map", "ride"] as const)[nextIndex];
          dispatch({ type: "SelectView", view: nextView });
        }
      });
    });

    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file !== undefined) {
        dispatch({ type: "OpenTrackRequested", file });
      }
      fileInput.value = "";
    });
    smoothingOptionControls.forEach(({ input, option }) => {
      input.addEventListener("change", () => dispatch({
        type: "TrackSmoothingOptionChanged",
        option,
        enabled: input.checked,
      }));
    });
    const parameterControls: readonly Readonly<{ input: HTMLInputElement; parameter: TrackSmoothingParameter }>[] = [
      Object.freeze({ input: cleanupRemovalSlider, parameter: "cleanupRemovalPercent" }),
      Object.freeze({ input: passageToleranceSlider, parameter: "passageMatchToleranceMeters" }),
      Object.freeze({ input: spiralToleranceSlider, parameter: "spiralFitToleranceMeters" }),
    ];
    parameterControls.forEach(({ input, parameter }) => {
      input.addEventListener("input", () => dispatch({
        type: "TrackSmoothingParameterChanged",
        parameter,
        value: Number(input.value),
      }));
    });
    routeElevationSourceControl.addEventListener("change", () => dispatch({
      type: "TrackElevationSourceChanged",
      source: routeElevationSourceControl.value as TrackElevationSource,
    }));
    laneAlignmentControls.forEach((input) => {
      input.addEventListener("change", () => {
        if (input.checked) {
          dispatch({ type: "TrackLaneAlignmentChanged", alignment: input.value as LaneAlignment });
        }
      });
    });
    pipelineStageControls.forEach((control, index) => {
      control.addEventListener("click", () => dispatch({
        type: "PipelineStageSelected",
        stageId: control.dataset.pipelineStage as TrackProposalStageId,
      }));
      control.addEventListener("keydown", (event: KeyboardEvent) => {
        const nextIndex = event.key === "ArrowRight" || event.key === "ArrowDown"
          ? (index + 1) % pipelineStageControls.length
          : event.key === "ArrowLeft" || event.key === "ArrowUp"
            ? (index + pipelineStageControls.length - 1) % pipelineStageControls.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? pipelineStageControls.length - 1
                : null;
        if (nextIndex === null) return;
        event.preventDefault();
        const nextControl = pipelineStageControls[nextIndex];
        if (nextControl.disabled) return;
        nextControl.focus();
        dispatch({ type: "PipelineStageSelected", stageId: nextControl.dataset.pipelineStage as TrackProposalStageId });
      });
    });
    correctionStrengthSlider.addEventListener("input", () => dispatch({
      type: "CorrectionStrengthChanged",
      strengthPercent: Number(correctionStrengthSlider.value),
    }));
    applyProposedChangesButton.addEventListener("click", () => {
      const current = model();
      const shouldRevert = current.proposedTrackApplied && (
        current.correctionStrengthPercent === 0 ||
        current.appliedCorrectionStrengthPercent === current.correctionStrengthPercent
      );
      dispatch(shouldRevert
        ? { type: "RevertAppliedChanges" }
        : { type: "ApplyProposedChanges" });
    });
    downloadTrackButton.addEventListener("click", () => dispatch({ type: "DownloadTrackRequested" }));
    viewer.addEventListener("dragover", (event: DragEvent) => {
      event.preventDefault();
      dispatch({ type: "FileDragChanged", isDragging: true });
    });
    viewer.addEventListener("dragleave", (event: DragEvent) => {
      if (!viewer.contains(event.relatedTarget as Node | null)) {
        dispatch({ type: "FileDragChanged", isDragging: false });
      }
    });
    viewer.addEventListener("drop", (event: DragEvent) => {
      event.preventDefault();
      dispatch({ type: "FileDragChanged", isDragging: false });
      const file = event.dataTransfer?.files[0];
      if (file !== undefined) {
        dispatch({ type: "OpenTrackRequested", file });
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "WebGL could not start.";
    dispatch({
      type: "ViewerFailed",
      message: `The 3D viewer could not start. Use a WebGL-enabled browser, then reload. (${message})`,
    });
  }
};

void initializeViewer();