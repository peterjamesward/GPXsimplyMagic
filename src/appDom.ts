import type { AppView } from "./appView";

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