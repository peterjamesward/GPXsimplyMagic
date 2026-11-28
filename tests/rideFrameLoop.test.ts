import { describe, expect, it, vi } from "vitest";
import { createRideFrameLoop, type RideFrameLoopState } from "../src/rideFrameLoop";

const createScheduler = () => {
  let nextId = 0;
  const callbacks = new Map<number, FrameRequestCallback>();
  const scheduler = {
    requestAnimationFrame: vi.fn((callback: FrameRequestCallback): number => {
      const id = ++nextId;
      callbacks.set(id, callback);
      return id;
    }),
    cancelAnimationFrame: vi.fn((id: number): void => {
      callbacks.delete(id);
    }),
    runNext: (time: number): void => {
      const first = callbacks.entries().next().value as [number, FrameRequestCallback] | undefined;
      if (first === undefined) throw new Error("No Ride frame was scheduled.");
      callbacks.delete(first[0]);
      first[1](time);
    },
    get pendingFrames(): number {
      return callbacks.size;
    },
  };
  return scheduler;
};

describe("Ride frame loop", () => {
  it("schedules only while the Ride is active and playing, and cancels on pause", () => {
    let state: RideFrameLoopState = { active: false, isPlaying: true, hasRoute: true, documentHidden: false };
    const scheduler = createScheduler();
    const onFrame = vi.fn();
    const loop = createRideFrameLoop(() => state, onFrame, scheduler);

    loop.synchronize();
    expect(scheduler.pendingFrames).toBe(0);

    state = { ...state, active: true };
    loop.synchronize();
    scheduler.runNext(1000);
    scheduler.runNext(1016);
    expect(onFrame).toHaveBeenNthCalledWith(1, 0, 1000);
    expect(onFrame).toHaveBeenNthCalledWith(2, 0.016, 1016);
    expect(scheduler.pendingFrames).toBe(1);

    state = { ...state, isPlaying: false };
    loop.synchronize();
    expect(scheduler.cancelAnimationFrame).toHaveBeenCalledOnce();
    expect(scheduler.pendingFrames).toBe(0);
  });

  it("resets elapsed time while hidden or inactive to prevent catch-up on resume", () => {
    let state: RideFrameLoopState = { active: true, isPlaying: true, hasRoute: true, documentHidden: false };
    const scheduler = createScheduler();
    const onFrame = vi.fn();
    const loop = createRideFrameLoop(() => state, onFrame, scheduler);

    loop.synchronize();
    scheduler.runNext(1000);
    state = { ...state, documentHidden: true };
    loop.synchronize();
    state = { ...state, documentHidden: false };
    loop.synchronize();
    scheduler.runNext(10_000);

    expect(onFrame).toHaveBeenNthCalledWith(2, 0, 10_000);
  });
});