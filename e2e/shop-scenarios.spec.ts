import { expect, test, type Page } from "@playwright/test";
import { runBundle } from "../packages/replay/src/index.js";
import { audit } from "../packages/shared/src/index.js";
import { recordWithExtension } from "./record-extension.js";

const buggy = "http://127.0.0.1:4000";
const fixed = "http://127.0.0.1:4001";
const cases = [
  {
    name: "search spacing",
    path: "/",
    async drive(page: Page) {
      await page.getByRole("button", { name: "View notebook" }).waitFor();
      await page.getByLabel("Search products").fill("Field  notebook");
      return page.getByTestId("search-count");
    },
    broken: "0 products",
    corrected: "1 product",
  },
  {
    name: "leading zero ZIP",
    path: "/checkout",
    async drive(page: Page) {
      await page.getByLabel("ZIP code").fill("02139");
      await page.getByRole("button", { name: "Estimate shipping" }).click();
      return page.getByTestId("shipping");
    },
    broken: "Shipping: $8.00",
    corrected: "Shipping: $4.50",
  },
  {
    name: "orders across New Year",
    path: "/orders",
    async drive(page: Page) {
      await page.getByRole("button", { name: "Newest first" }).click();
      return page.getByTestId("first-order");
    },
    broken: "Order #102 · 12/31/2025",
    corrected: "Order #103 · 01/02/2026",
  },
];

for (const scenario of cases) {
  test(
    scenario.name + " records, reproduces and verifies",
    async ({ playwright, browser, page }, info) => {
      test.setTimeout(90000);
      const { bundle } = await recordWithExtension(
        playwright,
        buggy + scenario.path,
        info.outputPath("shop.repro"),
        async (tab, mark) => {
          const value = await scenario.drive(tab);
          await expect(value).toHaveText(scenario.broken);
          await mark(() => value.click());
        },
      );
      expect(audit(bundle)).toEqual([]);
      expect(bundle.failureOracle.domAssertion?.observedText).toBe(
        scenario.broken,
      );
      const baseline = await runBundle(bundle, { mode: "reproduce", browser });
      expect(
        baseline.status,
        JSON.stringify(baseline.perRun.map((run) => run.warnings)),
      ).toBe("REPRODUCED");
      expect(baseline.perRun.filter((run) => run.hit)).toHaveLength(3);
      const result = await runBundle(bundle, {
        mode: "verify-stubbed",
        targetUrl: fixed,
        browser,
        baseline,
      });
      expect(result.status).toBe("VERIFIED_FIXED");
      await page.goto(fixed + scenario.path);
      await expect(await scenario.drive(page)).toHaveText(scenario.corrected);
    },
  );
}

for (const origin of [buggy, fixed]) {
  test("normal purchases and delivery at " + origin, async ({ page }) => {
    await page.goto(origin);
    await page.getByLabel("Search products").fill("pencil");
    await page.getByRole("button", { name: "View pencil" }).click();
    await page.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("button", { name: "Checkout" }).click();
    await expect(page.getByTestId("total")).toHaveText("Total: $6.50");
    await page.getByLabel("Coupon").fill("SAVE2");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("total")).toHaveText("Total: $4.50");
    await page.getByLabel("ZIP code").fill("10001");
    await page.getByRole("button", { name: "Estimate shipping" }).click();
    await expect(page.getByTestId("total")).toHaveText("Total: $12.50");
    await page.getByRole("button", { name: "Place demo order" }).click();
    await expect(page.getByRole("status")).toContainText("Order #104");
    await page.reload();
    await page.getByRole("button", { name: "Orders", exact: true }).click();
    await expect(
      page.getByRole("article").filter({ hasText: "Order #104" }),
    ).toContainText("Graphite pencil · $12.50");
  });
}
