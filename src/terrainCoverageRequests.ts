export type TerrainCoverageRequestController = Readonly<{
  request: () => void;
  dispose: () => void;
}>;

export type TerrainCoverageRequestOptions<TView, TData> = Readonly<{
  getView: () => TView | null;
  getKey: (view: TView) => string;
  isCurrent: () => boolean;
  load: (view: TView) => Promise<TData>;
  onLoaded: (data: TData, view: TView) => void;
  onError: (error: unknown, attempt: number, view: TView) => void;
  debounceMilliseconds: number;
  maximumAttempts: number;
  retryDelayMilliseconds: (attempt: number) => number;
  maximumCachedKeys?: number;
  schedule?: (callback: () => void, delay: number) => number;
  cancelScheduled?: (handle: number) => void;
}>;

export const createTerrainCoverageRequestController = <TView, TData>(
  options: TerrainCoverageRequestOptions<TView, TData>,
): TerrainCoverageRequestController => {
  const schedule = options.schedule ?? ((callback, delay) => window.setTimeout(callback, delay));
  const cancelScheduled = options.cancelScheduled ?? ((handle) => window.clearTimeout(handle));
  const completedKeys = new Set<string>();
  const attempts = new Map<string, number>();
  let scheduledHandle: number | null = null;
  let scheduledKey: string | null = null;
  let inFlightKey: string | null = null;
  let requestPending = false;
  let disposed = false;

  const clearScheduled = (): void => {
    if (scheduledHandle !== null) cancelScheduled(scheduledHandle);
    scheduledHandle = null;
    scheduledKey = null;
  };

  const scheduleRequest = (key: string, delay: number): void => {
    clearScheduled();
    scheduledKey = key;
    scheduledHandle = schedule(() => {
      scheduledHandle = null;
      scheduledKey = null;
      run();
    }, delay);
  };

  const run = async (): Promise<void> => {
    if (disposed || !options.isCurrent()) return;
    const view = options.getView();
    if (view === null) return;
    const key = options.getKey(view);
    if (completedKeys.has(key)) return;
    if (inFlightKey !== null) {
      requestPending = true;
      return;
    }

    inFlightKey = key;
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    let succeeded = false;
    let retry = false;
    try {
      const data = await options.load(view);
      if (disposed || !options.isCurrent()) return;
      completedKeys.add(key);
      while (completedKeys.size > (options.maximumCachedKeys ?? 256)) {
        const oldestKey = completedKeys.values().next().value;
        if (oldestKey === undefined) break;
        completedKeys.delete(oldestKey);
      }
      attempts.delete(key);
      succeeded = true;
      options.onLoaded(data, view);
    } catch (error) {
      if (disposed || !options.isCurrent()) return;
      options.onError(error, attempt, view);
      retry = attempt < options.maximumAttempts;
      if (!retry) {
        completedKeys.add(key);
        while (completedKeys.size > (options.maximumCachedKeys ?? 256)) {
          const oldestKey = completedKeys.values().next().value;
          if (oldestKey === undefined) break;
          completedKeys.delete(oldestKey);
        }
        attempts.delete(key);
      }
    } finally {
      inFlightKey = null;
      if (disposed || !options.isCurrent()) return;
      if (requestPending) {
        requestPending = false;
        request();
      } else if (retry) {
        scheduleRequest(key, options.retryDelayMilliseconds(attempt));
      } else if (succeeded) {
        request();
      }
    }
  };

  const request = (): void => {
    if (disposed || !options.isCurrent()) return;
    const view = options.getView();
    if (view === null) return;
    const key = options.getKey(view);
    if (completedKeys.has(key) || scheduledKey === key) return;
    if (inFlightKey !== null) {
      requestPending = true;
      return;
    }
    scheduleRequest(key, options.debounceMilliseconds);
  };

  return Object.freeze({
    request,
    dispose: (): void => {
      disposed = true;
      requestPending = false;
      clearScheduled();
    },
  });
};