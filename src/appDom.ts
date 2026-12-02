import type { AppView } from "./appView";
import type { RouteAnalysis, RouteAnalysisRecommendation } from "./routeAnalysis";
import { getRecommendationCorrection } from "./routeAnalysis";

export type RideControlElements = Readonly<{
  rewindButton: HTMLButtonElement;
  playButton: HTMLButtonElement;
  progress: HTMLInputElement;
  speed: HTMLSelectElement;
  readout: HTMLOutputElement;
}>;

export type SpiralFitControlElements = Readonly<{
  maximumTranslation: HTMLInputElement;
  maximumTranslationValue: HTMLOutputElement;
  minimumRadius: HTMLInputElement;
  minimumRadiusValue: HTMLOutputElement;
}>;

const appendTextElement = (parent: HTMLElement, tagName: "p" | "h4" | "summary", text: string, className?: string): HTMLElement => {
  const element = document.createElement(tagName);
  element.textContent = text;
  if (className !== undefined) element.className = className;
  parent.append(element);
  return element;
};

const getMapAnalysisText = (analysis: RouteAnalysis): string => {
  if (analysis.mapStatus === "loading") return "Map context: loading road and land-use features.";
  if (analysis.mapStatus === "unavailable") return "Map context: unavailable; no road or land-use conclusions are drawn.";
  if (analysis.mappedRoadCount === 0) return "Map context: no road lines were returned for this route area.";
  return `Map context: ${analysis.mappedRoadCount.toLocaleString()} road features · ${analysis.roadSnapEligiblePercent ?? 0}% of samples within 5 m · ${analysis.roadMatchPercent ?? 0}% within 20 m · ${analysis.mainRoadPercent ?? 0}% near major roads.`;
};

const getElevationAnalysisText = (analysis: RouteAnalysis): string => {
  if (analysis.elevationStatus === "route-loading") return "Height context: requesting route-wide samples…";
  if (analysis.elevationStatus === "route-unavailable") return "Height context: route-wide samples unavailable.";
  if (analysis.elevationSampleCount !== null && analysis.elevationSampleTotal !== null) {
    const coverage = `${analysis.elevationSampleCount}/${analysis.elevationSampleTotal} spaced samples`;
    const source = analysis.elevationSource === null ? "" : ` · ${analysis.elevationSource}`;
    return analysis.elevationStatus === "route-loaded"
      ? `Height coverage: ${coverage}${source}. Coverage is not an accuracy check.`
      : `Visible-view cache only: ${coverage}${source}; this is not full-route coverage.`;
  }
  return "Height context: not checked across the route.";
};

const renderRecommendation = (parent: HTMLElement, recommendation: RouteAnalysisRecommendation, view: AppView): void => {
  const item = document.createElement("li");
  item.className = "route-analysis-recommendation";
  item.classList.toggle("is-selected", recommendation.sectionId === view.selectedAnalysisSectionId);
  const content = document.createElement("button");
  content.type = "button";
  content.className = "route-analysis-item";
  content.dataset.analysisSectionId = recommendation.sectionId ?? "";
  content.dataset.analysisRecommendationSelect = recommendation.id;
  content.disabled = view.adjustingRecommendationId !== null;
  content.setAttribute("aria-pressed", String(recommendation.sectionId === view.selectedAnalysisSectionId));
  appendTextElement(content, "h4", recommendation.title);
  if (recommendation.sectionStartMeters !== null && recommendation.sectionEndMeters !== null) {
    appendTextElement(
      content,
      "p",
      `${(recommendation.sectionStartMeters / 1000).toFixed(2)}–${(recommendation.sectionEndMeters / 1000).toFixed(2)} km`,
      "route-analysis-range",
    );
  }
  appendTextElement(content, "p", recommendation.reason, "route-analysis-reason");
  appendTextElement(content, "p", recommendation.explanation);
  item.append(content);
  const correction = getRecommendationCorrection(recommendation);
  const savedCorrection = correction === null
    ? undefined
    : view.routeSectionCorrections.find(({ id }) => id === correction.id);
  const strengthPercent = savedCorrection?.strengthPercent ?? 0;
  const applied = strengthPercent > 0;
  if (recommendation.option !== null) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "route-analysis-action";
    button.dataset.analysisRecommendationId = recommendation.id;
    button.setAttribute("aria-pressed", String(applied));
    button.disabled = view.trackSmoothingPending || view.adjustingRecommendationId !== null;
    button.hidden = view.adjustingRecommendationId === recommendation.id;
    const actionLabel = document.createElement("span");
    actionLabel.textContent = `Click to ${applied ? "Remove" : "Apply"}`;
    const actionHint = document.createElement("span");
    actionHint.className = "route-analysis-action-hint";
    actionHint.textContent = "Hold to adjust";
    button.append(actionLabel, actionHint);
    item.append(button);

    const adjustment = document.createElement("label");
    adjustment.className = "route-analysis-adjustment";
    adjustment.hidden = view.adjustingRecommendationId !== recommendation.id;
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.step = "1";
    slider.value = String(strengthPercent);
    slider.dataset.analysisAdjustmentSlider = recommendation.id;
    slider.setAttribute("aria-label", `Correction strength for ${recommendation.title}`);
    const value = document.createElement("output");
    value.className = "route-analysis-adjustment-value";
    value.dataset.analysisAdjustmentValue = recommendation.id;
    value.value = `${strengthPercent}%`;
    value.textContent = `${strengthPercent}%`;
    adjustment.append(slider, value);
    item.append(adjustment);
  }
  parent.append(item);
};

export const renderRouteAnalysis = (
  container: HTMLElement,
  analysis: RouteAnalysis | null,
  view: AppView,
): void => {
  const sectionsOpen = container.querySelector<HTMLDetailsElement>(".route-analysis-sections")?.open ?? false;
  container.replaceChildren();
  if (analysis === null) {
    appendTextElement(container, "p", "Load a GPX route to analyze its source, road context, and notable sections.");
    return;
  }

  appendTextElement(
    container,
    "p",
    `${analysis.distanceKm.toFixed(2)} km · ${analysis.pointCount.toLocaleString()} points · ${Math.round(analysis.pointsPerKm)} points/km`,
    "route-analysis-summary",
  );
  appendTextElement(container, "p", analysis.sourceDescription, "route-analysis-evidence");
  appendTextElement(container, "p", getMapAnalysisText(analysis), "route-analysis-evidence");
  appendTextElement(container, "p", getElevationAnalysisText(analysis), "route-analysis-evidence");
  appendTextElement(
    container,
    "p",
    "Advice is indicative, not an automatic correction. Ground-height data may disagree with bridges and tunnels; GPX/DEM elevation accuracy is not compared yet.",
    "route-analysis-caveat",
  );

  const recommendations = document.createElement("ul");
  recommendations.className = "route-analysis-recommendations";
  analysis.recommendations.forEach((recommendation) => renderRecommendation(recommendations, recommendation, view));
  container.append(recommendations);

  const sectionDetails = document.createElement("details");
  sectionDetails.className = "route-analysis-sections";
  sectionDetails.open = sectionsOpen;
  appendTextElement(sectionDetails, "summary", `Sections to review (${analysis.sections.length})`);
  if (analysis.sections.length === 0) {
    appendTextElement(sectionDetails, "p", "No notable map or bend patterns detected in the available evidence.");
  } else {
    const sectionList = document.createElement("ul");
    analysis.sections.forEach((section) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "route-analysis-section";
      button.disabled = view.adjustingRecommendationId !== null;
      button.dataset.analysisSectionId = section.id;
      button.setAttribute("aria-pressed", String(section.id === view.selectedAnalysisSectionId));
      button.textContent = `${section.startDistanceKm.toFixed(1)}–${section.endDistanceKm.toFixed(1)} km · ${section.characteristics.join(", ")}`;
      item.append(button);
      sectionList.append(item);
    });
    sectionDetails.append(sectionList);
  }
  container.append(sectionDetails);
};

export const renderAnomalyHelp = (element: HTMLElement, count: number): void => {
  const countText = count === 1 ? "1 point" : `${count} points`;
  const title = `${countText} would be removed from the original GPX by the over-120-degree direction-change check. Points are removed one by one, rechecking after each removal, before other course corrections.`;
  const label = `Information about obvious anomalies: ${countText} detected before removal.`;

  if (element.title !== title) element.title = title;
  if (element.getAttribute("aria-label") !== label) element.setAttribute("aria-label", label);
};

export const renderRideControls = (
  elements: RideControlElements,
  ride: AppView["ride"],
): void => {
  const { rewindButton, playButton, progress, speed, readout } = elements;
  const buttonLabel = ride.buttonLabel;
  const pressed = String(ride.isPressed);
  const progressValue = String(ride.progress);
  const speedValue = String(ride.speedKilometersPerHour);

  if (rewindButton.disabled !== ride.rewindDisabled) rewindButton.disabled = ride.rewindDisabled;
  if (playButton.disabled !== ride.isDisabled) playButton.disabled = ride.isDisabled;
  if (playButton.textContent !== buttonLabel) playButton.textContent = buttonLabel;
  if (playButton.getAttribute("aria-label") !== buttonLabel) playButton.setAttribute("aria-label", buttonLabel);
  if (playButton.getAttribute("aria-pressed") !== pressed) playButton.setAttribute("aria-pressed", pressed);
  if (progress.disabled !== ride.isDisabled) progress.disabled = ride.isDisabled;
  if (progress.value !== progressValue) progress.value = progressValue;
  if (speed.disabled !== ride.isDisabled) speed.disabled = ride.isDisabled;
  if (speed.value !== speedValue) speed.value = speedValue;
  if (readout.textContent !== ride.readout) readout.textContent = ride.readout;
};

export const renderSpiralFitControls = (
  elements: SpiralFitControlElements,
  view: AppView,
): void => {
  const { maximumTranslation, maximumTranslationValue, minimumRadius, minimumRadiusValue } = elements;
  const maximumTranslationText = `${view.spiralFitParameters.maximumTranslationMeters} m`;
  const minimumRadiusText = `${view.spiralFitParameters.minimumRadiusMeters} m`;
  const disabled = view.trackSmoothingDisabled || view.trackSmoothingOptions.fitStraightsAndSpirals;

  if (maximumTranslation.value !== String(view.spiralFitParameters.maximumTranslationMeters)) {
    maximumTranslation.value = String(view.spiralFitParameters.maximumTranslationMeters);
  }
  if (maximumTranslation.disabled !== disabled) maximumTranslation.disabled = disabled;
  if (maximumTranslationValue.textContent !== maximumTranslationText) maximumTranslationValue.textContent = maximumTranslationText;
  if (minimumRadius.value !== String(view.spiralFitParameters.minimumRadiusMeters)) {
    minimumRadius.value = String(view.spiralFitParameters.minimumRadiusMeters);
  }
  if (minimumRadius.disabled !== disabled) minimumRadius.disabled = disabled;
  if (minimumRadiusValue.textContent !== minimumRadiusText) minimumRadiusValue.textContent = minimumRadiusText;
};