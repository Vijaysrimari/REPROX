import type { FrameLocator, Locator, Page } from "playwright";
import type { Action, Tier } from "./types.js";

export function asLocator(
  root: Page | FrameLocator | Locator,
  tier: Tier,
): Locator {
  switch (tier.strategy) {
    case "testid":
      return root.getByTestId(tier.value);
    case "role":
      return root.getByRole(tier.role as Parameters<Page["getByRole"]>[0], {
        name: tier.name,
        exact: true,
      });
    case "label":
      return root.getByLabel(tier.value, { exact: true });
    case "placeholder":
      return root.getByPlaceholder(tier.value, { exact: true });
    case "id":
      return root.locator("[id=" + JSON.stringify(tier.value) + "]");
    case "text":
      return root
        .getByText(tier.value, { exact: true })
        .and(root.locator(tier.tag ?? "*"));
    case "css":
      return root.locator(tier.value);
  }
}

export async function resolveAction(
  page: Page,
  action: Action,
  timeout: number,
): Promise<{ node: Locator; tier: Tier } | undefined> {
  let root: Page | FrameLocator | Locator = page;
  for (const frame of action.frame?.chain ?? []) {
    root = root.frameLocator(frame);
  }
  for (const shadow of action.shadowPath ?? []) {
    root = root.locator(shadow);
  }

  const end = Date.now() + timeout;
  do {
    for (const tier of action.locators) {
      const node = asLocator(root, tier);
      if ((await node.count()) !== 1 || !(await node.isVisible())) continue;
      if (tier.strategy === "css" && action.fingerprint.text) {
        const text = (await node.textContent())
          ?.trim()
          .replace(/\s+/g, " ")
          .slice(0, 60);
        if (text !== action.fingerprint.text) continue;
      }
      return { node, tier };
    }
    if (Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  } while (Date.now() < end);
  return undefined;
}
