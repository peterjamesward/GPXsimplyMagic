import { describe, expect, it } from "vitest";
import { createAppModel, createAppRuntime, updateApp } from "../src/app";
import { viewApp } from "../src/appView";
import type { Track } from "../src/gpx";
import { defaultTrackSmoothingOptions, type TrackProposalStage } from "../src/trackSmoothing";

const track: Track = Object.freeze({
  name: "Test route",
  points: Object.freeze([
    Object.freeze({ latitude: 51, longitude: 0, elevationMeters: 10 }),
    Object.freeze({ latitude: 51, longitude: 0.001, elevationMeters: 15 }),
  ]),
});

const file = Object.assign(new Blob(["<gpx />"]), { name: "route.gpx" }) as File;

const stagesFor = (output: Track): readonly TrackProposalStage[] => Object.freeze([
  Object.freeze({ id: "preparation" as const, label: "Input cleanup", track, summary: "Prepared input." }),
  Object.freeze({ id: "passages" as const, label: "Passage guides", track, summary: "Passages analyzed." }),
  Object.freeze({ id: "spirals" as const, label: "Euler fit + sampling", track: output, summary: "Route fitted." }),
  Object.freeze({ id: "output" as const, label: "Elevation + output", track: output, summary: "Final output." }),
]);

const loadTrack = (model = createAppModel()) => {
  const requested = updateApp(model, { type: "OpenTrackRequested", file });
  const requestId = requested.model.trackRequestId;
  return updateApp(requested.model, { type: "TrackParsed", requestId, track, fileName: file.name });
};

describe("Elm-style application state", () => {
  it("always prepares the automatic route proposal as a preview", () => {
    const requested = updateApp(createAppModel(true, defaultTrackSmoothingOptions), {
      type: "OpenTrackRequested",
      file,
    });
    const loaded = updateApp(requested.model, {
      type: "TrackParsed",
      requestId: requested.model.trackRequestId,
      track,
      fileName: file.name,
    });
    expect(loaded.model.trackSmoothingOptions).toEqual(defaultTrackSmoothingOptions);
    expect(loaded.model.processedTrack).toBe(track);
    expect(loaded.model.isTrackSmoothingPending).toBe(true);
    expect(loaded.effects).toContainEqual(expect.objectContaining({ type: "ComputeTrackSmoothing" }));

    const proposal: Track = Object.freeze({ ...track, name: "Proposed route" });
    const computed = updateApp(loaded.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: defaultTrackSmoothingOptions,
      track: proposal,
      stages: stagesFor(proposal),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([1250]),
    });
    expect(computed.model.processedTrack).toBe(track);
    expect(computed.effects).toContainEqual(expect.objectContaining({ type: "RenderTrackPreview", track: proposal }));

    const previewed = updateApp(computed.model, {
      type: "TrackPreviewRendered",
      requestId: loaded.model.trackRequestId,
      previewRequestId: computed.model.previewRequestId,
      sourceTrack: track,
      options: defaultTrackSmoothingOptions,
      track: proposal,
    });
    expect(previewed.model.proposedTrack).toBe(proposal);
    expect(previewed.model.processedTrack).toBe(track);
    expect(viewApp(previewed.model).applyProposedChangesDisabled).toBe(false);

    const applied = updateApp(previewed.model, { type: "ApplyProposedChanges" });
    expect(applied.model.processedTrack).toBe(track);
    expect(applied.model.proposedTrackApplied).toBe(false);
    const rendered = updateApp(applied.model, {
      type: "TrackSmoothingApplied",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: defaultTrackSmoothingOptions,
      strengthPercent: 100,
      track: proposal,
    });
    expect(rendered.model.processedTrack).toBe(proposal);
    expect(rendered.model.proposedTrackApplied).toBe(true);
    expect(applied.model.processedTrack).toBe(track);
    expect(applied.effects).toContainEqual(expect.objectContaining({ type: "RenderSmoothedTrack", track: proposal }));
    expect(viewApp(rendered.model).applyProposedChangesLabel).toBe("Revert to original GPX");
    expect(viewApp(rendered.model).applyProposedChangesDisabled).toBe(false);

    const reverting = updateApp(rendered.model, { type: "RevertAppliedChanges" });
    expect(reverting.model.processedTrack).toBe(proposal);
    expect(reverting.model.isTrackSmoothingPending).toBe(true);
    expect(reverting.effects).toContainEqual(expect.objectContaining({
      type: "RenderRevertedTrack",
      sourceTrack: track,
      proposalTrack: proposal,
    }));
    const reverted = updateApp(reverting.model, {
      type: "TrackReverted",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      proposalTrack: proposal,
      options: defaultTrackSmoothingOptions,
    });
    expect(reverted.model.processedTrack).toBe(track);
    expect(reverted.model.proposedTrackApplied).toBe(false);
    expect(reverted.model.isTrackSmoothingPending).toBe(false);
    expect(viewApp(reverted.model).applyProposedChangesLabel).toBe("Apply 100% correction");
    expect(viewApp(reverted.model).downloadDisabled).toBe(true);
  });

  it("inspects intermediate stages without changing the route used by Apply", () => {
    const loaded = loadTrack().model;
    const optimizedTrack: Track = Object.freeze({
      name: "Optimized route",
      points: Object.freeze(track.points.map((point) => Object.freeze({
        ...point,
        latitude: point.latitude + 0.0001,
      }))),
    });
    const stages = stagesFor(optimizedTrack);
    const computed = updateApp(loaded, {
      type: "TrackSmoothingComputed",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: optimizedTrack,
      stages,
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });
    const ready = updateApp(computed.model, {
      type: "TrackPreviewRendered",
      requestId: loaded.trackRequestId,
      previewRequestId: computed.model.previewRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: computed.model.previewTrack!,
    }).model;
    const selected = updateApp(ready, { type: "PipelineStageSelected", stageId: "passages" });

    expect(selected.model.selectedPipelineStageId).toBe("passages");
    expect(selected.model.previewTrack).toBe(ready.previewTrack);
    expect(selected.effects).toContainEqual(expect.objectContaining({
      type: "RenderPipelineStagePreview",
      track,
      stageId: "passages",
    }));
    expect(viewApp(selected.model).pipelineStages.find(({ id }) => id === "passages")?.summary)
      .toBe("Passages analyzed.");

    const applied = updateApp(selected.model, { type: "ApplyProposedChanges" });
    expect(applied.effects).toContainEqual(expect.objectContaining({
      type: "RenderSmoothedTrack",
      track: ready.previewTrack,
    }));
  });

  it("recalculates the proposal when optional road snapping is toggled", () => {
    const loaded = loadTrack().model;
    expect(defaultTrackSmoothingOptions.alignToRoads).toBe(false);

    const enabled = updateApp(loaded, {
      type: "TrackSmoothingOptionChanged",
      option: "alignToRoads",
      enabled: true,
    });

    expect(enabled.model.trackSmoothingOptions.alignToRoads).toBe(true);
    expect(enabled.model.proposedTrack).toBeNull();
    expect(enabled.effects).toContainEqual(expect.objectContaining({
      type: "ComputeTrackSmoothing",
      options: expect.objectContaining({ alignToRoads: true }),
    }));
  });

  it("defaults lane alignment to the detected country side and recomputes manual choices", () => {
    const loaded = loadTrack().model;
    expect(loaded.trackSmoothingOptions.laneAlignment).toBe("country");
    expect(viewApp(loaded).laneAlignment).toBeNull();

    const countryKnown = updateApp(loaded, { type: "RouteDrivingSideDetected", drivingSide: "left" });
    expect(viewApp(countryKnown.model).laneAlignment).toBe("left");
    expect(viewApp(countryKnown.model).laneAlignmentDescription).toContain("left-hand traffic");

    const manual = updateApp(countryKnown.model, { type: "TrackLaneAlignmentChanged", alignment: "right" });
    expect(manual.model.trackSmoothingOptions.laneAlignment).toBe("right");
    expect(viewApp(manual.model).laneAlignment).toBe("right");
    expect(viewApp(manual.model).laneAlignmentDescription).toContain("Manual lane alignment");
    expect(manual.effects).toContainEqual(expect.objectContaining({
      type: "ComputeTrackSmoothing",
      options: expect.objectContaining({ laneAlignment: "right" }),
    }));

    const nextRouteRequested = updateApp(manual.model, { type: "OpenTrackRequested", file });
    const nextRoute = updateApp(nextRouteRequested.model, {
      type: "TrackParsed",
      requestId: nextRouteRequested.model.trackRequestId,
      track,
      fileName: file.name,
    });
    expect(nextRoute.model.trackSmoothingOptions.laneAlignment).toBe("country");
    expect(nextRoute.model.countryDrivingSide).toBeNull();
  });

  it("applies the selected blend, previews later strength changes, and treats zero percent as revert", () => {
    const loaded = loadTrack().model;
    const optimizedTrack: Track = Object.freeze({
      name: "Optimized route",
      points: Object.freeze([
        Object.freeze({ latitude: 51.0002, longitude: 0, elevationMeters: 20 }),
        Object.freeze({ latitude: 51.0002, longitude: 0.001, elevationMeters: 25 }),
      ]),
    });
    const computed = updateApp(loaded, {
      type: "TrackSmoothingComputed",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: optimizedTrack,
      stages: stagesFor(optimizedTrack),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });
    const ready = updateApp(computed.model, {
      type: "TrackPreviewRendered",
      requestId: loaded.trackRequestId,
      previewRequestId: computed.model.previewRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: computed.model.previewTrack!,
    }).model;

    const selected = updateApp(ready, { type: "CorrectionStrengthChanged", strengthPercent: 40 });
    const fortyPercentTrack = selected.model.previewTrack;
    expect(fortyPercentTrack).not.toBe(track);
    expect(fortyPercentTrack).not.toBe(optimizedTrack);
    expect(selected.effects).toContainEqual(expect.objectContaining({
      type: "RenderTrackPreview",
      track: fortyPercentTrack,
      strengthPercent: 40,
    }));
    expect(selected.model.processedTrack).toBe(track);
    expect(viewApp(selected.model).applyProposedChangesLabel).toBe("Apply 40% correction");
    expect(viewApp(selected.model).applyProposedChangesDisabled).toBe(false);

    const applyingForty = updateApp(selected.model, { type: "ApplyProposedChanges" });
    expect(applyingForty.effects).toContainEqual(expect.objectContaining({
      type: "RenderSmoothedTrack",
      track: fortyPercentTrack,
      strengthPercent: 40,
    }));
    const appliedForty = updateApp(applyingForty.model, {
      type: "TrackSmoothingApplied",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      strengthPercent: 40,
      track: fortyPercentTrack!,
    }).model;
    expect(appliedForty.processedTrack).toBe(fortyPercentTrack);
    expect(appliedForty.appliedCorrectionStrengthPercent).toBe(40);

    const selectedSixty = updateApp(appliedForty, { type: "CorrectionStrengthChanged", strengthPercent: 60 });
    expect(selectedSixty.model.processedTrack).toBe(fortyPercentTrack);
    expect(selectedSixty.model.previewTrack).not.toBe(fortyPercentTrack);
    expect(viewApp(selectedSixty.model).applyProposedChangesLabel).toBe("Apply 60% correction");
    expect(viewApp(selectedSixty.model).applyProposedChangesDisabled).toBe(false);

    const selectedZero = updateApp(selectedSixty.model, { type: "CorrectionStrengthChanged", strengthPercent: 0 });
    expect(selectedZero.model.previewTrack).toBe(track);
    expect(viewApp(selectedZero.model).applyProposedChangesLabel).toBe("Revert to original GPX");
    const reverted = updateApp(selectedZero.model, { type: "ApplyProposedChanges" });
    expect(reverted.effects).toContainEqual(expect.objectContaining({ type: "RenderRevertedTrack", previewTrack: track }));
    const restored = updateApp(reverted.model, {
      type: "TrackReverted",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      proposalTrack: optimizedTrack,
      options: loaded.trackSmoothingOptions,
    });
    expect(restored.model.processedTrack).toBe(track);
    expect(restored.model.proposedTrackApplied).toBe(false);
    expect(viewApp(restored.model).applyProposedChangesDisabled).toBe(true);
  });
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
      track: modifiedTrack,
      stages: stagesFor(modifiedTrack),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });
    const rendered = updateApp(computed.model, {
      type: "TrackPreviewRendered",
      requestId: model.trackRequestId,
      previewRequestId: computed.model.previewRequestId,
      sourceTrack: track,
      options: model.trackSmoothingOptions,
      track: modifiedTrack,
    });
    expect(rendered.model.processedTrack).toBe(track);
    expect(rendered.model.proposedTrack).toBe(modifiedTrack);
    const apply = updateApp(rendered.model, { type: "ApplyProposedChanges" });
    model = updateApp(apply.model, {
      type: "TrackSmoothingApplied",
      requestId: model.trackRequestId,
      sourceTrack: track,
      options: model.trackSmoothingOptions,
      strengthPercent: 100,
      track: modifiedTrack,
    }).model;
    expect(model.processedTrack).toBe(modifiedTrack);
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
    expect(viewApp(loaded.model).trackSmoothingPending).toBe(true);
    const enabled = updateApp(loaded.model, { type: "TrackElevationSourceChanged", source: "lidar" });
    expect(viewApp(enabled.model).trackSmoothingPending).toBe(true);
    expect(enabled.effects).toEqual([
      { type: "RenderTrackBaseline", track, requestId: loaded.model.trackRequestId },
      {
        type: "ComputeTrackSmoothing",
        track,
        requestId: loaded.model.trackRequestId,
        options: { ...defaultTrackSmoothingOptions, elevationSource: "lidar" },
      },
    ]);

    const stale = updateApp(enabled.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId - 1,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      track,
      stages: stagesFor(track),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });
    expect(stale.model).toBe(enabled.model);

    const disabled = updateApp(enabled.model, { type: "TrackElevationSourceChanged", source: "gpx" });
    const staleOptions = updateApp(disabled.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      track,
      stages: stagesFor(track),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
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
      track: processedTrack,
      stages: stagesFor(processedTrack),
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([1250]),
    });
    expect(applied.model.processedTrack).toBe(track);
    expect(applied.model.track?.points[0].elevationMeters).toBe(10);
    expect(viewApp(applied.model).trackSmoothingPending).toBe(true);
    expect(applied.effects).toContainEqual({
      type: "RenderTrackPreview",
      track: processedTrack,
      requestId: loaded.model.trackRequestId,
      previewRequestId: applied.model.previewRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      strengthPercent: 100,
    });
    const rendered = updateApp(applied.model, {
      type: "TrackPreviewRendered",
      requestId: loaded.model.trackRequestId,
      previewRequestId: applied.model.previewRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      track: processedTrack,
    });
    expect(rendered.model.processedTrack).toBe(track);
    expect(rendered.model.proposedTrack).toBe(processedTrack);
    expect(viewApp(rendered.model).trackSmoothingPending).toBe(false);
    const confirmed = updateApp(rendered.model, { type: "ApplyProposedChanges" });
    expect(confirmed.effects).toContainEqual(expect.objectContaining({ type: "RenderSmoothedTrack", track: processedTrack }));
    const completed = updateApp(confirmed.model, {
      type: "TrackSmoothingApplied",
      requestId: loaded.model.trackRequestId,
      sourceTrack: track,
      options: enabled.model.trackSmoothingOptions,
      strengthPercent: 100,
      track: processedTrack,
    });
    expect(completed.model.processedTrack).toBe(processedTrack);
    expect(completed.model.proposedTrackApplied).toBe(true);
    expect(viewApp(applied.model).elevationSource).toBe("lidar");
  });

  it("clamps exposed processing parameters and recomputes from the source GPX", () => {
    const loaded = loadTrack().model;
    const changed = updateApp(loaded, {
      type: "TrackSmoothingParameterChanged",
      parameter: "cleanupRemovalPercent",
      value: 25,
    });

    expect(changed.model.trackSmoothingOptions.cleanupRemovalPercent).toBe(20);
    expect(changed.model.processedTrack).toBe(track);
    expect(changed.effects).toContainEqual(expect.objectContaining({ type: "ComputeTrackSmoothing", track }));

    const tolerance = updateApp(changed.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "spiralFitToleranceMeters",
      value: 0.1234,
    });
    expect(tolerance.model.trackSmoothingOptions.spiralFitToleranceMeters).toBe(0.12);
    expect(viewApp(tolerance.model).spiralFitToleranceMeters).toBe(0.12);

    const minimumTolerance = updateApp(tolerance.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "spiralFitToleranceMeters",
      value: 0.01,
    });
    expect(minimumTolerance.model.trackSmoothingOptions.spiralFitToleranceMeters).toBe(0.1);

    const maximumTolerance = updateApp(tolerance.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "spiralFitToleranceMeters",
      value: 12,
    });
    expect(maximumTolerance.model.trackSmoothingOptions.spiralFitToleranceMeters).toBe(10);

    const curvatureSmoothing = updateApp(maximumTolerance.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "curvatureSmoothingDistanceMeters",
      value: 30.34,
    });
    expect(curvatureSmoothing.model.trackSmoothingOptions.curvatureSmoothingDistanceMeters).toBe(30);
    expect(viewApp(curvatureSmoothing.model).curvatureSmoothingDistanceMeters).toBe(30);
    expect(curvatureSmoothing.effects).toContainEqual(expect.objectContaining({
      type: "ComputeTrackSmoothing",
      options: expect.objectContaining({ curvatureSmoothingDistanceMeters: 30 }),
    }));

    const minimumCurvatureSmoothing = updateApp(curvatureSmoothing.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "curvatureSmoothingDistanceMeters",
      value: 0.5,
    });
    expect(minimumCurvatureSmoothing.model.trackSmoothingOptions.curvatureSmoothingDistanceMeters).toBe(2);
  });

  it("keeps the active stage selected and previews it after its parameters recompute", () => {
    const loaded = loadTrack().model;
    const optimizedTrack: Track = Object.freeze({ ...track, name: "Optimized route" });
    const stages = stagesFor(optimizedTrack);
    const computed = updateApp(loaded, {
      type: "TrackSmoothingComputed",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: optimizedTrack,
      stages,
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });
    const ready = updateApp(computed.model, {
      type: "TrackPreviewRendered",
      requestId: loaded.trackRequestId,
      previewRequestId: computed.model.previewRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: computed.model.previewTrack!,
    }).model;
    const selected = updateApp(ready, { type: "PipelineStageSelected", stageId: "preparation" }).model;
    const changed = updateApp(selected, {
      type: "TrackSmoothingParameterChanged",
      parameter: "cleanupRemovalPercent",
      value: 10,
    });

    expect(changed.model.selectedPipelineStageId).toBe("preparation");
    const refreshedStages = stagesFor(optimizedTrack);
    const refreshed = updateApp(changed.model, {
      type: "TrackSmoothingComputed",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: changed.model.trackSmoothingOptions,
      track: optimizedTrack,
      stages: refreshedStages,
      reversalAnalysisAvailable: false,
      reversalDistancesMeters: Object.freeze([]),
    });

    expect(refreshed.effects).toContainEqual(expect.objectContaining({
      type: "RenderPipelineStagePreview",
      stageId: "preparation",
      track: refreshedStages[0].track,
    }));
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

  it("opens and closes the route-options panel from app state", () => {
    const model = createAppModel();
    expect(viewApp(model).controlsPanelOpen).toBe(true);
    const closed = updateApp(model, { type: "SetControlsPanelOpen", open: false });
    expect(viewApp(closed.model).controlsPanelOpen).toBe(false);
    expect(updateApp(closed.model, { type: "SetControlsPanelOpen", open: false }).model).toBe(closed.model);
    expect(viewApp(updateApp(closed.model, { type: "SetControlsPanelOpen", open: true }).model).controlsPanelOpen).toBe(true);
  });

  it("stores the detected mapped-road reversal distances", () => {
    const loaded = loadTrack().model;
    const reversals = Object.freeze([1250, 3400]);
    const computed = updateApp(loaded, {
      type: "TrackSmoothingComputed",
      requestId: loaded.trackRequestId,
      sourceTrack: track,
      options: loaded.trackSmoothingOptions,
      track: Object.freeze({ ...track, name: "Proposal" }),
      stages: stagesFor(Object.freeze({ ...track, name: "Proposal" })),
      reversalAnalysisAvailable: true,
      reversalDistancesMeters: reversals,
    });

    expect(computed.model.reversalDistancesMeters).toBe(reversals);
    expect(viewApp(computed.model).reversalDistancesMeters).toBe(reversals);
  });

  it("returns to the imported baseline when route-height settings change after Apply", () => {
    const loaded = loadTrack().model;
    const appliedTrack: Track = Object.freeze({
      ...track,
      points: Object.freeze([
        ...track.points,
        Object.freeze({ latitude: 51.001, longitude: 0.001, elevationMeters: 20 }),
      ]),
    });
    const appliedModel = Object.freeze({
      ...loaded,
      processedTrack: appliedTrack,
      proposedTrack: appliedTrack,
      proposedTrackApplied: true,
      isTrackSmoothingPending: false,
    });

    const changed = updateApp(appliedModel, { type: "TrackElevationSourceChanged", source: "terrarium" });

    expect(changed.model.processedTrack).toBe(track);
    expect(changed.model.proposedTrackApplied).toBe(false);
    expect(changed.effects[0]).toEqual({
      type: "RenderTrackBaseline",
      track,
      requestId: loaded.trackRequestId,
    });
  });

  it("downloads the processed route with its original filename only when updates are complete", () => {
    const loaded = loadTrack().model;
    const processedTrack: Track = Object.freeze({ ...track, name: "Smoothed route" });
    const ready = Object.freeze({
      ...loaded,
      processedTrack,
      proposedTrack: processedTrack,
      proposedTrackApplied: true,
      isTrackSmoothingPending: false,
    });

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