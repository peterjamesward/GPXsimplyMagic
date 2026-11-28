// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTrackMeshData } from "../src/trackGeometry";
import { createTrackProfileView } from "../src/trackProfileView";

const createContext = (drawImage: () => void): CanvasRenderingContext2D => ({
  setTransform: () => {},
  clearRect: () => {},
  fillRect: () => {},
  beginPath: () => {},
  moveTo: () => {},
  lineTo: () => {},
  stroke: () => {},
  fillText: () => {},
  rect: () => {},
  clip: () => {},
  save: () => {},
  restore: () => {},
  closePath: () => {},
  fill: () => {},
  drawImage,
  arc: () => {},
  setLineDash: () => {},
} as unknown as CanvasRenderingContext2D);

describe("elevation profile rider marker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("moves the marker without repainting the full profile canvas", () => {
    const panel = document.createElement("section");
    const canvas = document.createElement("canvas");
    panel.append(canvas);
    document.body.append(panel);
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 140,
      width: 800,
      height: 140,
      toJSON: () => ({}),
    });

    const drawVisibleProfile = vi.fn();
    const visibleContext = createContext(drawVisibleProfile);
    const offscreenContext = createContext(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      return (this === canvas ? visibleContext : offscreenContext) as never;
    });

    const view = createTrackProfileView(canvas, () => {}, () => {});
    const geometry = createTrackMeshData([
      { latitude: 51, longitude: 0, elevationMeters: 100 },
      { latitude: 51.001, longitude: 0.001, elevationMeters: 120 },
      { latitude: 51.002, longitude: 0.002, elevationMeters: 90 },
    ]);
    view.setRoute(geometry.routePoints);
    const profileDrawCount = drawVisibleProfile.mock.calls.length;

    view.setRiderDistance(geometry.routePoints[1].distanceMeters);

    expect(drawVisibleProfile).toHaveBeenCalledTimes(profileDrawCount);
    expect(panel.querySelectorAll("div")).toHaveLength(2);
  });
});