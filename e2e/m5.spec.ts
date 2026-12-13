import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import {
  exportSpec,
  pruneBundle,
  runBundle,
  readExportManifest,
} from "../packages/replay/src/index.js";

const runExec = promisify(execFile);

test("prunes golden bundles >=50%, exports standalone spec, and passes CLI workflow", async ({
  browser,
}, info) => {
  test.setTimeout(180000);

  const checkout = JSON.parse(
    await readFile("fixtures/golden/checkout.repro", "utf8"),
  );
  const prunedCheckout = await pruneBundle(checkout, { browser });
  expect(prunedCheckout.report.after).toBeLessThanOrEqual(
    Math.floor(prunedCheckout.report.before * 0.5),
  );
  expect(prunedCheckout.baseline.status).toBe("REPRODUCED");
  const checked = await runBundle(prunedCheckout.bundle, {
    browser, mode:"verify-stubbed", targetUrl:"http://127.0.0.1:4001", baseline:prunedCheckout.baseline
  });
  expect(checked.status).toBe("VERIFIED_FIXED");

  const quantity = JSON.parse(
    await readFile("fixtures/golden/quantity.repro", "utf8"),
  );
  const prunedQuantity = await pruneBundle(quantity, { browser });
  expect(prunedQuantity.report.after).toBeLessThanOrEqual(
    Math.floor(prunedQuantity.report.before * 0.5),
  );
  expect(prunedQuantity.baseline.status).toBe("REPRODUCED");

  const checkoutExportDir = info.outputPath("exported-checkout");
  const exported = await exportSpec(prunedCheckout.bundle, {
    outDir: checkoutExportDir,
    baseline: prunedCheckout.baseline,
    checkAgainst: "http://127.0.0.1:4001",
    selfCheck: true,
  });
  expect(exported.manifest.status).toBe("VERIFIED");
  expect(exported.manifest.verified).toBe(true);
  expect((await readExportManifest(checkoutExportDir)).status).toBe("VERIFIED");

  // Also test running plain `npx playwright test` from the exported folder (using repo workspace playwright).
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  await expect(
    runExec(npxCmd, ["playwright", "test"], {
      cwd: checkoutExportDir,
      env: { ...process.env, BASE_URL: "http://127.0.0.1:4000" },
      shell: process.platform === "win32",
    }),
  ).rejects.toThrow();

  const fixedRun = await runExec(npxCmd, ["playwright", "test"], {
    cwd: checkoutExportDir,
    env: { ...process.env, BASE_URL: "http://127.0.0.1:4001" },
    shell: process.platform === "win32",
  });
  expect(fixedRun.stdout + fixedRun.stderr).toContain("1 passed");

  const quantityExportDir = info.outputPath("exported-quantity");
  const quantityExported = await exportSpec(prunedQuantity.bundle, {
    outDir: quantityExportDir,
    baseline: prunedQuantity.baseline,
    checkAgainst: "http://127.0.0.1:4001",
    selfCheck: true,
  });
  expect(quantityExported.manifest.status).toBe("VERIFIED");

  // Test the built CLI binary end-to-end.
  const cliBin = resolve("apps/cli/dist/index.js");
  const work = await mkdtemp(join(tmpdir(), "reprobox-cli-e2e-"));
  try {
    const bundlePath = join(work, "checkout.repro");
    await writeFile(bundlePath, JSON.stringify(checkout), "utf8");

    const inspectOut = await runExec(process.execPath, [
      cliBin,
      "inspect",
      bundlePath,
    ]);
    expect(inspectOut.stdout).toContain("Audit: clean");

    const runOut = await runExec(process.execPath, [
      cliBin,
      "run",
      bundlePath,
    ]);
    expect(runOut.stdout).toContain("REPRODUCED (3/3 hits)");

    const verifyFixed = await runExec(process.execPath, [
      cliBin,
      "verify",
      bundlePath,
      "--url",
      "http://127.0.0.1:4001",
    ]);
    expect(verifyFixed.stdout).toContain("VERIFIED_FIXED");

    let driftCode = 0;
    try {
      await runExec(process.execPath, [
        cliBin,
        "verify",
        bundlePath,
        "--url",
        "http://127.0.0.1:4002",
      ]);
    } catch (err) {
      driftCode = Number((err as { code?: number }).code ?? 0);
    }
    expect(driftCode).toBe(2);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
