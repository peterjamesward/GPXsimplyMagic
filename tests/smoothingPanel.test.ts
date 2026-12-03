// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import html from "../index.html?raw";

describe("course smoothing controls", () => {
  it("keeps route options in the left panel in the requested order", () => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const panel = document.querySelector("#track-smoothing-panel")!;
    const open = panel.querySelector("label[for='gpx-file']")!;
    const laneAlignment = panel.querySelector(".lane-alignment-control")!;
    const options = panel.querySelector(".smoothing-options")!;
    const strength = panel.querySelector("#correction-strength")!;
    const apply = panel.querySelector("#apply-proposed-changes")!;
    const download = panel.querySelector("#download-track")!;
    const close = panel.querySelector("#close-controls")!;

    expect(open.compareDocumentPosition(laneAlignment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(laneAlignment.compareDocumentPosition(options) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(options.compareDocumentPosition(strength) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strength.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(apply.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(download.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.nextElementSibling).toBeNull();
  });

  it("exposes optional road snapping and route-elevation controls with reversal summary", () => {
    const document = new DOMParser().parseFromString(html, "text/html");

    expect([...document.querySelectorAll<HTMLInputElement>("[data-smoothing-option]")]
      .map((input) => input.dataset.smoothingOption)).toEqual(["alignToRoads", "useDemElevations"]);
    expect(document.querySelector("#reversal-count")).not.toBeNull();
    expect(document.querySelector("#reversal-information")).not.toBeNull();
    expect(document.querySelector("#reversal-summary")?.hasAttribute("hidden")).toBe(true);
    expect(document.querySelector<HTMLInputElement>("[data-smoothing-option='useDemElevations']")?.checked).toBe(false);
    expect(document.querySelector<HTMLInputElement>("[data-smoothing-option='alignToRoads']")?.checked).toBe(false);
    expect(document.querySelector("#maximum-translation")).toBeNull();
    expect(document.querySelector("#minimum-radius")).toBeNull();
    expect(document.querySelector("#show-controls")).not.toBeNull();
    const correctionStrength = document.querySelector<HTMLInputElement>("#correction-strength");
    expect(correctionStrength?.min).toBe("0");
    expect(correctionStrength?.max).toBe("100");
    expect(correctionStrength?.value).toBe("100");
  });

  it("provides a three-way lane alignment selector with a country-driven default", () => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const inputs = [...document.querySelectorAll<HTMLInputElement>("[data-lane-alignment]")];

    expect(inputs.map((input) => input.value)).toEqual(["left", "centre", "right"]);
    expect(inputs.every((input) => input.name === "lane-alignment" && !input.checked)).toBe(true);
    expect(document.querySelector("#lane-alignment-status")?.textContent).toContain("country driving rules");
  });
});