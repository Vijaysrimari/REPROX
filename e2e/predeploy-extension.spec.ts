import { expect, test } from "@playwright/test";
import { audit } from "../packages/shared/src/index.js";
import { recordWithExtension } from "./record-extension.js";
import {
  exportSpec,
  pruneBundle,
  runBundle,
} from "../packages/replay/src/index.js";
import { startBugLab, type BugLabServers } from "./bug-lab-server.js";

test.use({ trace: "off" });

let lab: BugLabServers;

test.beforeAll(async () => {
  lab = await startBugLab();
});

test.afterAll(async () => {
  await lab.close();
});

test.describe("pre-deployment all v1 bug classes", () => {
  test("1. promise rejection + fetch 500 + secret scrubbing + checkbox", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(90000);
    const { bundle, raw } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/promise-crash",
      info.outputPath("promise-crash.repro"),
      async (tab) => {
        await tab.getByTestId("email").fill("alice@realcompany.com");
        await tab.getByTestId("password").fill("SuperSecretPass123!");
        await tab.getByTestId("card").fill("4111111111111111");
        await tab.getByTestId("agree").click();
        const rejection = tab.waitForEvent("pageerror");
        await tab.getByTestId("pay-btn").click();
        await rejection;
      },
    );

    expect(bundle.meta.redactionCount).toBeGreaterThanOrEqual(4);
    expect(raw).not.toContain("alice@realcompany.com");
    expect(raw).not.toContain("SuperSecretPass123!");
    expect(raw).not.toContain("4111111111111111");
    expect(raw).not.toContain("sk_live_demo_secret_token_999");
    expect(raw).not.toContain("raw_query_secret_9876543210abcdef");
    expect(audit(bundle)).toEqual([]);

    const base = await runBundle(bundle, {
      mode: "reproduce",
      browser,
      artifactsDir: info.outputPath("promise-base"),
    });
    expect(base.status).toBe("REPRODUCED");

    const verified = await runBundle(bundle, {
      mode: "verify-stubbed",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: base,
      artifactsDir: info.outputPath("promise-fixed"),
    });
    expect(verified.status).toBe("VERIFIED_FIXED");
  });

  test("2. console.error + dblclick + Enter press + SSR __NEXT_DATA__", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(90000);
    const { bundle, raw } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/console-ssr",
      info.outputPath("console-ssr.repro"),
      async (tab) => {
        await tab.getByTestId("rename-row").dblclick();
        const input = tab.getByTestId("rename-input");
        await input.fill("Field Tester");
        await input.press("Enter");
        await expect(tab.getByTestId("rename-status")).toHaveText(
          "Save failed",
        );
      },
    );

    expect(bundle.document.ssrHint).toBe(true);
    expect(bundle.actions.some((a) => a.type === "dblclick")).toBe(true);
    expect(
      bundle.actions.some((a) => a.type === "press" && a.key === "Enter"),
    ).toBe(true);
    expect(bundle.failureOracle.signature).toContain("SaveProfileError");
    expect(raw).not.toContain("ghp_1234567890abcdefghijklmnop");

    const base = await runBundle(bundle, { mode: "reproduce", browser });
    expect(base.status).toBe("REPRODUCED");

    const verified = await runBundle(bundle, {
      mode: "verify-stubbed",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: base,
    });
    expect(verified.status).toBe("VERIFIED_FIXED");
  });

  test("3. XHR HTTP 503 failedRequests-only oracle + verify-live", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(90000);
    const { bundle, raw } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/xhr-503",
      info.outputPath("xhr-503.repro"),
      async (tab) => {
        await tab.getByTestId("sync-btn").click();
        await expect(tab.getByTestId("sync-status")).toHaveText(
          "Sync HTTP 503",
        );
      },
    );

    expect(raw).not.toContain("AIzaSyDemoApiKey1234567890123456");
    expect(audit(bundle)).toEqual([]);
    expect(bundle.failureOracle.signature).toBeUndefined();
    expect(bundle.failureOracle.domAssertion).toBeUndefined();
    expect(bundle.failureOracle.failedRequests).toEqual(
      expect.arrayContaining([
        { method: "POST", path: "/api/sync", status: 503 },
      ]),
    );

    const base = await runBundle(bundle, { mode: "reproduce", browser });
    expect(base.status).toBe("REPRODUCED");

    const verifiedLive = await runBundle(bundle, {
      mode: "verify-live",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: base,
    });
    expect(verifiedLive.status).toBe("VERIFIED_FIXED");
  });

  test("4. open Shadow DOM + masked input + Mark as wrong + prune + spec export", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(150000);
    const { bundle } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/shadow-mark",
      info.outputPath("shadow-mark.repro"),
      async (tab, markElement) => {
        const widget = tab.locator("promo-widget");
        await widget.getByTestId("noise-check").click();
        await widget.getByTestId("noise-btn").click();
        await widget.getByTestId("noise-btn").click();
        const input = widget.getByTestId("promo-input");
        await input.fill("SAVE20");
        await widget.getByTestId("calc-promo").click();
        const result = widget.getByTestId("promo-result");
        await expect(result).toHaveText("Promo result: NaN% off");
        await markElement(() => result.click());
      },
    );

    expect(
      bundle.actions.some((a) => (a.shadowPath ?? []).includes("promo-widget")),
    ).toBe(true);
    expect(bundle.failureOracle.domAssertion?.kind).toBe("badText");
    expect(bundle.failureOracle.domAssertion?.observedText).toBe(
      "Promo result: NaN% off",
    );

    const base = await runBundle(bundle, { mode: "reproduce", browser });
    expect(base.status).toBe("REPRODUCED");

    const pruned = await pruneBundle(bundle, { browser });
    expect(pruned.report.after).toBeLessThanOrEqual(pruned.report.before * 0.5);

    const verified = await runBundle(pruned.bundle, {
      mode: "verify-stubbed",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: pruned.baseline,
    });
    expect(verified.status).toBe("VERIFIED_FIXED");

    const exported = await exportSpec(pruned.bundle, {
      outDir: info.outputPath("shadow-spec"),
      baseline: pruned.baseline,
      checkAgainst: lab.fixedUrl,
      selfCheck: true,
    });
    expect(exported.manifest.status).toBe("VERIFIED");
  });

  test("5. same-origin iframe action + blank body crash", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(90000);
    const { bundle } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/iframe-crash",
      info.outputPath("iframe-crash.repro"),
      async (tab) => {
        await tab.getByTestId("outer-ready").click();
        const frame = tab.frameLocator('iframe[title="Preview frame"]');
        const crash = tab.waitForEvent("pageerror");
        await frame.getByTestId("iframe-run").click();
        await crash;
      },
    );

    const framedAction = bundle.actions.find(
      (a) => (a.frame?.chain.length ?? 0) > 0,
    );
    expect(framedAction?.frame?.supported).toBe(true);
    expect(bundle.failureOracle.signature).toContain("IframeRenderCrash");

    const base = await runBundle(bundle, { mode: "reproduce", browser });
    expect(base.status).toBe("REPRODUCED");

    const verified = await runBundle(bundle, {
      mode: "verify-stubbed",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: base,
    });
    expect(verified.status).toBe("VERIFIED_FIXED");
  });

  test("6. unreplayable SSE/beacon metadata + blank DOM mark", async ({
    playwright,
    browser,
  }, info) => {
    test.setTimeout(90000);
    const { bundle } = await recordWithExtension(
      playwright,
      lab.buggyUrl + "/case/unreplayable-blank",
      info.outputPath("unreplayable-blank.repro"),
      async (tab, markElement) => {
        await tab.getByTestId("connect-btn").click();
        const box = tab.getByTestId("live-box");
        await expect(box).toHaveText("");
        await markElement(() => box.click());
      },
    );

    const kinds = bundle.unreplayable.map((u) => u.kind);
    expect(kinds).toEqual(expect.arrayContaining(["beacon", "sse"]));
    expect(bundle.failureOracle.domAssertion?.kind).toBe("blank");

    const base = await runBundle(bundle, { mode: "reproduce", browser });
    expect(base.status).toBe("REPRODUCED");

    const verified = await runBundle(bundle, {
      mode: "verify-stubbed",
      targetUrl: lab.fixedUrl,
      browser,
      baseline: base,
    });
    expect(verified.status).toBe("VERIFIED_FIXED");
  });
});
