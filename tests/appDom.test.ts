// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest";
import { renderAnomalyHelp, renderRideControls, renderRouteAnalysis, renderSpiralFitControls } from "../src/appDom";
import { createAppModel, createAppRuntime, updateApp } from "../src/app";
import { viewApp } from "../src/appView";
import type { Track } from "../src/gpx";
import { analyzeRoute, getRecommendationCorrection } from "../src/routeAnalysis";

const track: Track = Object.freeze({
  name: "Test route",
  points: Object.freeze([
    Object.freeze({ latitude: 51, longitude: 0, elevationMeters: 10 }),
    Object.freeze({ latitude: 51, longitude: 0.001, elevationMeters: 15 }),
  ]),
});

const createElements = () => {
  document.body.innerHTML = `
    <button id="rewind"></button>
    <button id="play"></button>
    <input id="progress" type="range" />
    <select id="speed"><option value="25">25 km/h</option><option value="45">45 km/h</option></select>
    <output id="readout"></output>
  `;
  return {
    rewindButton: document.querySelector<HTMLButtonElement>("#rewind")!,
    playButton: document.querySelector<HTMLButtonElement>("#play")!,
    progress: document.querySelector<HTMLInputElement>("#progress")!,
    speed: document.querySelector<HTMLSelectElement>("#speed")!,
    readout: document.querySelector<HTMLOutputElement>("#readout")!,
  };
};

const createSpiralFitElements = () => {
  document.body.innerHTML = `
    <input id="maximum-translation" type="range" />
    <output id="maximum-translation-value"></output>
    <input id="minimum-radius" type="range" />
    <output id="minimum-radius-value"></output>
  `;
  return {
    maximumTranslation: document.querySelector<HTMLInputElement>("#maximum-translation")!,
    maximumTranslationValue: document.querySelector<HTMLOutputElement>("#maximum-translation-value")!,
    minimumRadius: document.querySelector<HTMLInputElement>("#minimum-radius")!,
    minimumRadiusValue: document.querySelector<HTMLOutputElement>("#minimum-radius-value")!,
  };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("Ride control DOM rendering", () => {
  it("enables rewind only after a route is loaded", () => {
    const controls = createElements();
    const model = createAppModel();

    renderRideControls(controls, viewApp(model).ride);
    expect(controls.rewindButton.disabled).toBe(true);

    const routeModel = updateApp(model, {
      type: "TrackParsed",
      requestId: 0,
      track,
      fileName: "route.gpx",
    }).model;
    renderRideControls(controls, viewApp(routeModel).ride);
    expect(controls.rewindButton.disabled).toBe(false);
  });
  it("does not replace the Pause button label during unchanged playback frames", () => {
    const controls = createElements();
    const runtime = createAppRuntime(
      {
        ...createAppModel(),
        activeView: "ride",
        track,
        totalDistanceMeters: 1000,
      },
      (model) => renderRideControls(controls, viewApp(model).ride),
      () => {},
    );
    controls.playButton.addEventListener("click", () => runtime.dispatch({ type: "RideActionActivated" }));

    controls.playButton.click();
    expect(controls.playButton.textContent).toBe("Pause ride");
    const pauseLabelNode = controls.playButton.firstChild;
    runtime.dispatch({ type: "RideFrameElapsed", elapsedSeconds: 1 / 60 });
    runtime.dispatch({ type: "RideFrameElapsed", elapsedSeconds: 1 / 60 });
    expect(controls.playButton.firstChild).toBe(pauseLabelNode);

    controls.playButton.click();
    expect(runtime.getModel().playback.isPlaying).toBe(false);
    expect(controls.playButton.textContent).toBe("Resume ride");
  });

  it("updates the button label when playback state changes", () => {
    const controls = createElements();
    const runtime = createAppRuntime(
      {
        ...createAppModel(),
        activeView: "ride",
        track,
        totalDistanceMeters: 1000,
      },
      (model) => renderRideControls(controls, viewApp(model).ride),
      () => {},
    );
    controls.playButton.addEventListener("click", () => runtime.dispatch({ type: "RideActionActivated" }));

    controls.playButton.click();
    runtime.dispatch({ type: "RideFrameElapsed", elapsedSeconds: 1 });
    controls.playButton.click();
    controls.playButton.click();
    controls.playButton.click();

    expect(runtime.getModel().playback.isPlaying).toBe(false);
    expect(controls.playButton.textContent).toBe("Resume ride");
    expect(controls.playButton.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("anomaly help popup", () => {
  it("reports how many original points will be removed accessibly", () => {
    const help = document.createElement("span");

    renderAnomalyHelp(help, 4);

    expect(help.title).toContain("4 points");
    expect(help.title).toContain("original GPX");
    expect(help.title).toContain("one by one");
    expect(help.getAttribute("aria-label")).toContain("4 points detected before removal");

    renderAnomalyHelp(help, 0);
    expect(help.title).toContain("0 points would be removed");
  });
});

describe("straight and spiral fit controls", () => {
  it("shows settings and disables the sliders while the fit option is selected", () => {
    const controls = createSpiralFitElements();
    const loaded = updateApp(createAppModel(), {
      type: "TrackParsed",
      requestId: 0,
      track,
      fileName: "route.gpx",
    });
    const changed = updateApp(loaded.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "maximumTranslationMeters",
      value: 8,
    });

    renderSpiralFitControls(controls, viewApp(changed.model));
    expect(controls.maximumTranslation.value).toBe("8");
    expect(controls.maximumTranslationValue.textContent).toBe("8 m");
    expect(controls.maximumTranslation.disabled).toBe(false);
    expect(controls.minimumRadius.disabled).toBe(false);

    const enabled = updateApp(changed.model, {
      type: "TrackSmoothingOptionChanged",
      option: "fitStraightsAndSpirals",
      enabled: true,
    });
    renderSpiralFitControls(controls, viewApp(enabled.model));
    expect(controls.maximumTranslation.disabled).toBe(true);
    expect(controls.minimumRadius.disabled).toBe(true);

    const ignoredEdit = updateApp(enabled.model, {
      type: "TrackSmoothingParameterChanged",
      parameter: "maximumTranslationMeters",
      value: 12,
    });
    expect(ignoredEdit.model).toBe(enabled.model);
  });
});

describe("route analysis DOM rendering", () => {
  it("renders evidence, review sections, and opt-in smoothing actions safely", () => {
    const container = document.createElement("div");
    const denseTrack: Track = Object.freeze({
      name: "Dense test route",
      points: Object.freeze(Array.from({ length: 120 }, (_value, index) => Object.freeze({
        latitude: 51,
        longitude: index * 0.00005,
        elevationMeters: index * 0.02,
      }))),
    });
    const analysis = analyzeRoute(denseTrack);
    const recommendation = analysis.recommendations.find(({ option }) => option === "simplifyByTriangleArea");
    expect(recommendation).toBeDefined();
    const baseView = viewApp(createAppModel());

    renderRouteAnalysis(container, analysis, { ...baseView, routeAnalysis: analysis });

    expect(container.textContent).toContain("points/km");
    expect(container.textContent).toContain("source is unknown");
    expect(container.querySelector("[data-analysis-recommendation-id]")?.textContent).toBe("Click to ApplyHold to adjust");
    expect(container.querySelector("[data-analysis-adjustment-slider]")?.getAttribute("max")).toBe("100");
    const recommendationItem = container.querySelector<HTMLElement>(".route-analysis-item");
    expect(recommendationItem?.textContent).toContain("Shape-preserving prune");
    expect(recommendationItem?.dataset.analysisRecommendationSelect).toBe(recommendation?.id);
    expect(recommendationItem?.querySelector(".route-analysis-color")).toBeNull();
    expect(recommendationItem?.querySelector(".route-analysis-range")?.textContent).toMatch(/\d+\.\d{2}–\d+\.\d{2} km/);
    expect(recommendationItem?.querySelector(".route-analysis-reason")?.textContent).toContain("Dense recording");
    expect(container.querySelector(".route-analysis-sections summary")?.textContent).toContain("Sections to review");

    const correction = recommendation === undefined ? null : getRecommendationCorrection(recommendation);
    expect(correction).not.toBeNull();
    renderRouteAnalysis(container, analysis, {
      ...baseView,
      routeAnalysis: analysis,
      selectedAnalysisSectionId: recommendation?.sectionId ?? null,
      routeSectionCorrections: correction === null ? [] : [correction],
    });
    expect(container.querySelector(".route-analysis-recommendation")?.classList.contains("is-selected")).toBe(true);
    expect(container.querySelector(".route-analysis-item")?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("[data-analysis-recommendation-id]")?.textContent).toBe("Click to RemoveHold to adjust");
    expect(container.querySelector<HTMLInputElement>("[data-analysis-adjustment-slider]")?.value).toBe("100");

    renderRouteAnalysis(container, analysis, {
      ...baseView,
      routeAnalysis: analysis,
      routeSectionCorrections: correction === null ? [] : [Object.freeze({ ...correction, strengthPercent: 45 })],
      adjustingRecommendationId: recommendation?.id ?? null,
    });
    expect(container.querySelector<HTMLButtonElement>("[data-analysis-recommendation-id]")?.hidden).toBe(true);
    expect(container.querySelector<HTMLElement>(".route-analysis-adjustment")?.hidden).toBe(false);
    expect(container.querySelector<HTMLOutputElement>("[data-analysis-adjustment-value]")?.value).toBe("45%");
  });
});