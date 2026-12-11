import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import expected from "../fixtures/golden/expected.json" with { type: "json" };
import { runBundle } from "../packages/replay/src/index.js";

test.use({ trace: "off" });

for (const scenario of ["checkout", "quantity"] as const) {
  test(scenario + " baseline and fix verdicts", async ({ browser }, info) => {
    test.setTimeout(90000);
    const b = JSON.parse(
      await readFile("fixtures/golden/" + scenario + ".repro", "utf8"),
    );
    const base = await runBundle(b, {
      mode: "reproduce",
      browser,
      artifactsDir: info.outputPath("baseline"),
    });
    expect(
      base.status,
      JSON.stringify(
        base.perRun.map((r) => ({
          outcome: r.outcome,
          step: r.failedStepId,
          warnings: r.warnings,
          parts: r.oracleParts,
          errors: r.consoleErrors,
        })),
      ),
    ).toBe(expected[scenario].buggy);
    expect(base.perRun.filter((r) => r.hit)).toHaveLength(3);

    const verified = await runBundle(b, {
      mode: "verify-stubbed",
      targetUrl: "http://127.0.0.1:4001",
      browser,
      baseline: base,
      artifactsDir: info.outputPath("fixed"),
    });
    expect(
      verified.status,
      JSON.stringify(
        verified.perRun.map((r) => ({
          outcome: r.outcome,
          step: r.failedStepId,
          warnings: r.warnings,
        })),
      ),
    ).toBe(expected[scenario].fixed);
    expect(
      verified.artifacts.some((a) => a.endsWith("diff.png")),
    ).toBe(true);

    if (scenario === "checkout") {
      const drift = await runBundle(b, {
        mode: "verify-stubbed",
        targetUrl: "http://127.0.0.1:4002",
        browser,
        baseline: base,
        timeouts: { action: 1200 },
      });
      expect(drift.status).toBe(expected.checkout.drifted);
    }
  });
}

test("stubs reproduce expired coupon even when live server flips to valid", async ({
  browser,
  request,
}) => {
  test.setTimeout(60000);
  const b = JSON.parse(
    await readFile("fixtures/golden/checkout.repro", "utf8"),
  );
  await request.post("http://127.0.0.1:4000/__reset", {
    data: { couponState: "valid" },
  });
  try {
    const res = await runBundle(b, { mode: "reproduce", browser });
    expect(res.status).toBe("REPRODUCED");
    expect(res.perRun.filter((r) => r.hit)).toHaveLength(3);
  } finally {
    await request.post("http://127.0.0.1:4000/__reset", {
      data: { couponState: "expired" },
    });
  }
});

test("detects auth-walled targets as AUTH_REQUIRED", async ({ browser }) => {
  test.setTimeout(45000);
  const b = JSON.parse(
    await readFile("fixtures/golden/checkout.repro", "utf8"),
  );
  b.meta.url = "http://127.0.0.1:4000/?auth=required";
  const res = await runBundle(b, { mode: "reproduce", browser, runs: 1 });
  expect(res.status).toBe("AUTH_REQUIRED");
});

test("resolves all locator tiers against fixture HTML in Chromium", async ({
  page,
}) => {
  const { resolveAction } = await import("../packages/replay/src/locators.js");
  await page.setContent(`
    <main>
      <button data-testid="btn-testid">First</button>
      <button aria-label="RoleBtn">Second</button>
      <label>User Label <input /></label>
      <input placeholder="Promo code" />
      <button id="stable-submit">Fifth</button>
      <span>Unique text span</span>
      <div class="box"><button>Inside</button></div>
    </main>
  `);
  const cases = [
    { strategy: "testid" as const, value: "btn-testid" },
    { strategy: "role" as const, role: "button", name: "RoleBtn" },
    { strategy: "label" as const, value: "User Label" },
    { strategy: "placeholder" as const, value: "Promo code" },
    { strategy: "id" as const, value: "stable-submit" },
    { strategy: "text" as const, value: "Unique text span", tag: "span" },
    { strategy: "css" as const, value: ".box > button" },
  ];
  for (const tier of cases) {
    const res = await resolveAction(
      page,
      {
        id: "act_1",
        ts: 0,
        type: "click",
        locators: [tier],
        fingerprint: { tag: "button" },
      },
      1000,
    );
    expect(res?.tier).toEqual(tier);
  }
});

test("verification refuses a missing baseline", async () => {
  const b = JSON.parse(
    await readFile("fixtures/golden/checkout.repro", "utf8"),
  );
  await expect(
    runBundle(b, {
      mode: "verify-stubbed",
      targetUrl: "http://127.0.0.1:4001",
    }),
  ).rejects.toThrow("matching REPRODUCED baseline");
});
