import { describe, expect, test } from "vitest";
import type { Page } from "playwright";
import { observe, signatureMatches } from "./oracle.js";

function fakePage(opts: {
  bodyText?: string;
  targetText?: string;
  targetVisible?: boolean;
}): Page {
  return {
    locator: (sel: string) => ({
      count: async () => 1,
      isVisible: async () => opts.targetVisible ?? true,
      innerText: async () =>
        sel === "body" ? (opts.bodyText ?? "") : (opts.targetText ?? ""),
      and: function () {
        return this;
      },
    }),
    getByTestId: () => ({
      count: async () => 1,
      isVisible: async () => opts.targetVisible ?? true,
      innerText: async () => opts.targetText ?? "",
    }),
  } as unknown as Page;
}

describe("oracle signature matching and observation", () => {
  test("matches normalized signatures across dynamic URLs, line numbers, and chunks", () => {
    expect(
      signatureMatches(
        "TypeError: Cannot read properties of undefined (reading 'discountCents') at https://a.test/assets/index.a1b2c3.js:12:44",
        "TypeError: Cannot read properties of undefined (reading 'discountCents') at http://127.0.0.1:4000/assets/index.fed987.js:1:900",
      ),
    ).toBe(true);
    expect(
      signatureMatches(
        "TypeError: Cannot read properties of undefined (reading 'discountCents') at De ()",
        "TypeError: Cannot read properties of undefined (reading 'discountCents')",
      ),
    ).toBe(true);
    expect(signatureMatches("", "TypeError: boom")).toBe(false);
    expect(signatureMatches("ReferenceError: x", "TypeError: y")).toBe(false);
    expect(
      signatureMatches(
        'ERROR {"message":"Unauthorized"}',
        "ERROR {message: Unauthorized}",
      ),
    ).toBe(true);
  });

  test("requires all captured oracle parts and falls back to failedRequests only when needed", async () => {
    const page = fakePage({
      bodyText: "Cart Total: $NaN",
      targetText: "Total: $NaN",
    });

    const domHit = await observe(
      page,
      {
        failedRequests: [
          { method: "POST", path: "/api/coupons/apply", status: 500 },
        ],
        domAssertion: {
          locators: [{ strategy: "testid", value: "total" }],
          kind: "badText",
          observedText: "Total: $NaN",
        },
      },
      [],
      [],
    );
    expect(domHit.hit).toBe(true);
    expect(domHit.oracleParts).toEqual({
      signature: false,
      dom: true,
      requests: false,
    });

    const partial = await observe(
      page,
      {
        signature: "TypeError: boom",
        failedRequests: [],
        domAssertion: {
          locators: [{ strategy: "testid", value: "total" }],
          kind: "badText",
          observedText: "Total: $NaN",
        },
      },
      [],
      [],
    );
    expect(partial.hit).toBe(false);
    expect(partial.partial).toBe(true);

    const requestOnly = await observe(
      page,
      {
        failedRequests: [
          { method: "POST", path: "/api/coupons/apply", status: 500 },
        ],
      },
      [],
      [{ method: "POST", path: "/api/coupons/apply", status: 500 }],
    );
    expect(requestOnly.hit).toBe(true);
    expect(requestOnly.oracleParts.requests).toBe(true);
  });
});
