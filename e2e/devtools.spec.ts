import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
test.use({ trace: "off" });
test("extension panel reviews a local recording, requires a temporary key and handles Gemini failures", async ({
  playwright,
}) => {
  const dir = resolve("apps/extension/dist");
  const context = await playwright.chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const manifest = JSON.parse(
      await readFile(resolve(dir, "manifest.json"), "utf8"),
    );
    expect(manifest.devtools_page).toBe("devtools.html");
    const page = await context.newPage();
    let calls = 0;
    const key = "demo-unusable-local-test";
    await context.route(
      "https://generativelanguage.googleapis.com/**",
      async (route) => {
        const request = route.request();
        calls++;
        expect(request.headers()["x-goog-api-key"]).toBe(key);
        expect(request.url()).not.toContain(key);
        expect(request.postData()).not.toMatch(
          /fixture-session|Authorization|demo-unusable|127\.0\.0\.1|EXPIRED/,
        );
        if (calls === 1) return route.fulfill({ status: 429, json: {} });
        const result = {
          rootCauseHypothesis: "Review the discount field",
          evidence: ["Step 8"],
          suggestedChecks: ["Inspect HTTP 500"],
          fixStrategy: "Validate the response first",
          verification: ["Try valid and expired coupons"],
        };
        return route.fulfill({
          json: {
            candidates: [
              { content: { parts: [{ text: JSON.stringify(result) }] } },
            ],
          },
        });
      },
    );
    await page.goto(
      "chrome-extension://" + new URL(worker.url()).host + "/panel.html",
    );
    await page.locator("#file").setInputFiles("fixtures/golden/checkout.repro");
    await expect(page.locator("#report")).toContainText("discountCents");
    await expect(page.locator("#analyze")).toBeDisabled();
    expect(calls).toBe(0);
    await page.locator("#key").fill(key);
    await page.locator("#analyze").click();
    await expect(page.locator("#notice")).toContainText("429");
    await page.locator("#analyze").click();
    await expect(page.locator("#answer")).toContainText(
      "Validate the response first",
    );
    await page.locator("#forget").click();
    await expect(page.locator("#key")).toHaveValue("");
    await expect(page.locator("#analyze")).toBeDisabled();
    await expect(page.locator("#answer")).toBeEmpty();
    expect(
      await page.evaluate(async () =>
        JSON.stringify([
          localStorage,
          sessionStorage,
          await chrome.storage.local.get(),
          await chrome.storage.session.get(),
        ]),
      ),
    ).not.toContain(key);
    expect(calls).toBe(2);
  } finally {
    await context.close();
  }
});
