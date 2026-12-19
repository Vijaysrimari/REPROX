import { createRequire } from "node:module";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { buildApp } from "../apps/server/src/app.js";

const { unzipSync } = createRequire(
  new URL("../apps/server/package.json", import.meta.url),
)("fflate") as { unzipSync: (data: Uint8Array) => Record<string, Uint8Array> };

test.use({ trace: "off" });

test("dashboard upload, baseline replay, verify-fix slider, and spec download", async ({
  page,
}) => {
  test.setTimeout(120000);
  const dataDir = await mkdtemp(join(tmpdir(), "reprobox-m6-e2e-"));
  const { app } = await buildApp({
    dataDir,
    allowPrivateTargets: true,
    minFreeRamMb: 1,
    logger: false,
  });

  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    await page.goto(address);
    const extDownload = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download extension" }).click();
    await expect(
      page.getByRole("dialog", { name: "Install the Chrome extension" }),
    ).toBeVisible();
    const extPath = await (await extDownload).path();
    expect(extPath).toBeTruthy();
    const extFiles = unzipSync(new Uint8Array(await readFile(extPath!)));
    expect(
      JSON.parse(Buffer.from(extFiles["defaults.json"]).toString("utf8")),
    ).toEqual({ server: "http://localhost:8787" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator(".hero h1")).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(page.locator(".hero h1")).toHaveCSS(
      "animation-name",
      "rise-in",
    );
    await expect(
      page.getByRole("heading", { name: /Reproduce the bug.*Verify the fix/i }),
    ).toBeVisible();

    const footer = page.getByRole("contentinfo");
    await footer.getByText("How it works").click();
    await expect(page.locator("#workflow-title")).toBeInViewport();
    await footer.getByText("Common questions").click();
    const question = page.locator("#faq summary").first();
    await question.focus();
    await question.press("Enter");
    await expect(page.locator("#faq details[open] p")).toBeVisible();
    await footer.getByText("Recording guide").click();
    await expect(
      page.getByRole("dialog", { name: "How ReproBox works" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await footer.getByText("Back to top").click();
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
    await page.getByRole("link", { name: "Play demo" }).click();
    await expect(page.locator(".step-timer")).toBeVisible();
    await page.getByRole("button", { name: "Pause replay" }).click();
    await expect(page.locator(".step-timer")).toHaveCount(0);
    await page.getByRole("tab", { name: "Network" }).click();
    await expect(page.getByText("POST /api/coupons/apply")).toBeVisible();
    await page.getByRole("link", { name: "New replay" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // Exercise the owner UI without configuring a real Gemini credential in CI.
    await page.route("**/api/bundles/bnd_*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), geminiEnabled: true },
      });
    });
    const upload = page.waitForResponse(
      (response) =>
        response.url() === address + "/api/bundles" &&
        response.request().method() === "POST",
    );
    await page
      .locator('input[type="file"]')
      .setInputFiles("fixtures/golden/checkout.repro");
    const { baselineRunId } = await (await upload).json();
    expect(baselineRunId).toMatch(/^run_/);

    await expect(page).toHaveURL(/\/b\/bnd_/);
    await expect(page.getByText("Save your delete token")).toBeVisible();
    await expect(page.getByText("1 secret redacted locally")).toBeVisible();
    await expect(page.getByText("8 steps")).toBeVisible();

    // Wait for baseline run to finish.
    try {
      await expect(page.getByText("Reproduced (3/3)")).toBeVisible({
        timeout: 45000,
      });
    } catch (err) {
      const runDetail = (
        await app.inject({ method: "GET", url: `/api/runs/${baselineRunId}` })
      ).json();
      throw new Error(
        `${String(err)}\nBaseline ${baselineRunId}: ${runDetail.status} ${runDetail.verdict} ${runDetail.error ?? ""}`,
      );
    }

    const report = page.getByRole("region", { name: "Developer report" });
    await expect(report).toContainText("3/3 matching runs");
    await expect(report).toContainText("discountCents");
    await expect(report).toContainText("POST /api/coupons/apply → 500");
    await report.getByRole("button", { name: "Inspect step 8" }).click();
    const reportDownload = page.waitForEvent("download");
    await report.getByRole("link", { name: "Download report" }).click();
    const reportText = await readFile(
      await (await reportDownload).path(),
      "utf8",
    );
    expect(reportText).toContain("Step 8");
    expect(reportText).not.toContain("fixture-session-only-reprobox");

    const analyze = report.getByRole("button", { name: "Explain with AI" });
    let attempts = 0;
    await page.route("**/api/bundles/*/summary", async (route) => {
      attempts++;
      if (attempts === 1)
        return route.fulfill({ json: { summary: null, reason: "quota" } });
      if (attempts === 2) return route.fulfill({ status: 403, json: {} });
      expect(route.request().headers()["x-delete-token"]).toBe("a".repeat(32));
      return route.fulfill({ json: { summary: null, reason: "timeout" } });
    });
    await analyze.click();
    await expect(report.getByRole("alert")).toContainText(
      "Gemini reached its quota",
    );
    await analyze.click();
    await expect(report.getByRole("alert")).toContainText(
      "management token was rejected",
    );
    const token = report.getByLabel("Management token");
    await token.fill("wrong-format");
    await expect(analyze).toBeDisabled();
    await token.fill("a".repeat(32));
    await analyze.click();
    await expect(report.getByRole("alert")).toContainText("10-second limit");
    await expect(report).toContainText("3/3 matching runs");
    expect(attempts).toBe(3);

    // Check Timeline, Network, Console, Spec, History tabs.
    await page.getByRole("tab", { name: "Network" }).click();
    await expect(
      page.getByText(/^POST \/api\/coupons\/apply#[a-f0-9]+$/),
    ).toBeVisible();

    await page.getByRole("tab", { name: "Console" }).click();
    await expect(page.getByText("Normalized Failure Signature")).toBeVisible();
    await expect(
      page.locator("h3 + pre").filter({ hasText: "discountCents" }).first(),
    ).toBeVisible();

    await page.getByRole("tab", { name: "Spec" }).click();
    await expect(
      page.locator("pre").filter({ hasText: "BASE_URL" }),
    ).toBeVisible();

    // Download .repro and repro.spec.ts zip.
    const specDlPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "repro.spec.ts (.zip)" }).click();
    const specDl = await specDlPromise;
    const specPath = await specDl.path();
    expect(specPath).toBeTruthy();
    const zipBytes = await readFile(specPath!);
    expect(zipBytes.subarray(0, 2).toString("utf8")).toBe("PK");

    // Trigger Verify Fix against fixed demo-shop (4001).
    await page.getByLabel("Target URL").fill("http://127.0.0.1:4001");
    await page.getByRole("button", { name: "Verify Fix" }).click();

    await expect(page).toHaveURL(/\/r\/run_/);
    await expect(page.getByText("Verified Fixed")).toBeVisible({
      timeout: 45000,
    });
    await expect(
      page.getByRole("heading", { name: "Before / After Comparison" }),
    ).toBeVisible();
    await expect(page.locator("#split-slider")).toBeVisible();
  } finally {
    // Release the dashboard's event stream and resource connections before
    // Fastify waits for outstanding requests during shutdown.
    await page.close();
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
