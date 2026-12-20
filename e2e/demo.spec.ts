import { test, expect } from "@playwright/test";
for (const [variant, port] of [
  ["buggy", 4000],
  ["fixed", 4001],
  ["drifted", 4002],
] as const) {
  const origin = "http://127.0.0.1:" + port;
  test(variant + " coupon handling", async ({ page, request }) => {
    await request.post(origin + "/__reset", {
      data: { couponState: "expired" },
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole("button", { name: "View notebook" }).click();
    await page.getByRole("button", { name: "Add to cart" }).click();
    await page.getByRole("button", { name: "Checkout" }).click();
    await page.getByLabel("Coupon").fill("EXPIRED");
    await page
      .getByRole("button", {
        name: variant === "drifted" ? "Redeem voucher" : "Apply",
        exact: true,
      })
      .click();
    if (variant === "buggy") {
      await expect.poll(() => errors.join(" ")).toContain("discountCents");
      await expect(page.locator("body")).toHaveText("");
    } else {
      await expect(page.getByRole("status")).toHaveText("Coupon expired");
      expect(errors).toEqual([]);
    }
  });
  test(variant + " quantity handling", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/cart");
    await page.getByLabel("Quantity").selectOption("2");
    await expect(page.getByTestId("total")).toHaveText(
      variant === "buggy" ? "Total: $NaN" : "Total: $36.00",
    );
    expect(errors).toEqual([]);
  });
}
