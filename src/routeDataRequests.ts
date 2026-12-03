export type RequestSessionToken = Readonly<{ id: number; signal: AbortSignal }>;

export type RouteDataRequestSession = Readonly<{
  begin: () => RequestSessionToken;
  isCurrent: (token: RequestSessionToken) => boolean;
  dispose: () => void;
}>;

export const createRouteDataRequestSession = (): RouteDataRequestSession => {
  let id = 0;
  let controller: AbortController | null = null;

  return Object.freeze({
    begin: (): RequestSessionToken => {
      controller?.abort();
      controller = new AbortController();
      id += 1;
      return Object.freeze({ id, signal: controller.signal });
    },
    isCurrent: (token: RequestSessionToken): boolean => token.id === id && !token.signal.aborted,
    dispose: (): void => {
      controller?.abort();
      controller = null;
      id += 1;
    },
  });
};

export type RetryRequestOptions = Readonly<{
  attempts: number;
  delayMilliseconds: (attempt: number) => number;
  signal: AbortSignal;
  isCurrent: () => boolean;
  onRetry: (attempt: number) => void;
  wait?: (milliseconds: number) => Promise<void>;
}>;

const waitForRetry = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds));

export const loadWithRetries = async <T>(
  load: () => Promise<T>,
  options: RetryRequestOptions,
): Promise<T> => {
  const wait = options.wait ?? waitForRetry;
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    try {
      const result = await load();
      if (options.signal.aborted || !options.isCurrent()) throw new DOMException("Request was superseded.", "AbortError");
      return result;
    } catch (error) {
      if (options.signal.aborted || !options.isCurrent() || attempt === options.attempts) throw error;
      options.onRetry(attempt);
      await wait(options.delayMilliseconds(attempt));
      if (options.signal.aborted || !options.isCurrent()) throw new DOMException("Request was superseded.", "AbortError");
    }
  }
  throw new Error("Request retry policy completed without a result.");
};