import { describe, expect, it, vi } from "vitest";
import { createTerrainCoverageRequestController } from "../src/terrainCoverageRequests";

const createHarness = () => {
  let nextHandle = 0;
  const timers = new Map<number, () => void>();
  const schedule = vi.fn((callback: () => void): number => {
    const handle = nextHandle++;
    timers.set(handle, callback);
    return handle;
  });
  const cancelScheduled = vi.fn((handle: number): void => {
    timers.delete(handle);
  });
  const flushNext = async (): Promise<void> => {
    const timer = timers.entries().next().value as [number, () => void] | undefined;
    if (timer === undefined) throw new Error("No coverage request is scheduled.");
    timers.delete(timer[0]);
    timer[1]();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { schedule, cancelScheduled, timers, flushNext };
};

describe("terrain coverage request controller", () => {
  it("debounces duplicate viewport requests and caches loaded coverage", async () => {
    const harness = createHarness();
    let view = 1;
    const load = vi.fn(async (value: number) => value * 10);
    const onLoaded = vi.fn();
    const controller = createTerrainCoverageRequestController({
      getView: () => view,
      getKey: String,
      isCurrent: () => true,
      load,
      onLoaded,
      onError: vi.fn(),
      debounceMilliseconds: 180,
      maximumAttempts: 3,
      retryDelayMilliseconds: () => 10,
      ...harness,
    });

    controller.request();
    controller.request();
    expect(harness.schedule).toHaveBeenCalledTimes(1);
    await harness.flushNext();
    expect(load).toHaveBeenCalledWith(1);
    expect(onLoaded).toHaveBeenCalledWith(10, 1);
    expect(harness.timers.size).toBe(0);

    view = 1;
    controller.request();
    expect(harness.timers.size).toBe(0);
  });

  it("retries failed coverage with increasing attempt counts", async () => {
    const harness = createHarness();
    const load = vi.fn<(value: number) => Promise<number>>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(10);
    const onError = vi.fn();
    const controller = createTerrainCoverageRequestController({
      getView: () => 1,
      getKey: String,
      isCurrent: () => true,
      load,
      onLoaded: vi.fn(),
      onError,
      debounceMilliseconds: 0,
      maximumAttempts: 3,
      retryDelayMilliseconds: (attempt) => attempt * 100,
      ...harness,
    });

    controller.request();
    await harness.flushNext();
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 1, 1);
    expect(harness.timers.size).toBe(1);
    await harness.flushNext();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("cancels pending work when disposed", () => {
    const harness = createHarness();
    const controller = createTerrainCoverageRequestController({
      getView: () => 1,
      getKey: String,
      isCurrent: () => true,
      load: async () => 1,
      onLoaded: vi.fn(),
      onError: vi.fn(),
      debounceMilliseconds: 180,
      maximumAttempts: 3,
      retryDelayMilliseconds: () => 10,
      ...harness,
    });

    controller.request();
    controller.dispose();
    expect(harness.cancelScheduled).toHaveBeenCalledTimes(1);
    expect(harness.timers.size).toBe(0);
  });
});