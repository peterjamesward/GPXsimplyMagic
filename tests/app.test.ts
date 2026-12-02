import { describe, expect, it } from "vitest";
import { createAppModel, createAppRuntime, updateApp } from "../src/app";
import { viewApp } from "../src/appView";
import type { Track } from "../src/gpx";
import { defaultSpiralFitParameters } from "../src/trackSpiralFit";
import { analyzeRoute } from "../src/routeAnalysis";
import { getTrackDistanceAtLocation, getTrackLocationAtDistance } from "../src/rideStartPoint";

const track: Track = Object.freeze({
  name: "Test route",
  points: Object.freeze([
    Object.freeze({ latitude: 51, longitude: 0, elevationMeters: 10 }),
    Object.freeze({ latitude: 51, longitude: 0.001, elevationMeters: 15 }),
  ]),
});

const file = Object.assign(new Blob(["<gpx />"]), { name: "route.gpx" }) as File;

const loadTrack = (model = createAppModel()) => {
  const requested = updateApp(model, { type: "OpenTrackRequested", file });
  const requestId = requested.model.trackRequestId;
  return updateApp(requested.model, { type: "TrackParsed", requestId, track, fileName: file.name });
};

describe("Elm-style application state", () => {
  it("keeps route loading and rendering as explicit, latest-request effects", () => {
    const first = updateApp(createAppModel(), { type: "OpenTrackRequested", file });
    const second = updateApp(first.model, { type: "OpenTrackRequested", file });
    const stale = updateApp(second.model, { type: "TrackParsed", requestId: 1, track, fileName: file.name });
    expect(stale.model).toBe(second.model);

    const loaded = updateApp(second.model, { type: "TrackParsed", requestId: 2, track, fileName: file.name });
    expect(loaded.model.track).toBe(track);
    expect(loaded.model.isLoadingTrack).toBe(false);
    expect(loaded.model.totalDistanceMeters).toBeGreaterThan(50);
    expect(loaded.effects[0]).toMatchObject({ type: "RenderTrack", track, requestId: 2 });
  });

  it("ignores route-analysis results from a prior GPX request", () => {
    const loaded = loadTrack();
    const analysis = analyzeRoute(track);
    const stale = updateApp(loaded.model, {
      type: "RouteAnalysisUpdated",
      requestId: loaded.model.trackRequestId - 1,
      analysis,
    });
    const current = updateApp(loaded.model, {
      type: "RouteAnalysisUpdated",
      requestId: loaded.model.trackRequestId,
      analysis,
    });

    expect(stale.model).toBe(loaded.model);
    expect(current.model.routeAnalysis).toBe(analysis);
  });

  it("applies and reverses a recommendation as a section-scoped Elm transition", () => {
    const denseTrack: Track = Object.freeze({
      name: "Dense route",
      points: Object.freeze(Array.from({ length: 120 }, (_value, index) => Object.freeze({
        latitude: 51,
        longitude: index * 0.00005,
        elevationMeters: Math.sin(index / 5),
      }))),
    });
    let model = loadTrack().model;
    model = updateApp(model, {
      type: "TrackParsed",
      requestId: model.trackRequestId,
      track: denseTrack,
      fileName: "dense.gpx",
    }).model;
    const analysis = analyzeRoute(denseTrack);
    model = updateApp(model, { type: "RouteAnalysisUpdated", requestId: model.trackRequestId, analysis }).model;
    const recommendation = analysis.recommendations.find(({ option }) => option === "simplifyByTriangleArea");
    expect(recommendation).toBeDefined();
    if (recommendation === undefined) return;

    const selected = updateApp(model, { type: "AnalysisSectionSelected", sectionId: recommendation.sectionId });
    expect(selected.model.selectedAnalysisSectionId).toBe(recommendation.sectionId);
    model = selected.model;
    const applied = updateApp(model, { type: "AnalysisRecommendationToggled", recommendationId: recommendation.id });
    expect(applied.model.routeSectionCorrections.map(({ id }) => id)).toEqual([recommendation.id]);
    expect(applied.model.routeSectionCorrections[0]?.strengthPercent).toBe(100);
    expect(applied.model.selectedAnalysisSectionId).toBe(recommendation.sectionId);
    expect(applied.model.isTrackSmoothingPending).toBe(true);
    expect(applied.effects[0]).toMatchObject({ type: "ComputeRouteSectionCorrections", corrections: applied.model.routeSectionCorrections });

    const correctionEffect = applied.effects[0];
    expect(correctionEffect?.type).toBe("ComputeRouteSectionCorrections");
    if (correctionEffect?.type !== "ComputeRouteSectionCorrections") return;
    const computed = updateApp(applied.model, {
      type: "RouteSectionCorrectionsComputed",
      requestId: correctionEffect.requestId,
      sourceTrack: correctionEffect.track,
      corrections: correctionEffect.corrections,
      previousCorrections: correctionEffect.previousCorrections,
      track: denseTrack,
    });
    expect(computed.effects[0]).toMatchObject({ type: "RenderRouteSectionCorrections", track: denseTrack });
    const renderEffect = computed.effects[0];
    if (renderEffect?.type !== "RenderRouteSectionCorrections") return;
    const rendered = updateApp(computed.model, {
      type: "RouteSectionCorrectionsRendered",
      requestId: renderEffect.requestId,
      sourceTrack: renderEffect.sourceTrack,
      corrections: renderEffect.corrections,
      track: renderEffect.track,
    });
    expect(rendered.model.isTrackSmoothingPending).toBe(false);

    const removed = updateApp(rendered.model, { type: "AnalysisRecommendationToggled", recommendationId: recommendation.id });
    expect(removed.model.routeSectionCorrections[0]?.strengthPercent).toBe(0);
    expect(removed.model.isTrackSmoothingPending).toBe(true);
    expect(removed.effects[0]).toMatchObject({
      type: "ComputeRouteSectionCorrections",
      corrections: [{ id: recommendation.id, strengthPercent: 0 }],
    });
  });

  it("adjusts a recommendation continuously and leaves a zero-percent correction unchanged", () => {
    const denseTrack: Track = Object.freeze({
      name: "Dense route",
      points: Object.freeze(Array.from({ length: 120 }, (_value, index) => Object.freeze({
        latitude: 51,
        longitude: index * 0.00005,
        elevationMeters: Math.sin(index / 5),
      }))),
    });
    let model = loadTrack().model;
    model = updateApp(model, {
      type: "TrackParsed",
      requestId: model.trackRequestId,
      track: denseTrack,
      fileName: "dense.gpx",
    }).model;
    const analysis = analyzeRoute(denseTrack);
    const recommendation = analysis.recommendations.find(({ option }) => option === "simplifyByTriangleArea");
    expect(recommendation).toBeDefined();
    if (recommendation === undefined) return;
    model = updateApp(model, { type: "RouteAnalysisUpdated", requestId: model.trackRequestId, analysis }).model;

    const started = updateApp(model, {
      type: "AnalysisRecommendationAdjustmentStarted",
      recommendationId: recommendation.id,
    });
    expect(started.model.adjustingRecommendationId).toBe(recommendation.id);
    expect(started.model.routeSectionCorrections.find(({ id }) => id === recommendation.id)?.strengthPercent).toBe(0);
    expect(started.model.playback.isPlaying).toBe(false);

    const adjusted = updateApp(started.model, {
      type: "AnalysisRecommendationStrengthChanged",
      recommendationId: recommendation.id,
      strengthPercent: 43.6,
    });
    expect(adjusted.model.routeSectionCorrections.find(({ id }) => id === recommendation.id)?.strengthPercent).toBe(44);
    expect(adjusted.effects[0]).toMatchObject({ type: "ComputeRouteSectionCorrections" });

    const zero = updateApp(adjusted.model, {
      type: "AnalysisRecommendationStrengthChanged",
      recommendationId: recommendation.id,
      strengthPercent: 0,
    });
    const ended = updateApp(zero.model, {
      type: "AnalysisRecommendationAdjustmentEnded",
      recommendationId: recommendation.id,
    });
    expect(ended.model.adjustingRecommendationId).toBeNull();
    expect(ended.model.routeSectionCorrections.find(({ id }) => id === recommendation.id)?.strengthPercent).toBe(0);
    expect(updateApp(ended.model, {
      type: "AnalysisRecommendationStrengthChanged",
      recommendationId: recommendation.id,
      strengthPercent: 80,
    }).model).toBe(ended.model);
  });

  it("sets the paused Ride start to the beginning of a selected recommendation", () => {
    const denseTrack: Track = Object.freeze({
      name: "Dense route",
      points: Object.freeze(Array.from({ length: 120 }, (_value, index) => Object.freeze({
        latitude: 51,
        longitude: index * 0.00005,
        elevationMeters: Math.sin(index / 5),
      }))),
    });
    let model = updateApp(createAppModel(), {
      type: "TrackParsed",
      requestId: 0,
      track: denseTrack,
      fileName: "dense.gpx",
    }).model;
    const analysis = analyzeRoute(denseTrack);
    const sourceRecommendation = analysis.recommendations.find(({ option }) => option === "simplifyByTriangleArea");
    expect(sourceRecommendation).toBeDefined();
    if (sourceRecommendation === undefined) return;
    const startDistanceMeters = 55;
    const recommendation = Object.freeze({
      ...sourceRecommendation,
      sectionId: "test-recommendation-section",
      sectionStartMeters: startDistanceMeters,
      sectionEndMeters: 120,
    });
    const routeAnalysis = Object.freeze({
      ...analysis,
      recommendations: Object.freeze([recommendation]),
    });
    model = updateApp(model, {
      type: "RouteAnalysisUpdated",
      requestId: model.trackRequestId,
      analysis: routeAnalysis,
    }).model;
    model = updateApp(model, { type: "SelectView", view: "ride" }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;

    const selected = updateApp(model, {
      type: "AnalysisRecommendationSelected",
      recommendationId: recommendation.id,
    });
    const expectedLocation = getTrackLocationAtDistance(denseTrack.points, startDistanceMeters);
    expect(expectedLocation).not.toBeNull();
    if (expectedLocation === null) return;
    const expectedDistance = getTrackDistanceAtLocation(denseTrack.points, expectedLocation, startDistanceMeters);

    expect(selected.model.selectedAnalysisSectionId).toBe(recommendation.sectionId);
    expect(selected.model.temporaryRideStartLocation).toEqual(expectedLocation);
    expect(selected.model.temporaryRideStartDistanceMeters).toBeCloseTo(expectedDistance, 4);
    expect(selected.model.playback.distanceMeters).toBeCloseTo(expectedDistance, 4);
    expect(selected.model.playback.isPlaying).toBe(false);
    expect(selected.model.routeSectionCorrections).toEqual([]);
    expect(selected.effects).toEqual([
      { type: "ResetRideFrameClock" },
      { type: "SetRidePaused", paused: true },
      { type: "SetRideDistance", distanceMeters: selected.model.playback.distanceMeters },
    ]);

    const refreshed = updateApp(selected.model, {
      type: "RouteAnalysisUpdated",
      requestId: selected.model.trackRequestId,
      analysis: Object.freeze({ ...routeAnalysis, recommendations: Object.freeze([]) }),
    });
    expect(refreshed.model.selectedAnalysisRecommendationId).toBeNull();
    expect(refreshed.model.selectedAnalysisSectionId).toBeNull();
  });

  it("pauses on every first activation, including after speed changes and resume", () => {
    let model = loadTrack().model;
    model = updateApp(model, { type: "SelectView", view: "ride" }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(true);

    model = updateApp(model, { type: "RideSpeedChanged", speedKilometersPerHour: 45 }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(false);
    const pausedDistance = model.playback.distanceMeters;
    expect(updateApp(model, { type: "RideFrameElapsed", elapsedSeconds: 1 }).model).toBe(model);

    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(true);
    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(false);
    expect(model.playback.distanceMeters).toBe(pausedDistance);
  });

  it("stores the Ride start and pauses when another view focuses a route point", () => {
    let model = loadTrack().model;
    const startLocation = Object.freeze({ latitude: 51, longitude: 0.0005 });
    const firstFocus = updateApp(model, {
      type: "RideStartPointSelected",
      location: startLocation,
      distanceMeters: 30,
    });
    model = firstFocus.model;

    expect(model.playback.distanceMeters).toBe(30);
    expect(model.playback.isPlaying).toBe(false);
    expect(model.temporaryRideStartLocation).toEqual(startLocation);
    expect(model.temporaryRideStartDistanceMeters).toBe(30);
    expect(firstFocus.effects).toEqual([
      { type: "ResetRideFrameClock" },
      { type: "SetRidePaused", paused: true },
      { type: "SetRideDistance", distanceMeters: 30 },
    ]);

    const modifiedTrack: Track = Object.freeze({
      name: "Modified route",
      points: Object.freeze([
        Object.freeze({ latitude: 51, longitude: 0.0004, elevationMeters: 10 }),
        Object.freeze({ latitude: 51, longitude: 0.002, elevationMeters: 15 }),
      ]),
    });
    const computed = updateApp(model, {
      type: "TrackSmoothingComputed",
      requestId: model.trackRequestId,
      sourceTrack: track,
      options: model.trackSmoothingOptions,
      spiralFitParameters: model.spiralFitParameters,
      track: modifiedTrack,
    });
    const rendered = updateApp(computed.model, {
      type: "TrackSmoothingRendered",
      requestId: model.trackRequestId,
      sourceTrack: track,
      options: model.trackSmoothingOptions,
      spiralFitParameters: model.spiralFitParameters,
      track: modifiedTrack,
    });
    model = rendered.model;
    expect(model.temporaryRideStartLocation).toEqual(startLocation);
    expect(model.temporaryRideStartDistanceMeters).toBeCloseTo(7, 0);

    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(true);
    const focusedWhilePlaying = updateApp(model, {
      type: "RideStartPointSelected",
      location: Object.freeze({ latitude: 51, longitude: 0.0015 }),
      distanceMeters: 12,
    });
    expect(focusedWhilePlaying.model.playback.distanceMeters).toBe(12);
    expect(focusedWhilePlaying.model.playback.isPlaying).toBe(false);
    expect(focusedWhilePlaying.model.temporaryRideStartLocation?.longitude).toBe(0.0015);
    expect(focusedWhilePlaying.effects).toContainEqual({ type: "SetRidePaused", paused: true });
    expect(focusedWhilePlaying.effects).toContainEqual({ type: "SetRideDistance", distanceMeters: 12 });
  });

  it("pauses Ride whenever navigation leaves the Ride view", () => {
    let model = loadTrack().model;
    model = updateApp(model, { type: "SelectView", view: "ride" }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;
    expect(model.playback.isPlaying).toBe(true);

    const switched = updateApp(model, { type: "SelectView", view: "map" });

    expect(switched.model.playback.isPlaying).toBe(false);
    expect(switched.effects).toContainEqual({ type: "SetRidePaused", paused: true });
    expect(switched.effects).toContainEqual({ type: "ResetRideFrameClock" });
    expect(switched.effects).toContainEqual({ type: "ActivateView", view: "map" });
    expect(updateApp(switched.model, { type: "RideFrameElapsed", elapsedSeconds: 1 }).model)
      .toBe(switched.model);
  });

  it("rewinds to the temporary geographic start point and pauses", () => {
    let model = loadTrack().model;
    model = updateApp(model, {
      type: "RideStartPointSelected",
      location: Object.freeze({ latitude: 51, longitude: 0.0005 }),
      distanceMeters: 30,
    }).model;
    expect(model.playback.isPlaying).toBe(false);
    model = updateApp(model, { type: "SelectView", view: "ride" }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;
    model = updateApp(model, { type: "RideFrameElapsed", elapsedSeconds: 2 }).model;
    expect(model.playback.distanceMeters).toBeGreaterThan(30);

    const rewound = updateApp(model, { type: "RideRewindRequested" });

    expect(rewound.model.playback.distanceMeters).toBe(30);
    expect(rewound.model.playback.isPlaying).toBe(false);
    expect(rewound.effects).toEqual([
      { type: "ResetRideFrameClock" },
      { type: "SetRidePaused", paused: true },
      { type: "SetRideDistance", distanceMeters: 30 },
    ]);
  });

  it("recomputes options from the source GPX and ignores stale smoothing results", () => {
    expect(viewApp(createAppModel()).trackSmoothingDisabled).toBe(true);
    const loaded = loadTrack();
    expect(viewApp(loaded.model).trackSmoothingDisabled).toBe(false);
    expect(viewApp(loaded.model).trackSmoothingPending).toBe(false);
    const enabled = updateApp(loaded.model, {
      type: "TrackSmoothingOptionChanged",
      option: "smoothGradient",
      enabled: true,
    });
    expect(viewApp(enabled.model).trackSmoothingPending).toBe(true);
    expect(enabled.effects).toEqual([{
      type: "ComputeTrackSmoothing",
      track,
      requestId: loaded.model.trackRequestId,
      options: { ...loaded.model.trackSmoothingOptions, smoothGradient: true },
      spiralFitParameters: defaultSpiralFitParameters,
    }]);

    const stale = updateApp(enabled.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId - 1,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
      track,
    });
    expect(stale.model).toBe(enabled.model);

    const disabled = updateApp(enabled.model, {
      type: "TrackSmoothingOptionChanged",
      option: "smoothGradient",
      enabled: false,
    });
    const staleOptions = updateApp(disabled.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
      track,
    });
    expect(staleOptions.model).toBe(disabled.model);

    const processedTrack: Track = Object.freeze({
      ...track,
      points: Object.freeze(track.points.map((point) => Object.freeze({ ...point, elevationMeters: 99 }))),
    });
    const applied = updateApp(enabled.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
      track: processedTrack,
    });
    expect(applied.model.processedTrack).toBe(track);
    expect(applied.model.track?.points[0].elevationMeters).toBe(10);
    expect(viewApp(applied.model).trackSmoothingPending).toBe(true);
    expect(applied.effects).toContainEqual({
      type: "RenderSmoothedTrack",
      track: processedTrack,
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
    });
    const rendered = updateApp(applied.model, {
      type: "TrackSmoothingRendered",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
      track: processedTrack,
    });
    expect(rendered.model.processedTrack).toBe(processedTrack);
    expect(viewApp(rendered.model).trackSmoothingPending).toBe(false);
    expect(viewApp(applied.model).trackSmoothingOptions.smoothGradient).toBe(true);
  });

  it("toggles the Route white-road display through app state and renderer effects", () => {
    const initial = createAppModel();
    expect(viewApp(initial).roadSurfaceWhite).toBe(false);

    const enabled = updateApp(initial, { type: "SetRoadSurfaceWhite", white: true });
    expect(enabled.model.roadSurfaceWhite).toBe(true);
    expect(viewApp(enabled.model).roadSurfaceWhite).toBe(true);
    expect(enabled.effects).toEqual([{ type: "SetRoadSurfaceWhite", white: true }]);

    const unchanged = updateApp(enabled.model, { type: "SetRoadSurfaceWhite", white: true });
    expect(unchanged.model).toBe(enabled.model);
    expect(unchanged.effects).toEqual([]);

    const loaded = updateApp(enabled.model, {
      type: "TrackParsed",
      requestId: enabled.model.trackRequestId,
      track,
      fileName: file.name,
    });
    expect(viewApp(loaded.model).roadSurfaceWhite).toBe(true);
  });

  it("dispatches triangle-area simplification as a smoothing option", () => {
    const loaded = loadTrack();
    const enabled = updateApp(loaded.model, {
      type: "TrackSmoothingOptionChanged",
      option: "simplifyByTriangleArea",
      enabled: true,
    });

    expect(enabled.model.trackSmoothingOptions.simplifyByTriangleArea).toBe(true);
    expect(enabled.effects).toEqual([{
      type: "ComputeTrackSmoothing",
      track,
      requestId: loaded.model.trackRequestId,
      options: { ...loaded.model.trackSmoothingOptions, simplifyByTriangleArea: true },
      spiralFitParameters: defaultSpiralFitParameters,
    }]);
  });

  it("dispatches minimum point spacing as a smoothing option", () => {
    const loaded = loadTrack();
    const enabled = updateApp(loaded.model, {
      type: "TrackSmoothingOptionChanged",
      option: "minimumPointSpacing",
      enabled: true,
    });

    expect(enabled.model.trackSmoothingOptions.minimumPointSpacing).toBe(true);
    expect(enabled.effects).toEqual([{
      type: "ComputeTrackSmoothing",
      track,
      requestId: loaded.model.trackRequestId,
      options: { ...loaded.model.trackSmoothingOptions, minimumPointSpacing: true },
      spiralFitParameters: defaultSpiralFitParameters,
    }]);
  });

  it("keeps spiral parameters editable only before fitting and rolls back an infeasible fit", () => {
    const loaded = loadTrack();
    const changed = updateApp(loaded.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "maximumTranslationMeters",
      value: 100,
    });
    expect(changed.model.spiralFitParameters.maximumTranslationMeters).toBe(20);
    expect(changed.effects).toEqual([]);

    const enabled = updateApp(changed.model, {
      type: "TrackSmoothingOptionChanged",
      option: "fitStraightsAndSpirals",
      enabled: true,
    });
    expect(enabled.effects).toContainEqual(expect.objectContaining({
      type: "ComputeTrackSmoothing",
      spiralFitParameters: changed.model.spiralFitParameters,
    }));
    expect(updateApp(enabled.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "minimumRadiusMeters",
      value: 10,
    }).model).toBe(enabled.model);

    const failureMessage = "The selected radius does not fit within the translation limit.";
    const failed = updateApp(enabled.model, {
      type: "TrackSmoothingFailed",
      requestId: enabled.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      spiralFitParameters: enabled.model.spiralFitParameters,
      failedOption: "fitStraightsAndSpirals",
      message: failureMessage,
    });
    expect(failed.model.trackSmoothingOptions.fitStraightsAndSpirals).toBe(false);
    expect(failed.model.trackSmoothingError).toBe(failureMessage);
    expect(viewApp(failed.model).statusIsError).toBe(true);
    expect(failed.model.isTrackSmoothingPending).toBe(false);
  });

  it("exposes the original route's anomaly count for the option help popup", () => {
    const anomalousTrack: Track = Object.freeze({
      name: "Anomalous route",
      points: Object.freeze([
        Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 10 }),
        Object.freeze({ latitude: 0, longitude: 0.0001, elevationMeters: 20 }),
        Object.freeze({ latitude: 0, longitude: 0, elevationMeters: 30 }),
        Object.freeze({ latitude: 0.0001, longitude: -0.0001, elevationMeters: 40 }),
      ]),
    });
    const requested = updateApp(createAppModel(), { type: "OpenTrackRequested", file });
    const loaded = updateApp(requested.model, {
      type: "TrackParsed",
      requestId: requested.model.trackRequestId,
      track: anomalousTrack,
      fileName: file.name,
    });

    expect(viewApp(loaded.model).anomalousPointCount).toBe(1);
  });

  it("downloads the processed route with its original filename only when updates are complete", () => {
    const loaded = loadTrack().model;
    const processedTrack: Track = Object.freeze({ ...track, name: "Smoothed route" });
    const ready = Object.freeze({ ...loaded, processedTrack });

    expect(viewApp(createAppModel()).downloadDisabled).toBe(true);
    expect(updateApp(Object.freeze({ ...ready, isTrackSmoothingPending: true }), {
      type: "DownloadTrackRequested",
    }).effects).toEqual([]);
    expect(updateApp(ready, { type: "DownloadTrackRequested" }).effects).toEqual([{
      type: "DownloadTrack",
      track: processedTrack,
      sourceFileName: file.name,
    }]);
    expect(viewApp(ready).downloadDisabled).toBe(false);
  });

  it("routes each Ride button click through one app dispatch", () => {
    const runtime = createAppRuntime(loadTrack().model, () => {}, () => {});
    const button = new EventTarget();
    const speedControl = new EventTarget();
    let selectedSpeed = 45;
    button.addEventListener("click", () => runtime.dispatch({ type: "RideActionActivated" }));
    speedControl.addEventListener("change", () => runtime.dispatch({
      type: "RideSpeedChanged",
      speedKilometersPerHour: selectedSpeed,
    }));

    button.dispatchEvent(new Event("click"));
    speedControl.dispatchEvent(new Event("change"));
    button.dispatchEvent(new Event("click"));
    expect(runtime.getModel().playback.isPlaying).toBe(false);
    expect(runtime.getModel().playback.speedKilometersPerHour).toBe(45);

    button.dispatchEvent(new Event("click"));
    button.dispatchEvent(new Event("click"));
    expect(runtime.getModel().playback.isPlaying).toBe(false);
  });

  it("derives all visible control values from the same model", () => {
    let model = loadTrack().model;
    model = updateApp(model, { type: "SelectView", view: "ride" }).model;
    model = updateApp(model, { type: "RideSpeedChanged", speedKilometersPerHour: 35 }).model;
    model = updateApp(model, { type: "RideActionActivated" }).model;
    const view = viewApp(model);

    expect(view.activeView).toBe("ride");
    expect(view.rideControlsHidden).toBe(false);
    expect(view.ride.isDisabled).toBe(false);
    expect(view.ride.buttonLabel).toBe("Pause ride");
    expect(view.ride.speedKilometersPerHour).toBe(35);
    expect(view.ride.isPressed).toBe(true);
  });

  it("renders and runs each message transition through one application loop", () => {
    const renderedViews: string[] = [];
    const effects: string[] = [];
    const runtime = createAppRuntime(
      createAppModel(),
      (model) => renderedViews.push(viewApp(model).activeView),
      (effect) => effects.push(effect.type),
    );
    const button = new EventTarget();
    button.addEventListener("click", () => runtime.dispatch({ type: "SelectView", view: "map" }));

    button.dispatchEvent(new Event("click"));

    expect(runtime.getModel().activeView).toBe("map");
    expect(renderedViews).toEqual(["route", "map"]);
    expect(effects).toEqual(["ActivateView", "UpdateTerrainForZoom"]);
  });

  it("passes the dispatched message to renderers so frame updates can stay lightweight", () => {
    const model = loadTrack().model;
    const renderedMessages: Array<string | undefined> = [];
    const runtime = createAppRuntime(
      model,
      (_model, message) => renderedMessages.push(message?.type),
      () => {},
    );

    runtime.dispatch({ type: "SelectView", view: "ride" });
    runtime.dispatch({ type: "RideActionActivated" });
    runtime.dispatch({ type: "RideFrameElapsed", elapsedSeconds: 0.1 });

    expect(renderedMessages).toEqual([undefined, "SelectView", "RideActionActivated", "RideFrameElapsed"]);
  });
});