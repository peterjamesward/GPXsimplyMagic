import { describe, expect, it, vi } from "vitest";
import { createRouteCamera } from "../src/cameraControls";
import { createTrackMeshData, getContinuousLongitudes } from "../src/trackGeometry";
import { createRouteMapSync } from "../src/routeMapSync";

describe("Route and Map synchronization", () => {
  it("keeps date-line route focus accurate when double-clicking the Map view", () => {
    const points = [
      { latitude: 0, longitude: 179.9, elevationMeters: 10 },
      { latitude: 0, longitude: -179.9, elevationMeters: 11 },
    ] as const;
    const geometry = createTrackMeshData(points);
    const handlers = new Map<string, (...args: never[]) => void>();
    const map = {
      on: vi.fn((event: string, handler: (...args: never[]) => void) => handlers.set(event, handler)),
      off: vi.fn(),
      getCenter: () => ({ lng: -180, lat: 0 }),
      getZoom: () => 10,
      getBearing: () => 0,
      getPitch: () => 0,
      project: ([longitude, latitude]: readonly [number, number]) => ({ x: longitude, y: latitude }),
      isStyleLoaded: () => true,
      jumpTo: vi.fn(),
    };
    const focus = vi.fn();
    const controller = createRouteMapSync({
      map: { map: map as never },
      camera: createRouteCamera(),
      getTrackPoints: () => points,
      getTrackLongitudes: () => getContinuousLongitudes(points),
      getProjection: () => geometry.projection,
      getActiveView: () => "map",
      getViewport: () => ({ width: 800, height: 600 }),
      onFocusTrackPoint: focus,
      onMapMove: vi.fn(),
    });
    const event = {
      point: { x: -180.1, y: 0 },
      preventDefault: vi.fn(),
    };

    handlers.get("dblclick")?.(event as never);

    expect(focus).toHaveBeenCalledWith(0);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    controller.dispose();
    expect(map.off).toHaveBeenCalledTimes(3);
  });
});