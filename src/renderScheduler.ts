export type RenderScheduler = Readonly<{
  request: () => void;
  setActive: (active: boolean) => void;
  setContinuous: (continuous: boolean) => void;
  dispose: () => void;
}>;

export const createRenderScheduler = (
  requestFrame: (callback: FrameRequestCallback) => number,
  cancelFrame: (handle: number) => void,
  render: () => void,
): RenderScheduler => {
  let frame: number | null = null;
  let active = true;
  let continuous = false;
  let disposed = false;

  const request = (): void => {
    if (frame === null && active && !disposed) {
      frame = requestFrame(draw);
    }
  };

  const draw: FrameRequestCallback = (): void => {
    frame = null;
    if (!active || disposed) return;
    render();
    if (continuous) request();
  };

  return Object.freeze({
    request,
    setActive: (isActive: boolean): void => {
      active = isActive;
      if (active) request();
      else if (frame !== null) {
        cancelFrame(frame);
        frame = null;
      }
    },
    setContinuous: (isContinuous: boolean): void => {
      continuous = isContinuous;
      if (continuous) request();
    },
    dispose: (): void => {
      disposed = true;
      active = false;
      if (frame !== null) cancelFrame(frame);
      frame = null;
    },
  });
};