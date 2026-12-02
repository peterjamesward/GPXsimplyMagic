import type { AppMessage } from "./app";

const holdToAdjustDelayMs = 500;
const maximumClickMovementPixels = 8;
const rangeThumbInsetPixels = 8;

type ActionGesture = {
  recommendationId: string;
  pointerId: number;
  startX: number;
  startY: number;
  hasMovedAfterHold: boolean;
  mode: "pending" | "adjusting" | "cancelled";
  strengthPercent: number;
  timer: number;
};

export const bindRouteAnalysisActions = (
  container: HTMLElement,
  dispatch: (message: AppMessage) => void,
  selectRecommendation: (recommendationId: string) => void,
): void => {
  let gesture: ActionGesture | null = null;

  const getActionButton = (target: EventTarget | null): HTMLButtonElement | null =>
    target instanceof Element ? target.closest<HTMLButtonElement>("[data-analysis-recommendation-id]") : null;

  const getSlider = (recommendationId: string): HTMLInputElement | null =>
    Array.from(container.querySelectorAll<HTMLInputElement>("[data-analysis-adjustment-slider]"))
      .find((slider) => slider.dataset.analysisAdjustmentSlider === recommendationId) ?? null;

  const endAdjustment = (recommendationId: string, restoreFocus: boolean): void => {
    dispatch({ type: "AnalysisRecommendationAdjustmentEnded", recommendationId });
    if (restoreFocus) {
      getSlider(recommendationId)?.closest<HTMLElement>(".route-analysis-item")
        ?.querySelector<HTMLButtonElement>("[data-analysis-recommendation-id]")
        ?.focus({ preventScroll: true });
    }
  };

  const updateStrength = (current: ActionGesture, clientX: number): void => {
    const slider = getSlider(current.recommendationId);
    if (slider === null) return;
    const bounds = slider.getBoundingClientRect();
    const left = bounds.left + Math.min(rangeThumbInsetPixels, bounds.width / 2);
    const width = Math.max(1, bounds.width - Math.min(rangeThumbInsetPixels * 2, bounds.width));
    const strengthPercent = Math.round(Math.max(0, Math.min(1, (clientX - left) / width)) * 100);
    slider.value = String(strengthPercent);
    const output = Array.from(container.querySelectorAll<HTMLOutputElement>("[data-analysis-adjustment-value]"))
      .find((value) => value.dataset.analysisAdjustmentValue === current.recommendationId);
    if (output !== undefined) {
      output.value = `${strengthPercent}%`;
      output.textContent = `${strengthPercent}%`;
    }
    if (strengthPercent !== current.strengthPercent) {
      current.strengthPercent = strengthPercent;
      dispatch({
        type: "AnalysisRecommendationStrengthChanged",
        recommendationId: current.recommendationId,
        strengthPercent,
      });
    }
  };

  const openAdjustment = (recommendationId: string): void => {
    window.getSelection()?.removeAllRanges();
    dispatch({ type: "AnalysisRecommendationAdjustmentStarted", recommendationId });
    getSlider(recommendationId)?.focus({ preventScroll: true });
  };

  const activateAction = (recommendationId: string): void => {
    selectRecommendation(recommendationId);
    dispatch({ type: "AnalysisRecommendationToggled", recommendationId });
  };

  container.addEventListener("pointerdown", (event: PointerEvent) => {
    const button = getActionButton(event.target);
    const recommendationId = button?.dataset.analysisRecommendationId;
    if (button === null || recommendationId === undefined || event.button !== 0 || button.disabled) return;
    event.preventDefault();
    button.focus({ preventScroll: true });
    if (gesture !== null) window.clearTimeout(gesture.timer);
    const current: ActionGesture = {
      recommendationId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      hasMovedAfterHold: false,
      mode: "pending",
      strengthPercent: Number(getSlider(recommendationId)?.value ?? 0),
      timer: 0,
    };
    current.timer = window.setTimeout(() => {
      if (gesture !== current || current.mode !== "pending") return;
      current.mode = "adjusting";
      openAdjustment(recommendationId);
    }, holdToAdjustDelayMs);
    gesture = current;
  });

  window.addEventListener("pointermove", (event: PointerEvent) => {
    if (gesture === null || event.pointerId !== gesture.pointerId) return;
    if (gesture.mode === "pending" && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > maximumClickMovementPixels) {
      window.clearTimeout(gesture.timer);
      gesture.mode = "cancelled";
      return;
    }
    if (gesture.mode === "adjusting") {
      if (Math.abs(event.clientX - gesture.startX) > 2) gesture.hasMovedAfterHold = true;
      if (gesture.hasMovedAfterHold) updateStrength(gesture, event.clientX);
    }
  });

  const finishPointer = (event: PointerEvent, cancelled: boolean): void => {
    if (gesture === null || event.pointerId !== gesture.pointerId) return;
    const current = gesture;
    gesture = null;
    window.clearTimeout(current.timer);
    if (current.mode === "pending" && !cancelled) {
      activateAction(current.recommendationId);
    } else if (current.mode === "adjusting") {
      if (!cancelled && current.hasMovedAfterHold) updateStrength(current, event.clientX);
      endAdjustment(current.recommendationId, true);
    }
  };

  window.addEventListener("pointerup", (event: PointerEvent) => finishPointer(event, false));
  window.addEventListener("pointercancel", (event: PointerEvent) => finishPointer(event, true));

  container.addEventListener("click", (event: MouseEvent) => {
    const recommendationId = getActionButton(event.target)?.dataset.analysisRecommendationId;
    if (recommendationId === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.detail === 0) activateAction(recommendationId);
  }, true);

  container.addEventListener("input", (event: Event) => {
    const slider = event.target instanceof HTMLInputElement ? event.target : null;
    const recommendationId = slider?.dataset.analysisAdjustmentSlider;
    if (slider === null || recommendationId === undefined) return;
    const strengthPercent = Number(slider.value);
    const output = Array.from(container.querySelectorAll<HTMLOutputElement>("[data-analysis-adjustment-value]"))
      .find((value) => value.dataset.analysisAdjustmentValue === recommendationId);
    if (output !== undefined) {
      output.value = `${strengthPercent}%`;
      output.textContent = `${strengthPercent}%`;
    }
    dispatch({ type: "AnalysisRecommendationStrengthChanged", recommendationId, strengthPercent });
  });

  container.addEventListener("keydown", (event: KeyboardEvent) => {
    const button = getActionButton(event.target);
    const recommendationId = button?.dataset.analysisRecommendationId;
    if (recommendationId !== undefined && button !== null && event.key === "ArrowDown" && !button.disabled) {
      event.preventDefault();
      openAdjustment(recommendationId);
      return;
    }
    const slider = event.target instanceof HTMLInputElement ? event.target : null;
    const sliderId = slider?.dataset.analysisAdjustmentSlider;
    if (sliderId !== undefined && (event.key === "Escape" || event.key === "Enter")) {
      event.preventDefault();
      endAdjustment(sliderId, true);
    }
  });
};