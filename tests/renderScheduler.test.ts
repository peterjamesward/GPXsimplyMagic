import { describe, expect, it, vi } from "vitest";
import { createRenderScheduler } from "../src/renderScheduler";

const createHarness = () => {
  let nextHandle = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  const requestFrame = vi.fn((callback: FrameRequestCallback): number => {
    const handle = nextHandle++;
    callbacks.set(handle, callback);
    return handle;
  });
  const cancelFrame = vi.fn((handle: number): void => {
    callbacks.delete(handle);
  });
  const flushNextFrame = (): void => {
    const entry = callbacks.entries().next().value as [number, FrameRequestCallback] | undefined;
    if (entry === undefined) throw new Error("No render frame is queued.");
    callbacks.delete(entry[0]);
    entry[1](0);
  };
  return { requestFrame, cancelFrame, callbacks, flushNextFrame };
};

describe("render scheduler", () => {
  it("coalesces invalidations and renders static scenes once", () => {
    const harness = createHarness();
    const render = vi.fn();
    const scheduler = createRenderScheduler(harness.requestFrame, harness.cancelFrame, render);

    scheduler.request();
    scheduler.request();
    expect(harness.requestFrame).toHaveBeenCalledTimes(1);
    harness.flushNextFrame();

    expect(render).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.size).toBe(0);
  });

  it("continues frames only while playback is active", () => {
    const harness = createHarness();
    const render = vi.fn();
    const scheduler = createRenderScheduler(harness.requestFrame, harness.cancelFrame, render);

    scheduler.setContinuous(true);
    harness.flushNextFrame();
    expect(harness.callbacks.size).toBe(1);
    scheduler.setContinuous(false);
    harness.flushNextFrame();
    expect(render).toHaveBeenCalledTimes(2);
    expect(harness.callbacks.size).toBe(0);
  });

  it("cancels inactive and disposed renders", () => {
    const harness = createHarness();
    const render = vi.fn();
    const scheduler = createRenderScheduler(harness.requestFrame, harness.cancelFrame, render);

    scheduler.request();
    scheduler.setActive(false);
    expect(harness.cancelFrame).toHaveBeenCalledTimes(1);
    expect(harness.callbacks.size).toBe(0);
    scheduler.setActive(true);
    scheduler.dispose();
    scheduler.request();
    expect(harness.callbacks.size).toBe(0);
  });
});