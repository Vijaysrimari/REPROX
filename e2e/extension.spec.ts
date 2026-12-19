import { expect, test } from "@playwright/test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { audit, ReproBundle } from "../packages/shared/src/index.js";
import { buildApp } from "../apps/server/src/app.js";

test.use({ trace: "off" });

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

test("extension popup runs upload, baseline, prune, verify-fix, spec download, and dashboard handoff", async ({
  playwright,
}) => {
  test.setTimeout(150000);
  const dataDir = await mkdtemp(join(tmpdir(), "reprobox-ext-srv-"));
  const { app } = await buildApp({
    dataDir,
    allowPrivateTargets: true,
    minFreeRamMb: 1,
    logger: false,
  });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const extension = resolve("apps/extension/dist");
  const profile = await mkdtemp(join(tmpdir(), "reprobox-ext-flow-"));
  const context = await playwright.chromium.launchPersistentContext(profile, {
    channel: "chromium",
    args: [
      "--disable-extensions-except=" + extension,
      "--load-extension=" + extension,
    ],
  });

  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const baseUrl = "chrome-extension://" + new URL(worker.url()).host;

    const options = await context.newPage();
    // Hold the real packaged defaults request until we check the loading state.
    await options.addInitScript(() => {
      const fetchResource = window.fetch;
      window.fetch = async (...args) => {
        if (String(args[0]) === chrome.runtime.getURL("defaults.json")) {
          document.documentElement.dataset.loadingDefaults = "true";
          await new Promise<void>((resolve) =>
            window.addEventListener("resume-defaults", () => resolve(), {
              once: true,
            }),
          );
        }
        return fetchResource(...args);
      };
    });
    await options.goto(baseUrl + "/options.html");
    const server = options.getByLabel("Upload server");
    const save = options.getByRole("button", { name: "Save" });
    await expect(options.locator("html")).toHaveAttribute(
      "data-loading-defaults",
      "true",
    );
    await expect(server).toBeDisabled();
    await expect(save).toBeDisabled();
    await options.evaluate(() =>
      window.dispatchEvent(new Event("resume-defaults")),
    );
    await expect(server).toHaveValue("http://localhost:8787");
    await server.fill(address);
    await save.click();
    await expect(options.getByRole("status")).toHaveText("Saved");
    expect(
      await worker.evaluate(
        async () => (await chrome.storage.local.get("server")).server,
      ),
    ).toBe(address);
    await options.close();

    const tab = await context.newPage();
    await tab.goto("http://127.0.0.1:4000");
    const tabId = await worker.evaluate(
      async () =>
        (await chrome.tabs.query({ url: "http://127.0.0.1:4000/*" }))[0].id,
    );
    const popup = await context.newPage();
    await popup.goto(baseUrl + "/popup.html?tab=" + tabId);
    await popup.getByRole("button", { name: "Reload and record" }).click();
    await expect(popup.locator("#stop")).toBeVisible();

    await tab.bringToFront();
    await tab.getByRole("button", { name: "View notebook" }).click();
    await tab.getByRole("button", { name: "Add to cart" }).click();
    await tab.getByRole("button", { name: "Checkout" }).click();
    await tab.getByLabel("Coupon").fill("EXPIRED");
    const crash = tab.waitForEvent("pageerror");
    await tab.getByRole("button", { name: "Apply", exact: true }).click();
    await crash;

    await popup.bringToFront();
    await popup.getByRole("button", { name: "Stop recording" }).click();
    await expect(popup.locator("#status")).toHaveText("Recording ready.");

    const upload = popup.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url() === address + "/api/bundles",
      { timeout: 10000 },
    );
    await popup.getByRole("button", { name: "Upload" }).click();
    expect((await upload).status()).toBe(201);
    await expect(popup.locator("#status")).toHaveText("Recording uploaded.");
    await expect(popup.locator("#server-panel")).toBeVisible();
    await expect(popup.locator("#run-badge")).toHaveText("Reproduced (3/3)", {
      timeout: 60000,
    });
    expect(await popup.evaluate(() => document.body.scrollWidth)).toBe(360);

    await popup.getByRole("button", { name: "Prune steps" }).click();
    await expect(popup.locator("#run-kind")).toHaveText("Prune");
    await expect(popup.locator("#run-badge")).toHaveText("Reproduced (3/3)", {
      timeout: 90000,
    });
    await expect(popup.locator("#steps")).toContainText("→");

    await popup
      .getByLabel("Verify a patched build")
      .fill("http://127.0.0.1:4001");
    await popup.getByRole("button", { name: "Verify Fix" }).click();
    await expect(popup.locator("#run-kind")).toHaveText("Verify Stubbed");
    await expect(popup.locator("#run-badge")).toHaveText("Verified Fixed", {
      timeout: 60000,
    });

    const specDl = popup.waitForEvent("download");
    await popup.getByRole("button", { name: "repro.spec.ts (.zip)" }).click();
    const specFile = await (await specDl).path();
    expect((await readFile(specFile!)).subarray(0, 2).toString("utf8")).toBe(
      "PK",
    );

    const dashPagePromise = context.waitForEvent("page");
    await popup.getByRole("button", { name: "Open full dashboard" }).click();
    const dash = await dashPagePromise;
    await dash.waitForLoadState("domcontentloaded");
    await expect(dash).toHaveURL(/\/b\/bnd_[^#]+$/);
    await expect(
      dash.getByRole("button", { name: "Verify Fix" }),
    ).toBeVisible();
    await dash.close();
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
