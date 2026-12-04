// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest";
import { renderReversalSummary, renderRideControls } from "../src/appDom";
import { createAppModel, createAppRuntime, updateApp } from "../src/app";
import { viewApp } from "../src/appView";
import type { Track } from "../src/gpx";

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
    <input id="speed" type="range" min="10" max="100" step="1" value="25" />
    <output id="speed-value">25 km/h</output>
    <output id="readout"></output>
  `;
  return {
    rewindButton: document.querySelector<HTMLButtonElement>("#rewind")!,
    playButton: document.querySelector<HTMLButtonElement>("#play")!,
    progress: document.querySelector<HTMLInputElement>("#progress")!,
    speed: document.querySelector<HTMLInputElement>("#speed")!,
    speedValue: document.querySelector<HTMLOutputElement>("#speed-value")!,
    readout: document.querySelector<HTMLOutputElement>("#readout")!,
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

  it("keeps the speed slider and its live value synchronized with playback state", () => {
    const controls = createElements();
    const routeModel = updateApp(createAppModel(), {
      type: "TrackParsed",
      requestId: 0,
      track,
      fileName: "route.gpx",
    }).model;
    const speedModel = updateApp(routeModel, {
      type: "RideSpeedChanged",
      speedKilometersPerHour: 73,
    }).model;

    renderRideControls(controls, viewApp(speedModel).ride);

    expect(controls.speed.disabled).toBe(false);
    expect(controls.speed.value).toBe("73");
    expect(controls.speedValue.textContent).toBe("73 km/h");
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

describe("mapped-road reversal summary", () => {
  it("shows the count and hoverable route distances accessibly", () => {
    const summary = document.createElement("div");
    const count = document.createElement("span");
    const information = document.createElement("span");

    renderReversalSummary(summary, count, information, false, true, [1250, 3400]);

    expect(summary.hidden).toBe(false);
    expect(count.textContent).toBe("2 locations");
    expect(information.title).toContain("1.25 km");
    expect(information.title).toContain("3.40 km");
    expect(information.getAttribute("aria-label")).toContain("2 locations");

    renderReversalSummary(summary, count, information, false, true, []);
    expect(count.textContent).toBe("0 locations");
    expect(information.title).toContain("No mapped-road reversal locations");

    renderReversalSummary(summary, count, information, false, false, []);
    expect(count.textContent).toBe("Unavailable");
    expect(information.title).toContain("Mapped roads were unavailable");

    renderReversalSummary(summary, count, information, true, null, []);
    expect(summary.hidden).toBe(true);
    expect(count.textContent).toBe("Checking…");
  });
});
