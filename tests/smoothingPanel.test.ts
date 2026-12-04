// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import html from "../index.html?raw";

describe("course smoothing controls", () => {
  it("keeps route options in the left panel in the requested order", () => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const panel = document.querySelector("#track-smoothing-panel")!;
    const open = panel.querySelector("label[for='gpx-file']")!;
    const pipeline = panel.querySelector("[role='tablist'][aria-label='Route processing stages']")!;
    const laneAlignment = panel.querySelector(".lane-alignment-control")!;
    const options = panel.querySelector(".smoothing-options")!;
    const strength = panel.querySelector("#correction-strength")!;
    const apply = panel.querySelector("#apply-proposed-changes")!;
    const download = panel.querySelector("#download-track")!;
    const close = panel.querySelector("#close-controls")!;

    expect(open.compareDocumentPosition(laneAlignment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(open.compareDocumentPosition(pipeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pipeline.compareDocumentPosition(laneAlignment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(laneAlignment.compareDocumentPosition(options) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(options.compareDocumentPosition(strength) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strength.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(apply.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(download.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.nextElementSibling).toBeNull();
  });

  it("exposes road snapping, bounded processing parameters, and route elevation choices", () => {
    const document = new DOMParser().parseFromString(html, "text/html");

    expect([...document.querySelectorAll<HTMLInputElement>("[data-smoothing-option]")]
      .map((input) => input.dataset.smoothingOption)).toEqual(["alignToRoads"]);
    expect(document.querySelector("#reversal-count")).not.toBeNull();
    expect(document.querySelector("#reversal-information")).not.toBeNull();
    expect(document.querySelector("#reversal-summary")?.hasAttribute("hidden")).toBe(true);
    expect(document.querySelector<HTMLInputElement>("[data-smoothing-option='alignToRoads']")?.checked).toBe(false);
    expect(document.querySelector<HTMLInputElement>("#cleanup-removal-percent")?.min).toBe("0");
    expect(document.querySelector<HTMLInputElement>("#cleanup-removal-percent")?.max).toBe("20");
    expect(document.querySelector<HTMLInputElement>("#passage-match-tolerance")?.value).toBe("4");
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.min).toBe("0.01");
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.max).toBe("1");
    expect([...document.querySelectorAll<HTMLSelectElement>("#route-elevation-source option")]
      .map((option) => option.value)).toEqual(["gpx", "lidar", "terrarium"]);
    expect(document.querySelector<HTMLSelectElement>("#route-elevation-source")?.value).toBe("gpx");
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

  it("organizes route options under the pipeline stages they affect", () => {
    const document = new DOMParser().parseFromString(html, "text/html");

    expect([...document.querySelectorAll<HTMLButtonElement>("[data-pipeline-stage]")]
      .map((button) => button.dataset.pipelineStage)).toEqual(["preparation", "passages", "spirals", "output"]);
    expect(document.querySelector("#reversal-summary")?.getAttribute("data-pipeline-stage-control")).toBe("preparation");
    expect(document.querySelector("label[for='snap-to-map-roads']")
      ?.getAttribute("data-pipeline-stage-control")).toBe("passages");
    expect(document.querySelector(".lane-alignment-control")
      ?.getAttribute("data-pipeline-stage-control")).toBe("passages spirals");
    expect(document.querySelector("#cleanup-removal-percent")
      ?.parentElement?.getAttribute("data-pipeline-stage-control")).toBe("preparation");
    expect(document.querySelector("#passage-match-tolerance")
      ?.parentElement?.getAttribute("data-pipeline-stage-control")).toBe("passages");
    expect(document.querySelector("#spiral-fit-tolerance")
      ?.parentElement?.getAttribute("data-pipeline-stage-control")).toBe("spirals");
    expect(document.querySelector("#route-elevation-source")
      ?.closest("[data-pipeline-stage-control]")?.getAttribute("data-pipeline-stage-control")).toBe("output");
    expect(document.querySelector("#apply-proposed-changes")
      ?.hasAttribute("data-pipeline-stage-control")).toBe(false);
  });
});