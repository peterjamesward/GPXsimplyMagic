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
import {
  createAnalysisRouteOverlay,
  createAnalysisSectionSelection,
  createProfileRoutePoints,
  getCorrespondingTrackSectionPoints,
  getTrackSectionPoints,
  originalRouteOverlayColor,
  type AnalysisRouteOverlay,
} from "./analysisOverlay";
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
import {
  createAppModel,
  createAppRuntime,
  type AppEffect,
  type AppMessage,
  type AppModel,
  type ViewMode,
} from "./app";
import { renderAnomalyHelp, renderRideControls, renderRouteAnalysis, renderSpiralFitControls } from "./appDom";
import { viewApp } from "./appView";
import type { RideSceneRenderer } from "./rideRenderer";
import {
  createTrackSectionCorrectionProcessor,
  smoothTrack,
  type TrackSmoothingOption,
} from "./trackSmoothing";
import { bindRouteAnalysisActions } from "./routeAnalysisAction";
import { SpiralFitError, type SpiralFitParameter } from "./trackSpiralFit";
import {
  analyzeRoute,
  getAppliedRecommendationCorrection,
  getRecommendationPreviewCorrection,
  type RouteAnalysisStatus,
  type RouteElevationStatus,
} from "./routeAnalysis";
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
const anomalyHelp = document.querySelector<HTMLElement>("#smooth-obvious-anomalies-help");
const spiralFitMaximumTranslation = document.querySelector<HTMLInputElement>("#spiral-fit-maximum-translation");
const spiralFitMaximumTranslationValue = document.querySelector<HTMLOutputElement>("#spiral-fit-maximum-translation-value");
const spiralFitMinimumRadius = document.querySelector<HTMLInputElement>("#spiral-fit-minimum-radius");
const spiralFitMinimumRadiusValue = document.querySelector<HTMLOutputElement>("#spiral-fit-minimum-radius-value");
const trackSmoothingControls = Array.from(document.querySelectorAll<HTMLInputElement>("[data-smoothing-option]"));
const downloadTrackButton = document.querySelector<HTMLButtonElement>("#download-track");
const routeAnalysisElement = document.querySelector<HTMLElement>("#route-analysis");
const analysisSelectionLabel = document.querySelector<HTMLElement>("#analysis-selection-label");
const rideAnalysisRange = document.querySelector<HTMLElement>("#ride-analysis-range");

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
  anomalyHelp === null ||
  spiralFitMaximumTranslation === null ||
  spiralFitMaximumTranslationValue === null ||
  spiralFitMinimumRadius === null ||
  spiralFitMinimumRadiusValue === null ||
  downloadTrackButton === null ||
  routeAnalysisElement === null ||
  analysisSelectionLabel === null ||
  rideAnalysisRange === null ||
  trackSmoothingControls.length !== 8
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

const spiralFitControlElements = {
  maximumTranslation: spiralFitMaximumTranslation,
  maximumTranslationValue: spiralFitMaximumTranslationValue,
  minimumRadius: spiralFitMinimumRadius,
  minimumRadiusValue: spiralFitMinimumRadiusValue,
};

let roadSmoothingDataReady = false;
let demSmoothingDataReady = false;
let demSmoothingUnavailable = false;
let synchronizeRideFrameLoop = (): void => {};
let resetRideFrameLoopClock = (): void => {};
let synchronizeAnalysisOverlays = (): void => {};
let reanalyzeCurrentRoute = (): void => {};
let analysisOverlayRevision = 0;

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
  terrainControl.hidden = view.terrainControlHidden;
  roadSurfaceControl.hidden = view.terrainControlHidden;
  rideControls.hidden = view.rideControlsHidden;
  const analysisRecommendation = model.routeAnalysis?.recommendations.find(({ sectionId }) =>
    sectionId === model.selectedAnalysisSectionId,
  );
  const analysisSection = model.routeAnalysis?.sections.find(({ id }) => id === model.selectedAnalysisSectionId);
  const selectedAnalysisRange = analysisRecommendation !== undefined &&
    analysisRecommendation.sectionStartMeters !== null && analysisRecommendation.sectionEndMeters !== null
    ? { startDistanceMeters: analysisRecommendation.sectionStartMeters, endDistanceMeters: analysisRecommendation.sectionEndMeters }
    : analysisSection;
  const rangeStart = selectedAnalysisRange === undefined || selectedAnalysisRange === null || model.totalDistanceMeters <= 0
    ? 0
    : Math.max(0, Math.min(100, (selectedAnalysisRange.startDistanceMeters / model.totalDistanceMeters) * 100));
  const rangeEnd = selectedAnalysisRange === undefined || selectedAnalysisRange === null || model.totalDistanceMeters <= 0
    ? 0
    : Math.max(rangeStart, Math.min(100, (selectedAnalysisRange.endDistanceMeters / model.totalDistanceMeters) * 100));
  rideAnalysisRange.hidden = selectedAnalysisRange === undefined || selectedAnalysisRange === null;
  rideAnalysisRange.style.setProperty("--section-start", `${rangeStart}%`);
  rideAnalysisRange.style.setProperty("--section-width", `${rangeEnd - rangeStart}%`);
  viewerRouteTitle.textContent = view.routeTitle;
  emptyState.hidden = view.emptyStateHidden;
  viewer.classList.toggle("is-dragging", view.isDraggingFile);
  terrainVisibilityToggle.checked = view.terrainVisible;
  whiteRoadSurfaceToggle.checked = view.roadSurfaceWhite;
  trackSmoothingControls.forEach((control) => {
    const option = control.dataset.smoothingOption as TrackSmoothingOption | undefined;
    if (option === undefined) return;
    control.checked = view.trackSmoothingOptions[option];
    control.disabled = view.trackSmoothingDisabled;
  });
  renderSpiralFitControls(spiralFitControlElements, view);
  renderAnomalyHelp(anomalyHelp, view.anomalousPointCount);
  const visibleAdjustmentId = routeAnalysisElement
    .querySelector<HTMLInputElement>(".route-analysis-adjustment:not([hidden]) [data-analysis-adjustment-slider]")
    ?.dataset.analysisAdjustmentSlider;
  if (view.adjustingRecommendationId === null || visibleAdjustmentId !== view.adjustingRecommendationId) {
    renderRouteAnalysis(routeAnalysisElement, view.routeAnalysis, view);
  }
  downloadTrackButton.disabled = view.downloadDisabled;
  trackSmoothingLoading.hidden = !view.trackSmoothingPending;
  const selectedSmoothingOptions = Object.values(view.trackSmoothingOptions).some(Boolean);
  trackSmoothingStatus.classList.toggle("is-loading", view.trackSmoothingPending);
  trackSmoothingStatus.classList.toggle("is-error", view.statusIsError || view.trackSmoothingError !== null);
  trackSmoothingStatus.setAttribute("aria-busy", String(view.trackSmoothingPending));
  if (view.trackSmoothingError !== null) {
    trackSmoothingStatus.textContent = `Fit not applied: ${view.trackSmoothingError}${view.trackSmoothingPending ? " Other corrections are updating." : ""}`;
  } else if (view.trackSmoothingPending) {
    trackSmoothingStatus.textContent = "Please wait — updating the route and views…";
  } else if (view.statusIsError) {
    trackSmoothingStatus.textContent = view.statusMessage;
  } else if (!view.trackSmoothingDisabled && selectedSmoothingOptions && view.trackSmoothingOptions.alignToRoads && !roadSmoothingDataReady) {
    trackSmoothingStatus.textContent = "Waiting for map road centre lines; unmatched points remain unchanged.";
  } else if (!view.trackSmoothingDisabled && view.trackSmoothingOptions.useDemElevations && demSmoothingUnavailable) {
    trackSmoothingStatus.textContent = "Full-route DEM unavailable; GPX heights remain where elevation data is missing.";
  } else if (!view.trackSmoothingDisabled && view.trackSmoothingOptions.useDemElevations && !demSmoothingDataReady) {
    trackSmoothingStatus.textContent = "Loading DEM coverage for the full route; GPX heights fill uncovered spans.";
  } else if (view.trackSmoothingDisabled) {
    trackSmoothingStatus.textContent = "Load a GPX route to enable course corrections.";
  } else if (!selectedSmoothingOptions) {
    trackSmoothingStatus.textContent = "No course corrections selected; showing the imported GPX.";
  } else {
    trackSmoothingStatus.textContent = "Available road and elevation data is applied across all views; unmatched areas retain GPX values.";
  }
  renderRideControls(rideControlElements, view.ride);
  synchronizeAnalysisOverlays();
  statusMessage.textContent = view.statusMessage;
  statusMessage.classList.toggle("is-error", view.statusIsError);
  engineError.hidden = view.viewerError === null;
  engineError.textContent = view.viewerError ?? "";
  synchronizeRideFrameLoop();
};

let runAppEffect = (_effect: AppEffect, _dispatch: (message: AppMessage) => void): void => {};
const app = createAppRuntime(
  createAppModel(terrainVisibilityToggle.checked),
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
    let profileView: ReturnType<typeof createTrackProfileView> | null = null;
    let lastTerrainCoverageCheckMs = Number.NEGATIVE_INFINITY;
    let rideRenderer: RideSceneRenderer | null = null;
    let rideRendererLoad: Promise<void> | null = null;
    let updateRideCamera = (): void => {};
    let clearSceneHover = (): void => {};
    let refreshRouteLandscape = (): void => {};
    let renderSmoothedTrack = (_track: Track, _refreshLandscape = true): void => {};
    let loadFullRouteDem = (): void => {};
    let smoothingComputeTimer: number | null = null;
    let routeLandscapeNeedsRefresh = false;
    const processRouteCorrections = createTrackSectionCorrectionProcessor();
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
        syncMapCameraToRoute();
      }
    };

    const focusAnalysisSection = (sectionId: string): void => {
      const analysis = model().routeAnalysis;
      const section = analysis?.sections.find(({ id }) => id === sectionId);
      const recommendation = analysis?.recommendations.find(({ sectionId: id }) => id === sectionId);
      const startDistanceMeters = recommendation?.sectionStartMeters ?? section?.startDistanceMeters;
      const endDistanceMeters = recommendation?.sectionEndMeters ?? section?.endDistanceMeters;
      const geometry = activeGeometry;
      if (startDistanceMeters === undefined || endDistanceMeters === undefined || geometry === null || geometry.routePoints.length === 0) return;
      const targetDistance = (startDistanceMeters + endDistanceMeters) / 2;
      const pointIndex = geometry.routePoints.reduce((bestIndex, point, index, points) =>
        Math.abs(point.distanceMeters - targetDistance) < Math.abs(points[bestIndex].distanceMeters - targetDistance)
          ? index
          : bestIndex,
      0);
      const point = geometry.routePoints[pointIndex];
      if (point === undefined) return;
      const viewport = getCameraViewport();
      const metersPerPixel = (endDistanceMeters - startDistanceMeters) / Math.max(100, viewport.width * 0.7);
      centerCameraOnTrackPoint(camera, point);
      const radius = trackProjection === null
        ? null
        : getRouteCameraRadiusForMetersPerPixel(
            metersPerPixel,
            activeTrackPoints[pointIndex]?.latitude ?? 0,
            { width: viewport.width, height: viewport.height },
            trackProjection,
            camera.fov,
          );
      if (radius !== null) camera.radius = radius;
      const profileWidth = profileCanvas.getBoundingClientRect().width;
      profileView?.focusOnPoint(pointIndex, (endDistanceMeters - startDistanceMeters) / Math.max(100, profileWidth * 0.7));
      syncMapCameraToRoute();
      clearSceneHover();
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

    let terrainRequestId = 0;
    let terrainRequestController: AbortController | null = null;
    let activeTerrainLoader: ((mapZoom: number, view?: TerrainView) => Promise<TerrainDemData>) | null = null;
    let bestTerrainDem: TerrainDemData | null = null;
    let activeTerrainFeatures: OpenStreetMapFeatures = emptyOpenStreetMapFeatures;
    const requestedTerrainCoverageKeys = new Set<string>();
    const terrainCoverageAttempts = new Map<string, number>();
    let scheduledTerrainCoverageKey: string | null = null;
    let terrainZoomTimer: number | null = null;
    let terrainLoadInProgress = false;
    terrainVisibilityToggle.addEventListener("change", () => {
      dispatch({ type: "SetTerrainVisibility", visible: terrainVisibilityToggle.checked });
    });
    whiteRoadSurfaceToggle.addEventListener("change", () => {
      dispatch({ type: "SetRoadSurfaceWhite", white: whiteRoadSurfaceToggle.checked });
    });

    const renderTrack = (track: Track, trackRequestId: number): void => {
      terrainRequestController?.abort();
      if (terrainZoomTimer !== null) {
        window.clearTimeout(terrainZoomTimer);
        terrainZoomTimer = null;
      }
      scheduledTerrainCoverageKey = null;
      requestedTerrainCoverageKeys.clear();
      terrainCoverageAttempts.clear();
      terrainLoadInProgress = false;
      terrainRequestId += 1;
      const requestId = terrainRequestId;
      const requestController = new AbortController();
      terrainRequestController = requestController;
      let fullRouteDemLoadPending = false;
      let fullRouteDemLoadAttempted = false;
      let analysisMapStatus: RouteAnalysisStatus = "loading";
      let analysisElevationStatus: RouteElevationStatus = "not-loaded";
      const baseGeometry = createTrackMeshData(track.points);
      let previousAnalysisKey = "";
      synchronizeAnalysisOverlays = (): void => {
        const current = model();
        const analysisKey = JSON.stringify({
          revision: analysisOverlayRevision,
          trackRequestId: current.trackRequestId,
          selected: current.selectedAnalysisSectionId,
          selectedRecommendation: current.selectedAnalysisRecommendationId,
          adjustingRecommendation: current.adjustingRecommendationId,
          corrections: current.routeSectionCorrections.map(({ id, strengthPercent }) => [id, strengthPercent]),
          spiralFitParameters: current.spiralFitParameters,
          correctionsPending: current.isTrackSmoothingPending,
          hasRenderedCorrections: current.processedTrack !== null && current.processedTrack !== track,
          hasAnalysis: current.routeAnalysis !== null,
        });
        if (analysisKey === previousAnalysisKey) return;
        previousAnalysisKey = analysisKey;
        const analysis = current.routeAnalysis;
        const selectedSection = analysis?.sections.find(({ id }) => id === current.selectedAnalysisSectionId);
        const selectedRecommendation = analysis?.recommendations.find(({ id }) => id === current.selectedAnalysisRecommendationId) ??
          analysis?.recommendations.find(({ sectionId }) => sectionId === current.selectedAnalysisSectionId);
        const selectedCorrection = selectedRecommendation === undefined
          ? null
          : getAppliedRecommendationCorrection(selectedRecommendation, current.routeSectionCorrections);
        const selectedCorrectionForPreview = selectedRecommendation === undefined
          ? null
          : getRecommendationPreviewCorrection(
              selectedRecommendation,
              current.routeSectionCorrections,
              current.adjustingRecommendationId,
            );
        const selectedRange = selectedRecommendation !== undefined &&
          selectedRecommendation.sectionStartMeters !== null && selectedRecommendation.sectionEndMeters !== null
          ? Object.freeze({
              startDistanceMeters: selectedRecommendation.sectionStartMeters,
              endDistanceMeters: selectedRecommendation.sectionEndMeters,
            })
          : selectedSection === undefined
          ? null
          : Object.freeze({
              startDistanceMeters: selectedSection.startDistanceMeters,
              endDistanceMeters: selectedSection.endDistanceMeters,
            });
        const correctionsAreRendered = !current.isTrackSmoothingPending &&
          current.routeSectionCorrections.some(({ strengthPercent }) => strengthPercent > 0) &&
          current.processedTrack !== null &&
          current.processedTrack !== track;
        const selectedCorrectionIsApplied = selectedCorrection !== null;
        const visibleSelectedRange = selectedCorrectionIsApplied ? null : selectedRange;
        let selectedPoints = visibleSelectedRange === null
          ? Object.freeze([])
          : correctionsAreRendered && current.processedTrack !== null
            ? getCorrespondingTrackSectionPoints(track.points, current.processedTrack.points, visibleSelectedRange) ??
              getTrackSectionPoints(track.points, visibleSelectedRange)
            : getTrackSectionPoints(track.points, visibleSelectedRange);
        let selectedProfilePoints: ReturnType<typeof createProfileRoutePoints> | null = null;
        let selectionPreviewError: string | null = null;
        if (visibleSelectedRange !== null && selectedCorrectionForPreview !== null) {
          try {
            const previewTrack = processRouteCorrections(track, [selectedCorrectionForPreview], {
              projection: baseGeometry.projection,
              roads: activeTerrainFeatures.roads,
              ...(bestTerrainDem === null ? {} : { elevationAt: bestTerrainDem.elevationAt }),
            }, current.spiralFitParameters);
            const selection = createAnalysisSectionSelection(track.points, previewTrack.points, visibleSelectedRange);
            if (selection === null) {
              throw new Error("The proposed route could not be matched to this recommendation section.");
            }
            selectedPoints = selection.points;
            selectedProfilePoints = selection.profilePoints;
          } catch (error) {
            selectedPoints = Object.freeze([]);
            selectedProfilePoints = Object.freeze([]);
            selectionPreviewError = error instanceof Error ? error.message : "Unable to create the proposed route preview.";
          }
        }
        const overlays: AnalysisRouteOverlay[] = [];
        const importedProfilePoints = correctionsAreRendered ? createProfileRoutePoints(track.points) : null;
        if (correctionsAreRendered) {
          current.routeSectionCorrections.filter(({ strengthPercent }) => strengthPercent > 0).forEach((correction) => {
            const original = createAnalysisRouteOverlay(
              `original:${correction.id}`,
              originalRouteOverlayColor,
              track.points,
              {
                startDistanceMeters: correction.sectionStartMeters,
                endDistanceMeters: correction.sectionEndMeters,
              },
              importedProfilePoints ?? undefined,
            );
            if (original !== null) overlays.push(original);
          });
        }
        routeRenderer.setAnalysisOverlays(overlays, selectedPoints);
        mapController?.setAnalysisOverlays(overlays, selectedPoints);
        profileView?.setAnalysisOverlays(overlays, visibleSelectedRange, selectedProfilePoints);
        analysisSelectionLabel.hidden = selectedRange === null;
        analysisSelectionLabel.textContent = selectedRange === null
          ? ""
          : selectionPreviewError !== null
            ? `Preview unavailable: ${selectionPreviewError}`
            : selectedCorrection !== null && selectedRecommendation !== undefined
              ? selectedCorrectionIsApplied
                ? `Applied: ${selectedRecommendation.title} · original route shown for comparison · ${(selectedRange.startDistanceMeters / 1000).toFixed(1)}–${(selectedRange.endDistanceMeters / 1000).toFixed(1)} km`
                : `Preview: ${selectedRecommendation.title} · ${(selectedRange.startDistanceMeters / 1000).toFixed(1)}–${(selectedRange.endDistanceMeters / 1000).toFixed(1)} km`
              : `Highlighted report section · ${(selectedRange.startDistanceMeters / 1000).toFixed(1)}–${(selectedRange.endDistanceMeters / 1000).toFixed(1)} km`;
      };
      const refreshRouteAnalysis = (): void => {
        analysisOverlayRevision += 1;
        dispatch({
          type: "RouteAnalysisUpdated",
          requestId: trackRequestId,
          analysis: analyzeRoute(track, {
            geometry: baseGeometry,
            mapStatus: analysisMapStatus,
            mapFeatures: activeTerrainFeatures,
            elevationStatus: analysisElevationStatus,
            elevationAt: bestTerrainDem?.elevationAt,
            elevationSource: bestTerrainDem === null ? null : getTerrainElevationSourceLabel(bestTerrainDem),
            spiralFitParameters: model().spiralFitParameters,
            appliedCorrectionIds: model().routeSectionCorrections
              .filter(({ strengthPercent }) => strengthPercent > 0)
              .map(({ id }) => id),
          }),
        });
      };
      reanalyzeCurrentRoute = refreshRouteAnalysis;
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
          const latitude = trackProjection.centerLatitude + pose.position.z / (111_320 * sceneUnitsPerMeter);
          const longitude = trackProjection.centerLongitude + pose.position.x / (
            111_320 * sceneUnitsPerMeter * trackProjection.longitudeScale
          );
          return { center: [longitude, latitude], zoom: 15, width, height, pitch: 0 };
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
      demSmoothingUnavailable = false;
      elevationSource.textContent = "Elevation: loading";
      const setDisplayedTrack = (displayTrack: Track, fitCamera: boolean): void => {
        geometry = createTrackMeshData(displayTrack.points, baseGeometry.projection);
        routeConstraintIndex = createRouteConstraintIndex(geometry.routePoints);
        trackProjection = geometry.projection;
        activeGeometry = geometry;
        activeTrackPoints = displayTrack.points;
        activeTrackLongitudes = getContinuousLongitudes(displayTrack.points);
        activeTrackPointRayIndex = createTrackPointRayIndex(geometry.routePoints);
        profileView.setRoute(geometry.routePoints, !fitCamera);
        mapController?.setRoute(displayTrack.points);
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
        analysisOverlayRevision += 1;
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
      activeTerrainLoader = createTerrainDemLoader(geometry, requestController.signal);
      setDisplayedTrack(track, true);
      refreshRouteAnalysis();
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
        analysisElevationStatus = "route-loading";
        refreshRouteAnalysis();
        const loader = activeTerrainLoader;
        void loader(15).then((terrainDem) => {
          if (requestId !== terrainRequestId) return;
          fullRouteDemLoadPending = false;
          fullRouteDemLoadAttempted = true;
          demSmoothingDataReady = true;
          bestTerrainDem = retainBestTerrainElevation(bestTerrainDem, terrainDem);
          elevationSource.textContent = `Elevation: ${getTerrainElevationSourceLabel(bestTerrainDem)}`;
          analysisElevationStatus = "route-loaded";
          refreshRouteAnalysis();
          if (model().trackSmoothingOptions.useDemElevations) {
            dispatch({ type: "RefreshTrackSmoothing" });
          } else {
            renderLandscape(
              bestTerrainDem,
              activeTerrainFeatures,
              getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
              true,
            );
          }
        }).catch(() => {
          if (requestId !== terrainRequestId) return;
          fullRouteDemLoadPending = false;
          fullRouteDemLoadAttempted = true;
          demSmoothingDataReady = true;
          demSmoothingUnavailable = true;
          analysisElevationStatus = "route-unavailable";
          refreshRouteAnalysis();
          dispatch({ type: "SetStatus", message: "Full-route DEM unavailable; retaining GPX elevations where samples are missing." });
        });
      };
      renderSmoothedTrack = (processedTrack, refreshLandscape = true): void => {
        setDisplayedTrack(processedTrack, false);
        if (!refreshLandscape) {
          routeLandscapeNeedsRefresh = true;
          updateTerrainForZoom();
          return;
        }
        renderLandscape(
          bestTerrainDem,
          activeTerrainFeatures,
          getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
          false,
        );
        updateTerrainForZoom();
      };
      const getTerrainCoverageKey = (coverage: ReturnType<typeof getTerrainTileCoverage>, view: TerrainView): string =>
        `${coverage.zoom}:${coverage.minX}:${coverage.maxX}:${coverage.minY}:${coverage.maxY}:${JSON.stringify(getLidarPatchBounds(coverage, view))}`;

      updateTerrainForZoom = (): void => {
        const view = currentTerrainView();
        if (view === null || activeTerrainLoader === null) {
          return;
        }

        const coverage = getTerrainTileCoverage(geometry, view.zoom, view);
        const coverageKey = getTerrainCoverageKey(coverage, view);
        if (requestedTerrainCoverageKeys.has(coverageKey)) {
          return;
        }
        if (scheduledTerrainCoverageKey === coverageKey) {
          return;
        }
        if (terrainZoomTimer !== null) {
          window.clearTimeout(terrainZoomTimer);
        }
        scheduledTerrainCoverageKey = coverageKey;
        terrainZoomTimer = window.setTimeout(() => {
          terrainZoomTimer = null;
          scheduledTerrainCoverageKey = null;
          const currentView = currentTerrainView();
          const loader = activeTerrainLoader;
          if (currentView === null || loader === null || requestId !== terrainRequestId) {
            return;
          }

          const requestedCoverage = getTerrainTileCoverage(geometry, currentView.zoom, currentView);
          const requestedCoverageKey = getTerrainCoverageKey(requestedCoverage, currentView);
          if (requestedTerrainCoverageKeys.has(requestedCoverageKey)) {
            return;
          }
          if (terrainLoadInProgress) {
            return;
          }
          requestedTerrainCoverageKeys.add(requestedCoverageKey);
          if (requestedTerrainCoverageKeys.size > 256) {
            const oldestKey = requestedTerrainCoverageKeys.values().next().value;
            if (oldestKey !== undefined) {
              requestedTerrainCoverageKeys.delete(oldestKey);
            }
          }
          terrainLoadInProgress = true;
          const attempt = (terrainCoverageAttempts.get(requestedCoverageKey) ?? 0) + 1;
          terrainCoverageAttempts.set(requestedCoverageKey, attempt);
          let loaded = false;
          void loader(currentView.zoom, currentView).then((terrainDem) => {
            if (requestId !== terrainRequestId) {
              return;
            }

            loaded = true;
            terrainCoverageAttempts.delete(requestedCoverageKey);
            bestTerrainDem = retainBestTerrainElevation(bestTerrainDem, terrainDem);
            elevationSource.textContent = `Elevation: ${getTerrainElevationSourceLabel(terrainDem)}`;
            if (analysisElevationStatus === "not-loaded" || analysisElevationStatus === "view-only") {
              analysisElevationStatus = "view-only";
              refreshRouteAnalysis();
            }
            if (model().trackSmoothingOptions.useDemElevations) {
              dispatch({ type: "RefreshTrackSmoothing" });
            } else {
              renderLandscape(
                bestTerrainDem,
                activeTerrainFeatures,
                getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
                true,
              );
            }
            dispatch({ type: "SetStatus", message: `Terrain updated with elevation tiles at zoom ${terrainDem.zoom}.` });
          }).catch(() => {
            if (requestId === terrainRequestId) {
              if (attempt < 3) requestedTerrainCoverageKeys.delete(requestedCoverageKey);
              if (bestTerrainDem === null) elevationSource.textContent = "Elevation: GPX route only";
              const retryDelay = 1000 * attempt;
              const message = attempt < 3
                ? `Elevation data unavailable; retrying this area (${attempt}/3).`
                : "Elevation data unavailable after three attempts; showing the best available terrain.";
              dispatch({ type: "SetStatus", message });
              if (attempt < 3) {
                window.setTimeout(() => {
                  if (requestId === terrainRequestId) updateTerrainForZoom();
                }, retryDelay);
              }
            }
          }).finally(() => {
            if (requestId === terrainRequestId) {
              terrainLoadInProgress = false;
              if (loaded) updateTerrainForZoom();
            }
          });
        }, 180);
      };

      const loadMapFeatures = (attempt = 1): void => {
        void loadOpenStreetMapFeatures(geometry, requestController.signal).then((features) => {
          if (requestId !== terrainRequestId) return;
          activeTerrainFeatures = features;
          analysisMapStatus = "available";
          refreshRouteAnalysis();
          roadSmoothingDataReady = true;
          if (model().trackSmoothingOptions.alignToRoads) {
            dispatch({ type: "RefreshTrackSmoothing" });
          } else {
            renderLandscape(
              bestTerrainDem,
              features,
              getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
              true,
            );
          }
        }).catch(() => {
          if (requestId !== terrainRequestId || requestController.signal.aborted) return;
          if (attempt < 3) {
            dispatch({ type: "SetStatus", message: `Map features unavailable; retrying (${attempt}/3).` });
            window.setTimeout(() => {
              if (requestId === terrainRequestId && !requestController.signal.aborted) loadMapFeatures(attempt + 1);
            }, attempt * 1000);
            return;
          }
          roadSmoothingDataReady = true;
          analysisMapStatus = "unavailable";
          refreshRouteAnalysis();
          dispatch({ type: "SetStatus", message: "Map features remain unavailable; using procedural scenery and unsnapped routes." });
          if (model().trackSmoothingOptions.alignToRoads) dispatch({ type: "RefreshTrackSmoothing" });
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
            renderTrack(effect.track, effect.requestId);
          } catch (error) {
            send({
              type: "TrackRenderFailed",
              requestId: effect.requestId,
              message: error instanceof Error ? error.message : "Unable to render this GPX route.",
            });
          }
          break;
        case "ComputeTrackSmoothing":
          if (smoothingComputeTimer !== null) window.clearTimeout(smoothingComputeTimer);
          smoothingComputeTimer = window.setTimeout(() => {
            smoothingComputeTimer = null;
            const currentModel = model();
            if (currentModel.track !== effect.track ||
              currentModel.trackRequestId !== effect.requestId ||
              JSON.stringify(currentModel.trackSmoothingOptions) !== JSON.stringify(effect.options) ||
              (effect.options.fitStraightsAndSpirals &&
                JSON.stringify(currentModel.spiralFitParameters) !== JSON.stringify(effect.spiralFitParameters))
            ) return;
            try {
              if (activeGeometry === null) throw new Error("The route geometry is not ready yet.");
              if (effect.options.useDemElevations) loadFullRouteDem();
              const track = smoothTrack(effect.track, effect.options, {
                projection: activeGeometry.projection,
                roads: activeTerrainFeatures.roads,
                ...(bestTerrainDem === null ? {} : { elevationAt: bestTerrainDem.elevationAt }),
              }, effect.spiralFitParameters);
              send({
                type: "TrackSmoothingComputed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                options: effect.options,
                spiralFitParameters: effect.spiralFitParameters,
                track,
              });
            } catch (error) {
              send({
                type: "TrackSmoothingFailed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                options: effect.options,
                spiralFitParameters: effect.spiralFitParameters,
                ...(error instanceof SpiralFitError ? { failedOption: "fitStraightsAndSpirals" as const } : {}),
                message: error instanceof Error ? error.message : "Unable to update the route.",
              });
            }
          }, 32);
          break;
        case "ComputeRouteSectionCorrections":
          if (smoothingComputeTimer !== null) window.clearTimeout(smoothingComputeTimer);
          smoothingComputeTimer = window.setTimeout(() => {
            smoothingComputeTimer = null;
            if (model().track !== effect.track || model().trackRequestId !== effect.requestId) return;
            try {
              if (activeGeometry === null) throw new Error("The route geometry is not ready yet.");
              const track = processRouteCorrections(effect.track, effect.corrections, {
                projection: activeGeometry.projection,
                roads: activeTerrainFeatures.roads,
                ...(bestTerrainDem === null ? {} : { elevationAt: bestTerrainDem.elevationAt }),
              }, effect.spiralFitParameters);
              send({
                type: "RouteSectionCorrectionsComputed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                corrections: effect.corrections,
                previousCorrections: effect.previousCorrections,
                track,
              });
            } catch (error) {
              send({
                type: "RouteSectionCorrectionsFailed",
                requestId: effect.requestId,
                sourceTrack: effect.track,
                corrections: effect.corrections,
                previousCorrections: effect.previousCorrections,
                message: error instanceof Error ? error.message : "Unable to apply this section correction.",
              });
            }
          }, 32);
          break;
        case "RenderRouteSectionCorrections":
          try {
            renderSmoothedTrack(effect.track, model().adjustingRecommendationId === null);
            send({
              type: "RouteSectionCorrectionsRendered",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              corrections: effect.corrections,
              track: effect.track,
            });
          } catch (error) {
            send({
              type: "RouteSectionCorrectionsFailed",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              corrections: effect.corrections,
              previousCorrections: effect.previousCorrections,
              message: error instanceof Error ? error.message : "Unable to render the selected section correction.",
            });
          }
          break;
        case "RenderSmoothedTrack":
          try {
            renderSmoothedTrack(effect.track);
            send({
              type: "TrackSmoothingRendered",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              options: effect.options,
              spiralFitParameters: effect.spiralFitParameters,
              track: effect.track,
            });
          } catch (error) {
            send({
              type: "TrackSmoothingFailed",
              requestId: effect.requestId,
              sourceTrack: effect.sourceTrack,
              options: effect.options,
              spiralFitParameters: effect.spiralFitParameters,
              message: error instanceof Error ? error.message : "Unable to render the updated route.",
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
        case "RefreshRouteLandscape":
          refreshRouteLandscape();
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
    trackSmoothingControls.forEach((control) => {
      const option = control.dataset.smoothingOption as TrackSmoothingOption | undefined;
      if (option === undefined) return;
      control.addEventListener("change", () => dispatch({
        type: "TrackSmoothingOptionChanged",
        option,
        enabled: control.checked,
      }));
    });
    bindRouteAnalysisActions(routeAnalysisElement, dispatch, (recommendationId) => {
      const recommendation = model().routeAnalysis?.recommendations.find(({ id }) => id === recommendationId);
      dispatch({ type: "AnalysisRecommendationSelected", recommendationId });
      if (recommendation?.sectionId !== null && recommendation?.sectionId !== undefined) {
        focusAnalysisSection(recommendation.sectionId);
      }
    });
    routeAnalysisElement.addEventListener("click", (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const recommendationId = event.target.closest<HTMLButtonElement>("[data-analysis-recommendation-select]")?.dataset.analysisRecommendationSelect;
      if (recommendationId !== undefined) {
        const recommendation = model().routeAnalysis?.recommendations.find(({ id }) => id === recommendationId);
        dispatch({ type: "AnalysisRecommendationSelected", recommendationId });
        if (recommendation?.sectionId !== null && recommendation?.sectionId !== undefined) {
          focusAnalysisSection(recommendation.sectionId);
        }
        return;
      }
      const sectionId = event.target.closest<HTMLButtonElement>("[data-analysis-section-id]")?.dataset.analysisSectionId;
      if (sectionId !== undefined && sectionId.length > 0) {
        dispatch({ type: "AnalysisSectionSelected", sectionId });
        focusAnalysisSection(sectionId);
      }
    });
    const spiralFitParameterControls: readonly Readonly<{ input: HTMLInputElement; parameter: SpiralFitParameter }>[] = [
      { input: spiralFitMaximumTranslation, parameter: "maximumTranslationMeters" },
      { input: spiralFitMinimumRadius, parameter: "minimumRadiusMeters" },
    ];
    spiralFitParameterControls.forEach(({ input, parameter }) => {
      input.addEventListener("input", () => dispatch({
        type: "TrackSmoothingParameterChanged",
        parameter,
        value: Number(input.value),
      }));
      input.addEventListener("change", () => reanalyzeCurrentRoute());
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