import { expect, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ReproBundle } from "../packages/shared/src/index.js";

export async function recordWithExtension(
  playwright: PlaywrightWorkerArgs["playwright"],
  startUrl: string,
  outFile: string,
  drive: (
    tab: Page,
    markElement: (clickTarget: () => Promise<void>) => Promise<void>,
  ) => Promise<void>,
): Promise<{ bundle: ReproBundle; raw: string }> {
  const extension = resolve("apps/extension/dist");
  const profile = await mkdtemp(join(tmpdir(), "reprobox-predeploy-ext-"));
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
    const tab = await context.newPage();
    await tab.goto(startUrl);

    const popup = await context.newPage();
    const tabId = await worker.evaluate(async (target) => {
      const tabs = await chrome.tabs.query({});
      const match = tabs.find((t) => (t.url ?? "").startsWith(target));
      if (!match?.id) throw new Error("Tab not found for " + target);
      return match.id;
    }, new URL(startUrl).origin);

    await popup.goto(
      "chrome-extension://" +
        new URL(worker.url()).host +
        "/popup.html?tab=" +
        tabId,
    );
    await popup.getByRole("button", { name: "Reload and record" }).click();
    await expect(popup.locator("#stop")).toBeVisible();

    await tab.bringToFront();
    await expect(tab.locator("aside")).toBeAttached();

    const markElement = async (clickTarget: () => Promise<void>) => {
      const overlay = tab.locator("aside");
      const rect = await overlay.boundingBox();
      if (!rect) throw new Error("Recording overlay missing");
      await overlay.click({
        position: { x: rect.width * 0.51, y: rect.height / 2 },
      });
      await clickTarget();
    };

    await drive(tab, markElement);

    await popup.bringToFront();
    await popup.getByRole("button", { name: "Stop recording" }).click();
    await expect(popup.locator("#status")).toHaveText("Recording ready.");

    const downloadPromise = popup.waitForEvent("download");
    await popup.getByRole("button", { name: "Download .repro" }).click();
    await (await downloadPromise).saveAs(outFile);

    const raw = await readFile(outFile, "utf8");
    const bundle = ReproBundle.parse(JSON.parse(raw));
    return { bundle, raw };
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}
