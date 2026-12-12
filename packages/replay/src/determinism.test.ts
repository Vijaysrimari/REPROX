import { describe, expect, test } from "vitest";
import { buildInitScript } from "./determinism.js";

describe("determinism init script", () => {
  test("produces self-contained browser script without compiler helper references", () => {
    const code = buildInitScript({
      seed: 42,
      origin: "https://example.test",
      state: { localStorage: { k: "v" }, sessionStorage: {}, cookieNames: [] },
    });
    expect(code).not.toContain("__name");
    expect(code).toContain("Math.random");
    expect(code).toContain("randomUUID");
    expect(code).toContain("https://example.test");
  });
});
