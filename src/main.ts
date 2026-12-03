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
import { renderRideControls } from "./appDom";
import { viewApp } from "./appView";
import type { RideSceneRenderer } from "./rideRenderer";
import { automaticTrackSmoothingOptions, smoothTrack } from "./trackSmoothing";
import { SpiralFitError } from "./trackSpiralFit";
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
const routeComparisonLegend = document.querySelector<HTMLElement>("#route-comparison-legend");
const routeComparisonCurrent = document.querySelector<HTMLElement>("#route-comparison-current");
const routeComparisonProposed = document.querySelector<HTMLElement>("#route-comparison-proposed");
const downloadTrackButton = document.querySelector<HTMLButtonElement>("#download-track");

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
  routeComparisonLegend === null ||
  routeComparisonCurrent === null ||
  routeComparisonProposed === null ||
  downloadTrackButton === null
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
  terrainControl.hidden = view.terrainControlHidden;
  roadSurfaceControl.hidden = view.terrainControlHidden;
  rideControls.hidden = view.rideControlsHidden;
  viewerRouteTitle.textContent = view.routeTitle;
  emptyState.hidden = view.emptyStateHidden;
  viewer.classList.toggle("is-dragging", view.isDraggingFile);
  terrainVisibilityToggle.checked = view.terrainVisible;
  whiteRoadSurfaceToggle.checked = view.roadSurfaceWhite;
  applyProposedChangesButton.disabled = view.applyProposedChangesDisabled;
  applyProposedChangesButton.textContent = view.applyProposedChangesLabel;
  applyProposedChangesButton.setAttribute("aria-label", view.applyProposedChangesLabel);
  downloadTrackButton.disabled = view.downloadDisabled;
  trackSmoothingLoading.hidden = !view.trackSmoothingPending;
  trackSmoothingStatus.classList.toggle("is-loading", view.trackSmoothingPending);
  trackSmoothingStatus.classList.toggle("is-error", view.statusIsError || view.trackSmoothingError !== null);
  trackSmoothingStatus.setAttribute("aria-busy", String(view.trackSmoothingPending));
  if (view.trackSmoothingError !== null) {
    trackSmoothingStatus.textContent = `Some corrections could not be proposed: ${view.trackSmoothingError}`;
  } else if (view.trackSmoothingPending) {
    trackSmoothingStatus.textContent = view.statusMessage.startsWith("Applying the proposed route")
      ? "Applying the proposed route across all views…"
      : "Preparing a proposal with available road and elevation data…";
  } else if (view.statusIsError) {
    trackSmoothingStatus.textContent = view.statusMessage;
  } else if (view.trackSmoothingDisabled) {
    trackSmoothingStatus.textContent = "Open a GPX route to prepare a correction proposal.";
  } else if (view.routeComparisonApplied) {
    trackSmoothingStatus.textContent = "Proposal applied; the loaded route remains visible for comparison.";
  } else if (!view.showRouteComparisonLegend) {
    trackSmoothingStatus.textContent = "No correction proposal is available.";
  } else if (view.applyProposedChangesDisabled) {
    trackSmoothingStatus.textContent = "The available heuristics suggest no changes to this route.";
  } else {
    trackSmoothingStatus.textContent = "Compare the loaded route with the proposed preview, then apply it.";
  }
  routeComparisonLegend.hidden = !view.showRouteComparisonLegend;
  routeComparisonLegend.classList.toggle("is-applied", view.routeComparisonApplied);
  routeComparisonCurrent.textContent = view.routeComparisonApplied ? "Applied proposal" : "Loaded GPX";
  routeComparisonProposed.textContent = view.routeComparisonApplied ? "Loaded baseline" : "Proposed preview";
  routeComparisonCurrent.classList.toggle("route-comparison-loaded", !view.routeComparisonApplied);
  routeComparisonCurrent.classList.toggle("route-comparison-preview", view.routeComparisonApplied);
  routeComparisonProposed.classList.toggle("route-comparison-loaded", view.routeComparisonApplied);
  routeComparisonProposed.classList.toggle("route-comparison-baseline", view.routeComparisonApplied);
  renderRideControls(rideControlElements, view.ride);
  statusMessage.textContent = view.statusMessage;
  statusMessage.classList.toggle("is-error", view.statusIsError);
  engineError.hidden = view.viewerError === null;
  engineError.textContent = view.viewerError ?? "";
  synchronizeRideFrameLoop();
};

let runAppEffect = (_effect: AppEffect, _dispatch: (message: AppMessage) => void): void => {};
const app = createAppRuntime(
  createAppModel(terrainVisibilityToggle.checked, automaticTrackSmoothingOptions),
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
    let renderSmoothedTrack = (_track: Track): void => {};
    let renderTrackPreview = (_track: Track): void => {};
    let loadFullRouteDem = (): void => {};
    let smoothingComputeTimer: number | null = null;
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
            const currentModel = model();
            const comparisonTrack = currentModel.proposedTrackApplied ? currentModel.track : currentModel.proposedTrack;
            const comparisonGeometry = comparisonTrack === null || activeGeometry === null
              ? null
              : createTrackMeshData(comparisonTrack.points, activeGeometry.projection);
            rideRenderer.setRouteOverlay(comparisonGeometry, currentModel.proposedTrackApplied ? "#c1cbc7" : "#ffd166");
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

    const renderTrack = (track: Track): void => {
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
      elevationSource.textContent = "Elevation: loading";
      const refreshSmoothingWhenReady = (): void => {
        const options = model().trackSmoothingOptions;
        if ((!options.alignToRoads || roadSmoothingDataReady) &&
          (!options.useDemElevations || demSmoothingDataReady)) {
          dispatch({ type: "RefreshTrackSmoothing" });
        }
      };
      const setDisplayedTrack = (displayTrack: Track, fitCamera: boolean, comparisonTrack: Track | null = null): void => {
        geometry = createTrackMeshData(displayTrack.points, baseGeometry.projection);
        const comparisonGeometry = comparisonTrack === null
          ? null
          : createTrackMeshData(comparisonTrack.points, geometry.projection);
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
        rideRenderer?.setRouteOverlay(comparisonGeometry, "#c1cbc7");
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
      renderTrackPreview = (proposedTrack): void => {
        const isChanged = proposedTrack !== track;
        const proposedGeometry = isChanged
          ? createTrackMeshData(proposedTrack.points, baseGeometry.projection)
          : null;
        routeRenderer.setRouteOverlay(proposedGeometry, "#ffd166");
        mapController?.setRouteComparison(isChanged ? proposedTrack.points : null, "#ffd166");
        profileView?.setRouteComparison(proposedGeometry?.routePoints ?? null, "#ffd166");
        rideRenderer?.setRouteOverlay(proposedGeometry, "#ffd166");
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
          if (requestId !== terrainRequestId) return;
          fullRouteDemLoadPending = false;
          fullRouteDemLoadAttempted = true;
          demSmoothingDataReady = true;
          bestTerrainDem = retainBestTerrainElevation(bestTerrainDem, terrainDem);
          elevationSource.textContent = `Elevation: ${getTerrainElevationSourceLabel(bestTerrainDem)}`;
          renderLandscape(
            bestTerrainDem,
            activeTerrainFeatures,
            getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
            true,
          );
          refreshSmoothingWhenReady();
        }).catch(() => {
          if (requestId !== terrainRequestId) return;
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
            renderLandscape(
              bestTerrainDem,
              activeTerrainFeatures,
              getGridSizeAtZoom(currentTerrainView()?.zoom ?? terrainDem.zoom),
              true,
            );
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
          roadSmoothingDataReady = true;
          renderLandscape(
            bestTerrainDem,
            features,
            getGridSizeAtZoom(currentTerrainView()?.zoom ?? initialMapZoom),
            true,
          );
          refreshSmoothingWhenReady();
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
              if (effect.options.useDemElevations && !demSmoothingDataReady) {
                loadFullRouteDem();
                return;
              }
              if (effect.options.alignToRoads && !roadSmoothingDataReady) return;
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
        case "RenderTrackPreview":
          if (
            model().trackRequestId !== effect.requestId ||
            model().track !== effect.sourceTrack ||
            model().trackSmoothingOptions !== effect.options ||
            model().spiralFitParameters !== effect.spiralFitParameters ||
            model().proposedTrackApplied
          ) break;
          try {
            renderTrackPreview(effect.track);
            send({
              type: "TrackPreviewRendered",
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
              message: error instanceof Error ? error.message : "Unable to render the route proposal.",
            });
          }
          break;
        case "RenderSmoothedTrack":
          if (
            model().trackRequestId !== effect.requestId ||
            model().track !== effect.sourceTrack ||
            model().proposedTrack !== effect.track ||
            !model().isTrackSmoothingPending || model().proposedTrackApplied
          ) break;
          try {
            renderSmoothedTrack(effect.track);
            send({
              type: "TrackSmoothingApplied",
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
    applyProposedChangesButton.addEventListener("click", () => dispatch({ type: "ApplyProposedChanges" }));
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