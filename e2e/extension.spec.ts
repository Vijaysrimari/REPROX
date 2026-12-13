import { expect, test } from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { audit, ReproBundle } from "../packages/shared/src/index.js";
for (const scenario of ["checkout", "quantity"] as const)
  test(
    "extension exports " + scenario + " from a real tab",
    async ({ playwright }, info) => {
      const extension = resolve("apps/extension/dist"),
        profile = await mkdtemp(join(tmpdir(), "reprobox-chromium-"));
      const context = await playwright.chromium.launchPersistentContext(
        profile,
        {
          channel: "chromium",
          args: [
            "--disable-extensions-except=" + extension,
            "--load-extension=" + extension,
          ],
        },
      );
      try {
        const worker =
          context.serviceWorkers()[0] ??
          (await context.waitForEvent("serviceworker"));
        const tab = await context.newPage();
        await tab.goto("http://127.0.0.1:4000");
        const popup = await context.newPage();
        const tabId = await worker.evaluate(
          async () =>
            (await chrome.tabs.query({ url: "http://127.0.0.1:4000/*" }))[0].id,
        );
        await popup.goto(
          "chrome-extension://" +
            new URL(worker.url()).host +
            "/popup.html?tab=" +
            tabId,
        );
        await expect(popup.locator("#status")).toHaveText("Record a bug.");
        const initialTheme = await popup
          .locator("html")
          .evaluate((el) => el.classList.contains("dark"));
        await popup.getByRole("button", { name: "Toggle color theme" }).click();
        await popup.reload();
        expect(
          await popup
            .locator("html")
            .evaluate((el) => el.classList.contains("dark")),
        ).toBe(!initialTheme);
        await popup.emulateMedia({ reducedMotion: "reduce" });
        await popup.getByRole("button", { name: "Reload and record" }).click();
        await expect(popup.locator("#stop")).toBeVisible();
        await popup.reload();
        await expect(popup.locator("#elapsed")).toHaveText(/^\d{2,}:\d{2}$/);
        await expect(popup.locator(".clock i")).toHaveCSS(
          "animation-name",
          "none",
        );
        await tab.bringToFront();
        await expect(tab.locator("aside")).toBeAttached();
        if (scenario === "checkout") {
          const bar = tab.locator("aside");
          const rect = await bar.boundingBox();
          if (!rect) throw new Error("Recording toolbar missing");
          await tab.mouse.move(rect.x + 15, rect.y + rect.height / 2);
          await tab.mouse.down();
          await tab.mouse.move(80, rect.y - 30, { steps: 6 });
          await tab.mouse.up();
          await expect
            .poll(async () => (await bar.boundingBox())?.x)
            .toBeLessThan(100);
          await bar.click({
            position: { x: rect.width * 0.51, y: rect.height / 2 },
          });
          await tab.keyboard.press("Escape");
          const stepCount = await worker.evaluate(
            async () =>
              (await chrome.storage.session.get("recording")).recording.count,
          );
          expect(stepCount).toBe(0);
        }
        await tab.getByRole("button", { name: "View notebook" }).click();
        await tab.getByRole("button", { name: "Add to cart" }).click();
        if (scenario === "checkout") {
          await tab.getByRole("button", { name: "Checkout" }).click();
          await tab.getByLabel("Coupon").fill("EXPIRED");
          const crash = tab.waitForEvent("pageerror");
          await tab.getByRole("button", { name: "Apply", exact: true }).click();
          expect((await crash).message).toContain("discountCents");
        } else {
          await tab.getByLabel("Quantity").press("ArrowDown");
          const total = tab.getByTestId("total");
          await expect(total).toHaveText("Total: $NaN");
          // Closed-shadow recording controls are operated through the rendered browser UI.
          const overlay = tab.locator("aside");
          const rect = await overlay.boundingBox();
          if (!rect) throw new Error("Recording controls missing");
          await overlay.click({
            position: { x: rect.width * 0.51, y: rect.height / 2 },
          });
          await total.click();
        }
        await popup.bringToFront();
        await popup.getByRole("button", { name: "Stop recording" }).click();
        await expect(tab.locator("aside")).toHaveCount(0);
        await expect(popup.locator("#status")).toHaveText("Recording ready.");
        const download = popup.waitForEvent("download");
        await popup.getByRole("button", { name: "Download .repro" }).click();
        const file = info.outputPath(scenario + ".repro");
        await (await download).saveAs(file);
        const raw = await readFile(file, "utf8"),
          bundle = ReproBundle.parse(JSON.parse(raw));
        await expect(popup.locator("#steps")).toHaveText(
          String(bundle.actions.length),
        );
        await expect(popup.locator("#redacted")).toHaveText(
          String(bundle.meta.redactionCount),
        );
        await expect(popup.locator("#requests")).toHaveText(
          String(bundle.networkStubs.flatMap((stub) => stub.sequence).length),
        );
        await expect(popup.locator("#errors")).toHaveText(
          scenario === "checkout" ? "2" : "0",
        );
        expect(await popup.evaluate(() => document.body.scrollWidth)).toBe(360);
        expect(raw).not.toContain("fixture-session-only-reprobox");
        expect(audit(bundle)).toEqual([]);
        expect(bundle.networkStubs.map((stub) => stub.urlPattern)).toEqual(
          expect.arrayContaining(["/api/stock", "/graphql"]),
        );
        if (scenario === "checkout") {
          expect(
            bundle.actions.some(
              (a) => a.type === "fill" && a.value === "EXPIRED",
            ),
          ).toBe(true);
          expect(bundle.failureOracle.signature).toContain("discountCents");
          expect(
            bundle.networkStubs.some(
              (s) =>
                s.urlPattern === "/api/coupons/apply" &&
                s.sequence.some((r) => r.status === 500),
            ),
          ).toBe(true);
        } else {
          expect(
            bundle.actions.some(
              (action) => action.type === "select" && action.value === "2",
            ),
          ).toBe(true);
          expect(bundle.failureOracle.domAssertion?.observedText).toBe(
            "Total: $NaN",
          );
          expect(bundle.failureOracle.signature).toBeUndefined();
        }
      } finally {
        await context.close();
        await rm(profile, { recursive: true, force: true });
      }
    },
  );
