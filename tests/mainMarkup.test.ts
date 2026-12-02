import { describe, expect, it } from "vitest";
import html from "../index.html?raw";
import mainSource from "../src/main.ts?raw";

describe("application markup", () => {
  it("includes every element queried by the application bootstrap", () => {
    const queriedIds = [...mainSource.matchAll(/querySelector<[^>]+>\("#([^\"]+)"\)/g)]
      .map(([, id]) => id)
      .filter((id): id is string => id !== undefined);
    const missingIds = [...new Set(queriedIds)].filter((id) => !html.includes(`id="${id}"`));

    expect(missingIds).toEqual([]);
  });
});