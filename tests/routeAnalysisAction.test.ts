// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { bindRouteAnalysisActions } from "../src/routeAnalysisAction";
import type { AppMessage } from "../src/app";

const pointerEvent = (type: string, clientX: number, clientY = 10): PointerEvent => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event as PointerEvent;
};

const createActions = () => {
  const container = document.createElement("div");
  container.innerHTML = `
    <article class="route-analysis-item">
      <button data-analysis-recommendation-id="recommendation">Click to Apply</button>
      <label hidden><input type="range" data-analysis-adjustment-slider="recommendation" value="0" />
        <output data-analysis-adjustment-value="recommendation">0%</output>
      </label>
    </article>
  `;
  document.body.append(container);
  const messages: AppMessage[] = [];
  const selected: string[] = [];
  bindRouteAnalysisActions(container, (message) => {
    messages.push(message);
    if (message.type === "AnalysisRecommendationAdjustmentStarted") {
      container.querySelector("button")?.setAttribute("hidden", "");
      container.querySelector("label")?.removeAttribute("hidden");
    }
    if (message.type === "AnalysisRecommendationAdjustmentEnded") {
      container.querySelector("button")?.removeAttribute("hidden");
      container.querySelector("label")?.setAttribute("hidden", "");
    }
  }, (id) => selected.push(id));
  const button = container.querySelector<HTMLButtonElement>("button")!;
  return { container, messages, selected, button };
};

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("route analysis adjustment gesture", () => {
  it("keeps a short press as the normal apply action", () => {
    vi.useFakeTimers();
    const { button, messages, selected } = createActions();

    button.dispatchEvent(pointerEvent("pointerdown", 30));
    vi.advanceTimersByTime(499);
    expect(messages).toEqual([]);
    window.dispatchEvent(pointerEvent("pointerup", 30));

    expect(selected).toEqual(["recommendation"]);
    expect(messages).toEqual([{ type: "AnalysisRecommendationToggled", recommendationId: "recommendation" }]);
  });

  it("opens adjustment after 500 ms and commits the slider value on release", () => {
    vi.useFakeTimers();
    const { container, button, messages, selected } = createActions();
    const slider = container.querySelector<HTMLInputElement>("input")!;
    slider.getBoundingClientRect = () => ({
      x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20, toJSON: () => ({}),
    });

    button.dispatchEvent(pointerEvent("pointerdown", 20));
    vi.advanceTimersByTime(500);
    expect(messages[0]).toEqual({ type: "AnalysisRecommendationAdjustmentStarted", recommendationId: "recommendation" });
    window.dispatchEvent(pointerEvent("pointermove", 50));
    window.dispatchEvent(pointerEvent("pointerup", 92));

    expect(selected).toEqual([]);
    expect(messages).toEqual([
      { type: "AnalysisRecommendationAdjustmentStarted", recommendationId: "recommendation" },
      { type: "AnalysisRecommendationStrengthChanged", recommendationId: "recommendation", strengthPercent: 50 },
      { type: "AnalysisRecommendationStrengthChanged", recommendationId: "recommendation", strengthPercent: 100 },
      { type: "AnalysisRecommendationAdjustmentEnded", recommendationId: "recommendation" },
    ]);
  });

  it("clears any text selection when a hold opens the adjustment slider", () => {
    vi.useFakeTimers();
    const { button } = createActions();
    const selection = window.getSelection();
    selection?.selectAllChildren(button);
    expect(selection?.rangeCount).toBe(1);

    button.dispatchEvent(pointerEvent("pointerdown", 30));
    vi.advanceTimersByTime(500);

    expect(selection?.rangeCount).toBe(0);
  });

  it("preserves the current strength when a hold is released without dragging", () => {
    vi.useFakeTimers();
    const { container, button, messages } = createActions();
    container.querySelector<HTMLInputElement>("input")!.value = "42";

    button.dispatchEvent(pointerEvent("pointerdown", 30));
    vi.advanceTimersByTime(500);
    window.dispatchEvent(pointerEvent("pointerup", 30));

    expect(messages).toEqual([
      { type: "AnalysisRecommendationAdjustmentStarted", recommendationId: "recommendation" },
      { type: "AnalysisRecommendationAdjustmentEnded", recommendationId: "recommendation" },
    ]);
  });
});