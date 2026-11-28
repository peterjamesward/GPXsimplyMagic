// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx } from "../src/gpx";
import { getObviousAnomalyCount, removeObviousAnomalies } from "../src/trackSmoothing";
import gpxFixture from "../rides/Mount-Coot-tha-Loop.gpx?raw";

const track = parseGpx(gpxFixture);

describe("Mount Coot-tha route anomalies", () => {
  it("counts each point removed by the sequential 120-degree backtrack check", () => {
    const correctedPoints = removeObviousAnomalies(track.points);

    expect(track.points).toHaveLength(237);
    expect(getObviousAnomalyCount(track.points)).toBe(4);
    expect(correctedPoints).toHaveLength(233);
    expect(getObviousAnomalyCount(correctedPoints)).toBe(0);
    expect(track.points).toHaveLength(237);
  });
});