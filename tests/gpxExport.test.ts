// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { parseGpx, type Track } from "../src/gpx";
import { createTimestampedGpxFilename, serializeGpx } from "../src/gpxExport";

const track: Track = Object.freeze({
  name: "A & B <Loop>",
  points: Object.freeze([
    Object.freeze({ latitude: 51.123456789, longitude: -0.123456789, elevationMeters: 12.3456 }),
    Object.freeze({ latitude: 51.2, longitude: -0.2, elevationMeters: 20 }),
  ]),
});

describe("GPX export", () => {
  it("creates a timestamped filename from the source name", () => {
    expect(createTimestampedGpxFilename("morning-route.GPX", new Date(2026, 10, 28, 17, 53, 4)))
      .toBe("morning-route-2026-11-28-175304.gpx");
  });

  it("serializes the processed points as escaped GPX 1.1 XML", () => {
    const xml = serializeGpx(track);
    const parsed = parseGpx(xml);

    expect(parsed.name).toBe(track.name);
    expect(parsed.points).toHaveLength(2);
    expect(parsed.points[0]).toEqual({
      latitude: 51.12345679,
      longitude: -0.12345679,
      elevationMeters: 12.346,
    });
  });

  it("omits elevation elements for points whose altitude is unknown", () => {
    const xml = serializeGpx(Object.freeze({
      name: "Unknown heights",
      points: Object.freeze([
        Object.freeze({ latitude: 1, longitude: 2, elevationMeters: null }),
        Object.freeze({ latitude: 1.01, longitude: 2.01, elevationMeters: null }),
      ]),
    }));

    expect(xml).not.toContain("<ele>");
    expect(parseGpx(xml).points.map((point) => point.elevationMeters)).toEqual([null, null]);
  });
});