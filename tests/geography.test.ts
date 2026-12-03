import { describe, expect, it } from "vitest";
import {
  getGeographicOffsetMeters,
  getGeographicPointFromOffset,
  getShortestLongitudeDeltaDegrees,
} from "../src/geography";

describe("geographic coordinate helpers", () => {
  it("uses the short longitude arc at the international date line", () => {
    expect(getShortestLongitudeDeltaDegrees(-179, 179)).toBe(-2);
    expect(getShortestLongitudeDeltaDegrees(179, -179)).toBe(2);
  });

  it("converts local metre offsets to coordinates and back", () => {
    const origin = { latitude: 51.5, longitude: -0.1 };
    const offset = { east: 1_250, north: -340 };
    const point = getGeographicPointFromOffset(origin, offset);

    expect(getGeographicOffsetMeters(origin, point).east).toBeCloseTo(offset.east, 6);
    expect(getGeographicOffsetMeters(origin, point).north).toBeCloseTo(offset.north, 6);
  });
});