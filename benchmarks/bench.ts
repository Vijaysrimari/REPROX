import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { ReproBundle, type Status } from "../packages/shared/src/index.js";
import {
  exportSpec,
  pruneBundle,
  runBundle,
  type RunResult,
} from "../packages/replay/src/index.js";
import { startConduitMini } from "./real-apps/conduit-mini.js";

export type FailureCause =
  | "none"
  | "locator"
  | "stub-match"
  | "timing"
  | "auth"
  | "frame"
  | "ssr"
  | "asset-drift"
  | "other";

export interface BenchmarkEntry {
  name: string;
  category: "self-hosted" | "public-live";
  url: string;
  recordedSteps: number;
  prunedSteps: number | null;
  redactionCount: number;
  reproduceVerdict: Status | "RECORD_ERROR";
  reproduceHits: string;
  verifyVerdict: Status | "N/A";
  specVerified: boolean | null;
  failureCause: FailureCause;
  durationMs: number;
  notes: string;
}

function classifyFailure(
  verdict: Status | "RECORD_ERROR",
  expected: Status,
  runResult?: RunResult,
): FailureCause {
  if (verdict === expected) return "none";
  if (verdict === "LOCATOR_DRIFT") return "locator";
  if (verdict === "AUTH_REQUIRED") return "auth";
  if (verdict === "UNSUPPORTED_FRAME") return "frame";
  if (verdict === "RECORD_ERROR") return "other";
  if (runResult?.perRun.some((r) => r.unmatchedRequests.length > 0)) {
    return "stub-match";
  }
  if (runResult?.warnings.some((w) => /timed? out|timeout/i.test(w))) {
    return "timing";
  }
  return "other";
}

async function waitReady(url: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* Waiting */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function ensureDemoShop(): Promise<(() => Promise<void>) | undefined> {
  try {
    const res = await fetch("http://127.0.0.1:4002");
    if (res.ok) return undefined;
  } catch {
    /* Start locally */
  }
  const child: ChildProcess = spawn(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["demo"],
    {
      stdio: "ignore",
      shell: process.platform === "win32",
    },
  );
  await waitReady("http://127.0.0.1:4002");
  return async () => {
    child.kill();
  };
}

async function recordWithExtension(
  targetUrl: string,
  drive: (tab: Page, overlayMark: () => Promise<void>) => Promise<void>,
): Promise<ReproBundle> {
  const extension = resolve("apps/extension/dist");
  const profile = await mkdtemp(join(tmpdir(), "reprobox-bench-ext-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    const tab = await context.newPage();
    await tab.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
    const popup = await context.newPage();
    const tabId = await worker.evaluate(
      async (u) => {
        const tabs = await chrome.tabs.query({});
        const match =
          tabs.find((t) => t.url?.startsWith(new URL(u).origin)) ?? tabs[0];
        return match.id;
      },
      targetUrl,
    );
    await popup.goto(
      `chrome-extension://${new URL(worker.url()).host}/popup.html?tab=${tabId}`,
    );
    await popup.getByRole("button", { name: "Reload and record" }).click();
    await popup.locator("#stop").waitFor({ state: "visible", timeout: 10000 });

    await tab.bringToFront();
    await tab.locator("aside").waitFor({ state: "attached", timeout: 10000 });
    await tab.waitForTimeout(500);

    const markMode = async () => {
      const overlay = tab.locator("aside");
      const rect = await overlay.boundingBox();
      if (!rect) throw new Error("Overlay missing");
      await overlay.click({
        position: { x: rect.width * 0.51, y: rect.height / 2 },
      });
    };

    await drive(tab, markMode);
    await tab.waitForTimeout(400);

    await popup.bringToFront();
    await popup.getByRole("button", { name: "Stop recording" }).click();
    await popup
      .locator("#status")
      .filter({ hasText: "Recording ready." })
      .waitFor({ timeout: 10000 });

    const downloadPromise = popup.waitForEvent("download");
    await popup.getByRole("button", { name: "Download .repro" }).click();
    const download = await downloadPromise;
    const dlPath = await download.path();
    if (!dlPath) throw new Error("Download path missing");
    return ReproBundle.parse(JSON.parse(await readFile(dlPath, "utf8")));
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function runBenchmarkCase(
  browser: Browser,
  opts: {
    name: string;
    category: "self-hosted" | "public-live";
    url: string;
    loadOrRecord: () => Promise<ReproBundle>;
    expectedReproduce: Status;
    verifyUrl?: string;
    expectedVerify?: Status;
    shouldPrune?: boolean;
    shouldExportCheck?: boolean;
  },
): Promise<BenchmarkEntry> {
  const started = Date.now();
  let bundle: ReproBundle;
  try {
    bundle = await opts.loadOrRecord();
  } catch (error) {
    return {
      name: opts.name,
      category: opts.category,
      url: opts.url,
      recordedSteps: 0,
      prunedSteps: null,
      redactionCount: 0,
      reproduceVerdict: "RECORD_ERROR",
      reproduceHits: "0/3",
      verifyVerdict: "N/A",
      specVerified: null,
      failureCause: "other",
      durationMs: Date.now() - started,
      notes: `Record failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const base = await runBundle(bundle, {
    mode: "reproduce",
    browser,
    runs: 3,
  });
  const hits = `${base.perRun.filter((r) => r.hit).length}/${base.perRun.length}`;

  let prunedSteps: number | null = null;
  let activeBundle = bundle;
  let activeBase = base;
  if (opts.shouldPrune && base.status === "REPRODUCED") {
    try {
      const pruned = await pruneBundle(bundle, { browser });
      prunedSteps = pruned.report.after;
      activeBundle = pruned.bundle;
      activeBase = pruned.baseline;
    } catch {
      prunedSteps = null;
    }
  }

  let verifyVerdict: Status | "N/A" = "N/A";
  let verifyResult: RunResult | undefined;
  if (opts.verifyUrl && activeBase.status === "REPRODUCED") {
    verifyResult = await runBundle(activeBundle, {
      mode: "verify-stubbed",
      targetUrl: opts.verifyUrl,
      browser,
      baseline: activeBase,
      runs: 3,
    });
    verifyVerdict = verifyResult.status;
  }

  let specVerified: boolean | null = null;
  if (opts.shouldExportCheck && opts.verifyUrl && activeBase.status === "REPRODUCED") {
    const tmpOut = await mkdtemp(join(tmpdir(), "reprobox-bench-exp-"));
    try {
      const exp = await exportSpec(activeBundle, {
        outDir: tmpOut,
        baseline: activeBase,
        checkAgainst: opts.verifyUrl,
        selfCheck: true,
      });
      specVerified = exp.manifest.verified;
    } finally {
      await rm(tmpOut, { recursive: true, force: true });
    }
  }

  let cause: FailureCause = classifyFailure(
    base.status,
    opts.expectedReproduce,
    base,
  );
  if (
    cause === "none" &&
    opts.expectedVerify &&
    verifyVerdict !== "N/A" &&
    verifyVerdict !== opts.expectedVerify
  ) {
    cause = classifyFailure(verifyVerdict, opts.expectedVerify, verifyResult);
  }

  return {
    name: opts.name,
    category: opts.category,
    url: opts.url,
    recordedSteps: bundle.actions.length,
    prunedSteps,
    redactionCount: bundle.meta.redactionCount,
    reproduceVerdict: base.status,
    reproduceHits: hits,
    verifyVerdict,
    specVerified,
    failureCause: cause,
    durationMs: Date.now() - started,
    notes: base.warnings.slice(0, 2).join("; "),
  };
}

function renderMarkdown(
  entries: BenchmarkEntry[],
  generatedAt: string,
): string {
  const reproducedCount = entries.filter(
    (e) => e.reproduceVerdict === "REPRODUCED",
  ).length;
  const lines = [
    "# ReproBox Benchmark Results",
    "",
    `Generated: ${generatedAt} · Sample size: ${entries.length} scenarios (${reproducedCount}/${entries.length} baseline REPRODUCED)`,
    "",
    "| Scenario | Type | Steps (Orig → Pruned) | Redacted | Baseline | Verify | Spec Check | Failure Cause | Duration |",
    "| --- | --- | --- | ---: | --- | --- | --- | --- | ---: |",
  ];
  for (const e of entries) {
    const steps =
      e.prunedSteps !== null
        ? `${e.recordedSteps} → ${e.prunedSteps}`
        : `${e.recordedSteps} → -`;
    const spec =
      e.specVerified === null ? "N/A" : e.specVerified ? "VERIFIED" : "UNVERIFIED";
    lines.push(
      `| ${e.name} | ${e.category} | ${steps} | ${e.redactionCount} | ${e.reproduceVerdict} (${e.reproduceHits}) | ${e.verifyVerdict} | ${spec} | ${e.failureCause} | ${(e.durationMs / 1000).toFixed(1)}s |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const stopDemo = await ensureDemoShop();
  const conduit = await startConduitMini();
  const browser = await chromium.launch({ headless: true });

  try {
    const results: BenchmarkEntry[] = [];

    results.push(
      await runBenchmarkCase(browser, {
        name: "Demo Shop: Checkout 500 Crash",
        category: "self-hosted",
        url: "http://127.0.0.1:4000/",
        loadOrRecord: async () =>
          ReproBundle.parse(
            JSON.parse(await readFile("fixtures/golden/checkout.repro", "utf8")),
          ),
        expectedReproduce: "REPRODUCED",
        verifyUrl: "http://127.0.0.1:4001",
        expectedVerify: "VERIFIED_FIXED",
        shouldPrune: true,
        shouldExportCheck: true,
      }),
    );

    results.push(
      await runBenchmarkCase(browser, {
        name: "Demo Shop: Silent $NaN Bug",
        category: "self-hosted",
        url: "http://127.0.0.1:4000/",
        loadOrRecord: async () =>
          ReproBundle.parse(
            JSON.parse(await readFile("fixtures/golden/quantity.repro", "utf8")),
          ),
        expectedReproduce: "REPRODUCED",
        verifyUrl: "http://127.0.0.1:4001",
        expectedVerify: "VERIFIED_FIXED",
        shouldPrune: true,
        shouldExportCheck: true,
      }),
    );

    results.push(
      await runBenchmarkCase(browser, {
        name: "Demo Shop: Drifted Locator",
        category: "self-hosted",
        url: "http://127.0.0.1:4000/",
        loadOrRecord: async () =>
          ReproBundle.parse(
            JSON.parse(await readFile("fixtures/golden/checkout.repro", "utf8")),
          ),
        expectedReproduce: "REPRODUCED",
        verifyUrl: "http://127.0.0.1:4002",
        expectedVerify: "LOCATOR_DRIFT",
        shouldPrune: false,
      }),
    );

    results.push(
      await runBenchmarkCase(browser, {
        name: "Conduit Mini: Shadow DOM + XHR + SSR",
        category: "self-hosted",
        url: conduit.buggyUrl,
        loadOrRecord: () =>
          recordWithExtension(conduit.buggyUrl, async (tab) => {
            await tab.getByPlaceholder("Write a comment...").fill("TRIGGER_500");
            const crash = tab.waitForEvent("pageerror");
            await tab.getByTestId("post-comment").click();
            await crash;
          }),
        expectedReproduce: "REPRODUCED",
        verifyUrl: conduit.fixedUrl,
        expectedVerify: "VERIFIED_FIXED",
        shouldPrune: true,
        shouldExportCheck: true,
      }),
    );

    if (process.argv.includes("--local")) {
      console.log(renderMarkdown(results, new Date().toISOString()));
      if (results.some(entry => entry.failureCause !== "none" || entry.specVerified === false)) process.exitCode = 1;
      return;
    }

    results.push(
      await runBenchmarkCase(browser, {
        name: "Playwright TodoMVC (public)",
        category: "public-live",
        url: "https://demo.playwright.dev/todomvc/",
        loadOrRecord: () =>
          recordWithExtension(
            "https://demo.playwright.dev/todomvc/",
            async (tab, markMode) => {
              const input = tab.getByPlaceholder("What needs to be done?");
              await input.fill("Buy milk");
              await input.press("Enter");
              await input.fill("Ship ReproBox");
              await input.press("Enter");
              const todoLabel = tab.getByText("Ship ReproBox");
              await markMode();
              await todoLabel.click();
            },
          ),
        expectedReproduce: "REPRODUCED",
        shouldPrune: true,
      }),
    );

    results.push(
      await runBenchmarkCase(browser, {
        name: "SauceDemo Login Error (public)",
        category: "public-live",
        url: "https://www.saucedemo.com/",
        loadOrRecord: () =>
          recordWithExtension("https://www.saucedemo.com/", async (tab, markMode) => {
            await tab.getByPlaceholder("Username").fill("standard_user");
            await tab.getByPlaceholder("Password").fill("wrong_password_123");
            await tab.getByRole("button", { name: "Login" }).click();
            const err = tab.locator('[data-test="error"]');
            await err.waitFor({ state: "visible", timeout: 10000 });
            await markMode();
            await err.click();
          }),
        expectedReproduce: "REPRODUCED",
        shouldPrune: true,
      }),
    );

    results.push(
      await runBenchmarkCase(browser, {
        name: "Practice Software Testing (public)",
        category: "public-live",
        url: "https://practicesoftwaretesting.com/",
        loadOrRecord: () =>
          recordWithExtension(
            "https://practicesoftwaretesting.com/",
            async (tab, markMode) => {
              const firstCard = tab.locator("a.card").first();
              await firstCard.waitFor({ state: "visible", timeout: 15000 });
              await firstCard.click();
              await tab.waitForURL(/\/product\//, { timeout: 15000 });
              const title = tab.locator('[data-test="product-name"]');
              await title.waitFor({ state: "visible", timeout: 15000 });
              await markMode();
              await title.click();
            },
          ),
        expectedReproduce: "REPRODUCED",
        shouldPrune: true,
      }),
    );

    const generatedAt = new Date().toISOString();
    const payload = {
      generatedAt,
      sampleSize: results.length,
      results,
    };
    await writeFile(
      "benchmarks/bench-results.json",
      JSON.stringify(payload, null, 2) + "\n",
      "utf8",
    );
    const markdown = renderMarkdown(results, generatedAt);
    await writeFile("benchmarks/BENCHMARKS.md", markdown, "utf8");
    console.log(markdown);
  } finally {
    await browser.close();
    await conduit.close();
    if (stopDemo) await stopDemo();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
