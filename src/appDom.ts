import type { AppView } from "./appView";

export type RideControlElements = Readonly<{
  rewindButton: HTMLButtonElement;
  playButton: HTMLButtonElement;
  progress: HTMLInputElement;
  speed: HTMLInputElement;
  speedValue: HTMLOutputElement;
  readout: HTMLOutputElement;
}>;


export const renderReversalSummary = (
  summaryElement: HTMLElement,
  countElement: HTMLElement,
  informationElement: HTMLElement,
  hidden: boolean,
  analysisAvailable: boolean | null,
  distancesMeters: readonly number[],
): void => {
  const count = distancesMeters.length;
  const countText = analysisAvailable === null
    ? "Checking…"
    : analysisAvailable
      ? count === 1 ? "1 location" : `${count} locations`
      : "Unavailable";
  const distancesText = analysisAvailable === null
    ? "Mapped-road reversal locations are being checked."
    : analysisAvailable
      ? distancesMeters.length === 0
        ? "No mapped-road reversal locations were detected."
        : `Detected at: ${distancesMeters.map((distance) => `${(distance / 1000).toFixed(2)} km`).join(", ")}.`
      : "Mapped roads were unavailable, so reversal locations could not be checked.";
  const title = `${distancesText} Locations are measured along the loaded GPX route before corrections.`;
  const label = `Mapped-road reversals: ${countText}. ${distancesText}`;

  if (summaryElement.hidden !== hidden) summaryElement.hidden = hidden;
  if (countElement.textContent !== countText) countElement.textContent = countText;
  if (informationElement.title !== title) informationElement.title = title;
  if (informationElement.getAttribute("aria-label") !== label) informationElement.setAttribute("aria-label", label);
};

export const renderRideControls = (
  elements: RideControlElements,
  ride: AppView["ride"],
): void => {
  const { rewindButton, playButton, progress, speed, speedValue, readout } = elements;
  const buttonLabel = ride.buttonLabel;
  const pressed = String(ride.isPressed);
  const progressValue = String(ride.progress);
  const speedInputValue = String(ride.speedKilometersPerHour);
  const speedLabel = `${ride.speedKilometersPerHour} km/h`;

  if (rewindButton.disabled !== ride.rewindDisabled) rewindButton.disabled = ride.rewindDisabled;
  if (playButton.disabled !== ride.isDisabled) playButton.disabled = ride.isDisabled;
  if (playButton.textContent !== buttonLabel) playButton.textContent = buttonLabel;
  if (playButton.getAttribute("aria-label") !== buttonLabel) playButton.setAttribute("aria-label", buttonLabel);
  if (playButton.getAttribute("aria-pressed") !== pressed) playButton.setAttribute("aria-pressed", pressed);
  if (progress.disabled !== ride.isDisabled) progress.disabled = ride.isDisabled;
  if (progress.value !== progressValue) progress.value = progressValue;
  if (speed.disabled !== ride.isDisabled) speed.disabled = ride.isDisabled;
  if (speed.value !== speedInputValue) speed.value = speedInputValue;
  if (speedValue.textContent !== speedLabel) speedValue.textContent = speedLabel;
  if (readout.textContent !== ride.readout) readout.textContent = ride.readout;
};
