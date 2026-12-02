import type { AppView } from "./appView";

export type RideControlElements = Readonly<{
  rewindButton: HTMLButtonElement;
  playButton: HTMLButtonElement;
  progress: HTMLInputElement;
  speed: HTMLSelectElement;
  readout: HTMLOutputElement;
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