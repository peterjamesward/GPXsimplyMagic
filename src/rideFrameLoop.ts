import { getRideFrameElapsedSeconds } from "./riderScene";

export type RideFrameLoopState = Readonly<{
  active: boolean;
  isPlaying: boolean;
  hasRoute: boolean;
  documentHidden: boolean;
}>;

export type RideFrameScheduler = Readonly<{
  requestAnimationFrame: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame: (handle: number) => void;
}>;

export type RideFrameLoop = Readonly<{
  synchronize: () => void;
  resetClock: () => void;
}>;

export const createRideFrameLoop = (
  getState: () => RideFrameLoopState,
  onFrame: (elapsedSeconds: number, now: number) => void,
  scheduler: RideFrameScheduler = window,
): RideFrameLoop => {
  let frameRequest: number | null = null;
  let lastFrameTime: number | null = null;

  const shouldRun = (): boolean => {
    const state = getState();
    return state.active && state.isPlaying && state.hasRoute && !state.documentHidden;
  };

  const synchronize = (): void => {
    if (!shouldRun()) {
      if (frameRequest !== null) scheduler.cancelAnimationFrame(frameRequest);
      frameRequest = null;
      lastFrameTime = null;
    } else if (frameRequest === null) {
      frameRequest = scheduler.requestAnimationFrame(advance);
    }
  };

  const advance: FrameRequestCallback = (now): void => {
    frameRequest = null;
    if (!shouldRun()) {
      lastFrameTime = null;
      return;
    }

    const elapsedSeconds = getRideFrameElapsedSeconds(lastFrameTime, now);
    lastFrameTime = now;
    onFrame(elapsedSeconds, now);
    synchronize();
  };

  return Object.freeze({
    synchronize,
    resetClock: (): void => {
      lastFrameTime = null;
      synchronize();
    },
  });
};