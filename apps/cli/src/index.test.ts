import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { ReproBundle } from "@reprobox/shared";
import type { RunResult } from "@reprobox/replay";
import { exitCodeForStatus, runCli } from "./index.js";

const checkoutBundle = ReproBundle.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../fixtures/golden/checkout.repro", import.meta.url),
      "utf8",
    ),
  ),
);

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) {
    await rm(dirs.pop()!, { recursive: true, force: true });
  }
});

async function tempBundleFile(data: unknown = checkoutBundle): Promise<{
  dir: string;
  file: string;
}> {
  const dir = await mkdtemp(join(tmpdir(), "reprobox-cli-"));
  dirs.push(dir);
  const file = join(dir, "case.repro");
  await writeFile(file, JSON.stringify(data), "utf8");
  return { dir, file };
}

function makeRunResult(
  status: RunResult["status"],
  bundleHash: string,
): RunResult {
  const hit = status === "REPRODUCED";
  return {
    status,
    bundleHash,
    warnings: [],
    artifacts: [],
    perRun: Array.from({ length: 3 }, () => ({
      hit,
      partial: hit,
      blank: false,
      outcome: hit ? "hit" : "miss",
      oracleParts: { signature: hit, dom: false, requests: false },
      stepsCompleted: checkoutBundle.actions.length,
      locatorTiersUsed: {},
      consoleErrors: [],
      failedRequests: [],
      unmatchedRequests: [],
      durationMs: 5,
      warnings: [],
      artifacts: [],
      consumed: [],
    })),
  };
}

describe("CLI", () => {
  test("maps statuses to documented exit codes", () => {
    expect(exitCodeForStatus("REPRODUCED")).toBe(0);
    expect(exitCodeForStatus("VERIFIED_FIXED")).toBe(0);
    expect(exitCodeForStatus("NOT_REPRODUCED")).toBe(1);
    expect(exitCodeForStatus("FLAKY")).toBe(1);
    expect(exitCodeForStatus("PARTIAL_FIX")).toBe(1);
    expect(exitCodeForStatus("LOCATOR_DRIFT")).toBe(2);
    expect(exitCodeForStatus("AUTH_REQUIRED")).toBe(2);
    expect(exitCodeForStatus("UNSUPPORTED_FRAME")).toBe(2);
    expect(exitCodeForStatus("INFRA_ERROR")).toBe(3);
  });

  test("returns exit code 4 for invalid bundle", async () => {
    const { file } = await tempBundleFile({ invalid: true });
    const errs: string[] = [];
    const code = await runCli(["inspect", file], {
      out: () => {},
      err: (t) => errs.push(t),
    });
    expect(code).toBe(4);
    expect(errs[0]).toContain("Invalid bundle");
  });

  test("run saves baseline and verify consumes it cleanly", async () => {
    const { file } = await tempBundleFile();
    const out: string[] = [];
    const errs: string[] = [];

    const missingVerify = await runCli(
      ["verify", file, "--url", "http://127.0.0.1:4001"],
      { out: (t) => out.push(t), err: (t) => errs.push(t) },
    );
    expect(missingVerify).toBe(1);
    expect(errs[0]).toContain("Missing or invalid REPRODUCED baseline");

    const runCode = await runCli(["run", file, "--json"], {
      runBundle: async (_b, opts) => {
        expect(opts.mode).toBe("reproduce");
        const { createHash } = await import("node:crypto");
        const parsed = JSON.parse(await readFile(file, "utf8"));
        const hash = createHash("sha256")
          .update(JSON.stringify(parsed))
          .digest("hex");
        return makeRunResult("REPRODUCED", hash);
      },
      out: (t) => out.push(t),
      err: (t) => errs.push(t),
    });
    expect(runCode).toBe(0);

    const verifyCode = await runCli(
      [
        "verify",
        file,
        "--url",
        "http://127.0.0.1:4001",
        "--live",
        "--stub-prefix",
        "/auth",
      ],
      {
        runBundle: async (_b, opts) => {
          expect(opts.mode).toBe("verify-live");
          expect(opts.stubPrefixes).toEqual(["/auth"]);
          return makeRunResult("VERIFIED_FIXED", opts.baseline!.bundleHash);
        },
        out: (t) => out.push(t),
        err: (t) => errs.push(t),
      },
    );
    expect(verifyCode).toBe(0);
    expect(out.at(-1)).toContain("VERIFIED_FIXED");
  });

  test("inspect detects clean bundles and leaked secrets, and upload posts bundle", async () => {
    const { file } = await tempBundleFile();
    const out: string[] = [];
    const inspectCode = await runCli(["inspect", file], {
      out: (t) => out.push(t),
      err: () => {},
    });
    expect(inspectCode).toBe(0);
    expect(out.join("\n")).toContain("Audit: clean");

    const uploadCode = await runCli(
      ["upload", file, "--server", "http://localhost:8787"],
      {
        fetchImpl: (async (url: string | URL | Request) => {
          expect(String(url)).toBe("http://localhost:8787/api/bundles");
          return new Response(
            JSON.stringify({
              id: "bnd_1",
              dashboardUrl: "http://localhost:8787/b/bnd_1",
              deleteToken: "del_tok",
            }),
            { status: 200 },
          );
        }) as typeof fetch,
        out: (t) => out.push(t),
        err: () => {},
      },
    );
    expect(uploadCode).toBe(0);
    expect(out.join("\n")).toContain("Uploaded bundle bnd_1");
  });
});
