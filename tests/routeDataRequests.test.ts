import { describe, expect, it, vi } from "vitest";
import { createRouteDataRequestSession, loadWithRetries } from "../src/routeDataRequests";

describe("route data request lifecycle", () => {
  it("aborts an old session when a new route begins", () => {
    const session = createRouteDataRequestSession();
    const first = session.begin();
    const second = session.begin();

    expect(first.signal.aborted).toBe(true);
    expect(session.isCurrent(first)).toBe(false);
    expect(session.isCurrent(second)).toBe(true);
    session.dispose();
    expect(second.signal.aborted).toBe(true);
  });

  it("retries transient failures with bounded delays", async () => {
    const load = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValue("features");
    const onRetry = vi.fn();
    const controller = new AbortController();
    const wait = vi.fn(async () => {});

    await expect(loadWithRetries(load, {
      attempts: 3,
      delayMilliseconds: (attempt) => attempt * 100,
      signal: controller.signal,
      isCurrent: () => true,
      onRetry,
      wait,
    })).resolves.toBe("features");

    expect(load).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledWith(1);
    expect(wait).toHaveBeenCalledWith(100);
  });

  it("does not retry after cancellation", async () => {
    const controller = new AbortController();
    const load = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("network"));
    controller.abort();

    await expect(loadWithRetries(load, {
      attempts: 3,
      delayMilliseconds: () => 1,
      signal: controller.signal,
      isCurrent: () => true,
      onRetry: vi.fn(),
      wait: vi.fn(async () => {}),
    })).rejects.toThrow("network");
    expect(load).toHaveBeenCalledTimes(1);
  });
});