import { describe, expect, test, vi } from "vitest";
import type { FrameLocator, Locator, Page } from "playwright";
import { asLocator, resolveAction } from "./locators.js";
import type { Action, Tier } from "./types.js";

function fakeLocator(opts: {
  count?: number;
  visible?: boolean;
  text?: string | null;
  tag?: string;
}): Locator {
  const node = {
    count: vi.fn(async () => opts.count ?? 1),
    isVisible: vi.fn(async () => opts.visible ?? true),
    textContent: vi.fn(async () => opts.text ?? null),
    and: vi.fn(() => node),
  };
  return node as unknown as Locator;
}

describe("locator ladder", () => {
  test("asLocator maps all strategies cleanly", () => {
    const calls: string[] = [];
    const sub = fakeLocator({});
    const root = {
      getByTestId: (v: string) => {
        calls.push("testid:" + v);
        return sub;
      },
      getByRole: (r: string, o?: { name?: string }) => {
        calls.push("role:" + r + ":" + (o?.name ?? ""));
        return sub;
      },
      getByLabel: (v: string) => {
        calls.push("label:" + v);
        return sub;
      },
      getByPlaceholder: (v: string) => {
        calls.push("placeholder:" + v);
        return sub;
      },
      locator: (v: string) => {
        calls.push("locator:" + v);
        return sub;
      },
      getByText: (v: string) => {
        calls.push("text:" + v);
        return sub;
      },
    } as unknown as Page;

    const tiers: Tier[] = [
      { strategy: "testid", value: "apply" },
      { strategy: "role", role: "button", name: "Apply" },
      { strategy: "label", value: "Coupon" },
      { strategy: "placeholder", value: "Code" },
      { strategy: "id", value: "coupon-btn" },
      { strategy: "text", value: "Apply", tag: "button" },
      { strategy: "css", value: "main > button" },
    ];
    for (const tier of tiers) asLocator(root, tier);

    expect(calls).toEqual([
      "testid:apply",
      "role:button:Apply",
      "label:Coupon",
      "placeholder:Code",
      'locator:[id="coupon-btn"]',
      "text:Apply",
      "locator:button",
      "locator:main > button",
    ]);
  });

  test("skips non-unique, hidden, and mismatched-CSS-fingerprint tiers", async () => {
    const ambiguous = fakeLocator({ count: 2, visible: true });
    const hidden = fakeLocator({ count: 1, visible: false });
    const wrongCss = fakeLocator({
      count: 1,
      visible: true,
      text: "Cancel order",
    });
    const uniqueText = fakeLocator({ count: 1, visible: true, text: "Apply" });

    const page = {
      getByTestId: () => ambiguous,
      getByRole: () => hidden,
      locator: (sel: string) =>
        sel === "main > button" ? wrongCss : uniqueText,
      getByText: () => uniqueText,
    } as unknown as Page;

    const action: Action = {
      id: "act_1",
      ts: 10,
      type: "click",
      locators: [
        { strategy: "testid", value: "apply" },
        { strategy: "role", role: "button", name: "Apply" },
        { strategy: "css", value: "main > button" },
        { strategy: "text", value: "Apply" },
      ],
      fingerprint: { tag: "button", text: "Apply" },
    };

    const resolved = await resolveAction(page, action, 50);
    expect(resolved?.tier).toEqual({ strategy: "text", value: "Apply" });
  });

  test("traverses frame chain and shadow path and returns undefined when unresolved", async () => {
    const hit = fakeLocator({ count: 1, visible: true });
    const shadowRoot = {
      getByTestId: () => hit,
    } as unknown as Locator;
    const frameRoot = {
      locator: (sel: string) => {
        expect(sel).toBe("x-widget");
        return shadowRoot;
      },
    } as unknown as FrameLocator;
    const page = {
      frameLocator: (sel: string) => {
        expect(sel).toBe("iframe:nth-of-type(1)");
        return frameRoot;
      },
    } as unknown as Page;

    const action: Action = {
      id: "act_2",
      ts: 20,
      type: "click",
      locators: [{ strategy: "testid", value: "inside-shadow" }],
      frame: { chain: ["iframe:nth-of-type(1)"], supported: true },
      shadowPath: ["x-widget"],
      fingerprint: { tag: "button" },
    };

    const resolved = await resolveAction(page, action, 50);
    expect(resolved?.tier).toEqual({
      strategy: "testid",
      value: "inside-shadow",
    });

    const missingPage = {
      getByTestId: () => fakeLocator({ count: 0 }),
    } as unknown as Page;
    const missing = await resolveAction(
      missingPage,
      {
        id: "act_3",
        ts: 30,
        type: "click",
        locators: [{ strategy: "testid", value: "gone" }],
        fingerprint: { tag: "button" },
      },
      20,
    );
    expect(missing).toBeUndefined();
  });
});
