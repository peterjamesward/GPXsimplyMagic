// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import html from "../index.html?raw";

describe("course smoothing controls", () => {
  it("provides a Ride speed slider from 10 to 100 km/h", () => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const speed = document.querySelector<HTMLInputElement>("#ride-speed");

    expect(speed?.type).toBe("range");
    expect(speed?.min).toBe("10");
    expect(speed?.max).toBe("100");
    expect(speed?.step).toBe("1");
    expect(speed?.value).toBe("25");
    expect(document.querySelector("#ride-speed-value")?.textContent).toBe("25 km/h");
  });

  it("keeps route options in the left panel in the requested order", () => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const panel = document.querySelector("#track-smoothing-panel")!;
    const open = panel.querySelector("label[for='gpx-file']")!;
    const pipeline = panel.querySelector(".route-pipeline[aria-label='Route processing stages']")!;
    const correctionStrength = panel.querySelector("#correction-strength")!;
    const status = panel.querySelector("#track-smoothing-status")!;
    const apply = panel.querySelector("#apply-proposed-changes")!;
    const download = panel.querySelector("#download-track")!;

    expect(open.compareDocumentPosition(pipeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pipeline.compareDocumentPosition(correctionStrength) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(correctionStrength.closest("details")).toBeNull();
    expect(correctionStrength.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(apply.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector("#close-controls")).toBeNull();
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
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.min).toBe("0.1");
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.max).toBe("10");
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.step).toBe("0.1");
    expect(document.querySelector<HTMLInputElement>("#spiral-fit-tolerance")?.value).toBe("5");
    expect(document.querySelector<HTMLInputElement>("#curvature-smoothing-distance")?.min).toBe("2");
    expect(document.querySelector<HTMLInputElement>("#curvature-smoothing-distance")?.max).toBe("30");
    expect(document.querySelector<HTMLInputElement>("#curvature-smoothing-distance")?.step).toBe("0.5");
    expect(document.querySelector<HTMLInputElement>("#curvature-smoothing-distance")?.value).toBe("12");
    expect(document.querySelector("#spiral-fit-tolerance-help")?.textContent).toContain("broader, smoother bends");
    expect(document.querySelector("#curvature-smoothing-distance-help")?.textContent)
      .toContain("triangular curvature ramp");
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
    const stagePanels = [...document.querySelectorAll<HTMLDetailsElement>(".pipeline-stage[data-pipeline-stage]")];
    const correctionStrength = document.querySelector<HTMLInputElement>("#correction-strength")!;

    expect(stagePanels
      .map((stage) => stage.dataset.pipelineStage)).toEqual(["preparation", "passages", "spirals", "output"]);
    expect(stagePanels.every((stage) => !stage.open && !stage.hasAttribute("open"))).toBe(true);
    expect(stagePanels.map((stage) => stage.querySelector("summary")?.textContent?.trim())).toEqual([
      "1 · Input cleanup",
      "2 · Passage guides",
      "3 · Euler fit + sampling",
      "4 · Elevation + output",
    ]);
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
    expect(document.querySelector("#curvature-smoothing-distance")
      ?.parentElement?.getAttribute("data-pipeline-stage-control")).toBe("spirals");
    expect(document.querySelector("#route-elevation-source")
      ?.closest("[data-pipeline-stage-control]")?.getAttribute("data-pipeline-stage-control")).toBe("output");
    expect(document.querySelector("#cleanup-removal-percent")?.closest("details")).toBe(stagePanels[0]);
    expect(document.querySelector("#reversal-summary")?.closest("details")).toBe(stagePanels[0]);
    expect(document.querySelector("#passage-match-tolerance")?.closest("details")).toBe(stagePanels[1]);
    expect(document.querySelector("#snap-to-map-roads")?.closest("details")).toBe(stagePanels[1]);
    expect(document.querySelector("#spiral-fit-tolerance")?.closest("details")).toBe(stagePanels[2]);
    expect(document.querySelector("#curvature-smoothing-distance")?.closest("details")).toBe(stagePanels[2]);
    expect(document.querySelector("#route-elevation-source")?.closest("details")).toBe(stagePanels[3]);
    expect(document.querySelector("#download-track")?.closest("details")).toBeNull();
    expect(stagePanels[3].compareDocumentPosition(correctionStrength) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector("#apply-proposed-changes")
      ?.hasAttribute("data-pipeline-stage-control")).toBe(false);
    expect(document.querySelector("#apply-proposed-changes")!
      .compareDocumentPosition(document.querySelector("#download-track")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});