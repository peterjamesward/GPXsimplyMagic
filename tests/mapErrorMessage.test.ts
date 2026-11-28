import { describe, expect, it } from "vitest";
import { getMapErrorMessage } from "../src/mapErrorMessage";

describe("MapLibre error message", () => {
  it("includes the browser-reported resource failure", () => {
    expect(getMapErrorMessage("Failed to fetch tile (HTTP 503)"))
      .toBe("Map tiles could not be loaded: Failed to fetch tile (HTTP 503)");
  });

  it("uses the fallback when the map error has no detail", () => {
    expect(getMapErrorMessage("  "))
      .toBe("Map tiles could not be loaded. Check your internet connection.");
  });
});
