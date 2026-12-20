import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import {
  audit,
  migrate,
  type ReproBundle,
  type Status,
} from "@reprobox/shared";
import {
  exportSpec,
  pruneBundle,
  runBundle,
  type ExportOptions,
  type ExportResult,
  type PruneOptions,
  type PruneResult,
  type RunResult,
} from "@reprobox/replay";

export interface CliDeps {
  runBundle: (
    input: unknown,
    options: Parameters<typeof runBundle>[1],
  ) => Promise<RunResult>;
  pruneBundle: (input: unknown, options?: PruneOptions) => Promise<PruneResult>;
  exportSpec: (input: unknown, options: ExportOptions) => Promise<ExportResult>;
  fetchImpl: typeof fetch;
  out: (text: string) => void;
  err: (text: string) => void;
}

const defaultDeps: CliDeps = {
  runBundle,
  pruneBundle,
  exportSpec,
  fetchImpl: fetch,
  out: (text) => process.stdout.write(text + "\n"),
  err: (text) => process.stderr.write(text + "\n"),
};

export function exitCodeForStatus(status: Status): number {
  switch (status) {
    case "REPRODUCED":
    case "VERIFIED_FIXED":
      return 0;
    case "NOT_REPRODUCED":
    case "FLAKY":
    case "PARTIAL_FIX":
      return 1;
    case "LOCATOR_DRIFT":
    case "AUTH_REQUIRED":
    case "UNSUPPORTED_FRAME":
      return 2;
    case "INFRA_ERROR":
      return 3;
  }
}

function bundleHash(bundle: ReproBundle): string {
  return createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
}

function baselinePath(file: string): string {
  return resolve(file) + ".baseline.json";
}

async function loadBundle(file: string): Promise<ReproBundle> {
  const raw = await readFile(resolve(file), "utf8");
  return migrate(JSON.parse(raw));
}

async function readBaselineIfValid(
  file: string,
  bundle: ReproBundle,
): Promise<RunResult | undefined> {
  try {
    const data = JSON.parse(
      await readFile(baselinePath(file), "utf8"),
    ) as RunResult;
    if (
      data &&
      data.bundleHash === bundleHash(bundle) &&
      data.status === "REPRODUCED" &&
      Array.isArray(data.perRun) &&
      data.perRun.length >= 3 &&
      data.perRun.every((r) => r.hit && !r.issue)
    ) {
      return data;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export async function runCli(
  argv: string[],
  overrides: Partial<CliDeps> = {},
): Promise<number> {
  const deps: CliDeps = { ...defaultDeps, ...overrides };
  let exitCode = 0;

  const program = new Command();
  program
    .name("reprobox")
    .description("Deterministic web bug reproduction and verification CLI")
    .exitOverride();

  async function tryLoad(file: string): Promise<ReproBundle | undefined> {
    try {
      return await loadBundle(file);
    } catch (error) {
      deps.err(
        `Invalid bundle (${file}): ${error instanceof Error ? error.message : String(error)}`,
      );
      exitCode = 4;
      return undefined;
    }
  }

  program
    .command("run")
    .argument("<file>", "Path to .repro bundle")
    .option("--headed", "Run Chromium with visible UI", false)
    .option("--runs <count>", "Number of replay runs (1-10)", "3")
    .option("--out <dir>", "Artifacts output directory")
    .option("--no-clock", "Disable fake clock installation")
    .option("--json", "Emit JSON output", false)
    .action(
      async (
        file: string,
        opts: {
          headed?: boolean;
          runs: string;
          out?: string;
          clock: boolean;
          json?: boolean;
        },
      ) => {
        const bundle = await tryLoad(file);
        if (!bundle) return;
        const runs = Number(opts.runs);
        const result = await deps.runBundle(bundle, {
          mode: "reproduce",
          runs,
          headless: !opts.headed,
          artifactsDir: opts.out,
          clock: opts.clock,
        });
        if (result.status === "REPRODUCED") {
          await writeFile(
            baselinePath(file),
            JSON.stringify(result, null, 2),
            "utf8",
          );
        }
        if (opts.json) {
          deps.out(JSON.stringify(result, null, 2));
        } else {
          const hits = result.perRun.filter((r) => r.hit).length;
          deps.out(
            `Status: ${result.status} (${hits}/${result.perRun.length} hits)`,
          );
          for (const w of result.warnings) deps.out(`Warning: ${w}`);
        }
        exitCode = exitCodeForStatus(result.status);
      },
    );

  program
    .command("verify")
    .argument("<file>", "Path to .repro bundle")
    .requiredOption("--url <patched>", "Patched target URL to verify")
    .option("--live", "Use live backend APIs instead of stubs", false)
    .option("--storage-state <file>", "Playwright storageState JSON file")
    .option(
      "--stub-prefix <prefix>",
      "URL path prefix to keep stubbed in --live mode",
      (val: string, prev: string[]) => [...prev, val],
      [],
    )
    .option("--runs <count>", "Number of verification runs", "3")
    .option("--out <dir>", "Artifacts output directory")
    .option("--no-clock", "Disable fake clock installation")
    .option("--json", "Emit JSON output", false)
    .action(
      async (
        file: string,
        opts: {
          url: string;
          live?: boolean;
          storageState?: string;
          stubPrefix: string[];
          runs: string;
          out?: string;
          clock: boolean;
          json?: boolean;
        },
      ) => {
        const bundle = await tryLoad(file);
        if (!bundle) return;
        const baseline = await readBaselineIfValid(file, bundle);
        if (!baseline) {
          deps.err(
            `Missing or invalid REPRODUCED baseline at ${baselinePath(file)}. Run 'reprobox run ${file}' first.`,
          );
          exitCode = 1;
          return;
        }
        const result = await deps.runBundle(bundle, {
          mode: opts.live ? "verify-live" : "verify-stubbed",
          targetUrl: opts.url,
          runs: Number(opts.runs),
          storageState: opts.storageState,
          stubPrefixes: opts.stubPrefix,
          artifactsDir: opts.out,
          clock: opts.clock,
          baseline,
        });
        if (opts.json) {
          deps.out(JSON.stringify(result, null, 2));
        } else {
          deps.out(`Status: ${result.status}`);
          for (const w of result.warnings) deps.out(`Warning: ${w}`);
        }
        exitCode = exitCodeForStatus(result.status);
      },
    );

  program
    .command("prune")
    .argument("<file>", "Path to .repro bundle")
    .option("-o, --out <pruned>", "Output path for pruned bundle")
    .option("--json", "Emit JSON output", false)
    .action(async (file: string, opts: { out?: string; json?: boolean }) => {
      const bundle = await tryLoad(file);
      if (!bundle) return;
      const outPath = resolve(
        opts.out ?? file.replace(/(\.repro)?$/, ".pruned.repro"),
      );
      const result = await deps.pruneBundle(bundle);
      await writeFile(outPath, JSON.stringify(result.bundle, null, 2), "utf8");
      if (result.baseline.status === "REPRODUCED") {
        await writeFile(
          baselinePath(outPath),
          JSON.stringify(result.baseline, null, 2),
          "utf8",
        );
      }
      if (opts.json) {
        deps.out(
          JSON.stringify(
            { outPath, report: result.report, status: result.baseline.status },
            null,
            2,
          ),
        );
      } else {
        deps.out(
          `Pruned: ${result.report.before} → ${result.report.after} steps (${result.report.replays} replays, ${result.report.durationMs}ms) -> ${outPath}`,
        );
      }
      exitCode = exitCodeForStatus(result.baseline.status);
    });

  program
    .command("export")
    .argument("<file>", "Path to .repro bundle")
    .option(
      "--out <dir>",
      "Output directory for generated test",
      "repro-export",
    )
    .option(
      "--check-against <url>",
      "Patched URL to verify generated spec passes",
    )
    .option("--no-self-check", "Skip running exported Playwright self-check")
    .option("--json", "Emit JSON output", false)
    .action(
      async (
        file: string,
        opts: {
          out: string;
          checkAgainst?: string;
          selfCheck: boolean;
          json?: boolean;
        },
      ) => {
        const bundle = await tryLoad(file);
        if (!bundle) return;
        const baseline = await readBaselineIfValid(file, bundle);
        const result = await deps.exportSpec(bundle, {
          outDir: opts.out,
          baseline,
          checkAgainst: opts.checkAgainst,
          selfCheck: opts.selfCheck,
        });
        if (opts.json) {
          deps.out(JSON.stringify(result, null, 2));
        } else {
          deps.out(
            `Exported ${result.files.length} files to ${result.outDir} (${result.manifest.status})`,
          );
          for (const d of result.manifest.diagnostics) deps.err(d);
        }
        exitCode = result.manifest.status === "UNVERIFIED" ? 1 : 0;
      },
    );

  program
    .command("inspect")
    .argument("<file>", "Path to .repro bundle")
    .option("--json", "Emit JSON output", false)
    .action(async (file: string, opts: { json?: boolean }) => {
      const bundle = await tryLoad(file);
      if (!bundle) return;
      const findings = audit(bundle);
      const summary = {
        url: bundle.meta.url,
        schemaVersion: bundle.schemaVersion,
        capturedAt: bundle.meta.capturedAt,
        steps: bundle.actions.length,
        networkStubs: bundle.networkStubs.length,
        unreplayable: bundle.unreplayable.length,
        redactionCount: bundle.meta.redactionCount,
        failureOracle: bundle.failureOracle,
        auditFindings: findings,
      };
      if (opts.json) {
        deps.out(JSON.stringify(summary, null, 2));
      } else {
        deps.out(`URL: ${summary.url}`);
        deps.out(
          `Steps: ${summary.steps} | Stubs: ${summary.networkStubs} | Unreplayable: ${summary.unreplayable}`,
        );
        deps.out(
          `Redacted locally: ${summary.redactionCount} | Audit: ${findings.length ? "FAILED (" + findings.join(", ") + ")" : "clean"}`,
        );
        if (bundle.failureOracle.signature) {
          deps.out(`Signature: ${bundle.failureOracle.signature}`);
        }
        if (bundle.failureOracle.domAssertion) {
          deps.out(
            `DOM Assertion: ${bundle.failureOracle.domAssertion.kind} (${bundle.failureOracle.domAssertion.observedText ?? ""})`,
          );
        }
      }
      exitCode = findings.length ? 1 : 0;
    });

  program
    .command("upload")
    .argument("<file>", "Path to .repro bundle")
    .requiredOption("--server <url>", "ReproBox server origin")
    .option("--json", "Emit JSON output", false)
    .action(async (file: string, opts: { server: string; json?: boolean }) => {
      const bundle = await tryLoad(file);
      if (!bundle) return;
      const findings = audit(bundle);
      if (findings.length) {
        deps.err(
          `Refused upload due to privacy audit findings: ${findings.join(", ")}`,
        );
        exitCode = 1;
        return;
      }
      try {
        const endpoint = new URL("/api/bundles", opts.server).href;
        const response = await deps.fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bundle),
        });
        const body = await response.text();
        if (!response.ok) {
          deps.err(`Upload failed (${response.status}): ${body}`);
          exitCode = 3;
          return;
        }
        if (opts.json) {
          deps.out(body);
        } else {
          const parsed = JSON.parse(body) as {
            id?: string;
            dashboardUrl?: string;
            shareToken?: string;
            deleteToken?: string;
          };
          deps.out(`Uploaded bundle ${parsed.id ?? ""}`);
          if (parsed.dashboardUrl)
            deps.out(`Dashboard: ${parsed.dashboardUrl}`);
          if (parsed.deleteToken)
            deps.out(`Delete token (save now): ${parsed.deleteToken}`);
        }
        exitCode = 0;
      } catch (error) {
        deps.err(
          `Upload error: ${error instanceof Error ? error.message : String(error)}`,
        );
        exitCode = 3;
      }
    });

  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (error) {
    if (error && typeof error === "object" && "exitCode" in error) {
      return Number((error as { exitCode: number }).exitCode) || 1;
    }
    deps.err(error instanceof Error ? error.message : String(error));
    return 1;
  }

  return exitCode;
}

const isEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    const invoked = pathToFileURL(realpathSync(process.argv[1])).href;
    const self = pathToFileURL(realpathSync(new URL(import.meta.url))).href;
    return process.platform === "win32"
      ? invoked.toLowerCase() === self.toLowerCase()
      : invoked === self;
  } catch {
    return false;
  }
})();
if (isEntry) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
