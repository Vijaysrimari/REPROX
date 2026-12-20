import { EventEmitter } from "node:events";
import { rm } from "node:fs/promises";
import { freemem } from "node:os";
import { join, relative } from "node:path";
import { eq } from "drizzle-orm";
import PQueue from "p-queue";
import { chromium, type Browser } from "playwright";
import {
  pruneBundle,
  runBundle,
  type Mode,
  type RunResult,
} from "@reprobox/replay";
import type { ReproBundle } from "@reprobox/shared";
import type { AppDatabase } from "./db/index.js";
import { artifacts, bundles, runs } from "./db/schema.js";
import { assertSafeUrl } from "./ssrf.js";
import {
  classifyArtifactKind,
  fileByteSize,
  randomId,
  readBundleFile,
  runArtifactsDir,
  saveBundleFile,
} from "./storage.js";

export interface QueueConfig {
  dataDir: string;
  concurrency?: number;
  minFreeRamMb?: number;
  allowPrivateTargets?: boolean;
  timeouts?: {
    reproduce?: number;
    verify?: number;
    prune?: number;
  };
}

export type RunEvent =
  | {
      type: "status";
      status: string;
      verdict?: string | null;
      error?: string | null;
    }
  | { type: "progress"; step: number; total: number }
  | { type: "done"; status: string; verdict: string | null }
  | { type: "error"; error: string };

export class InsufficientMemoryError extends Error {
  constructor(freeMb: number, requiredMb: number) {
    super(
      `Insufficient free memory (${freeMb} MB free, requires at least ${requiredMb} MB)`,
    );
  }
}

export class JobQueue {
  private readonly queue: PQueue;
  private readonly events = new EventEmitter();
  private readonly minFreeRamMb: number;
  private readonly allowPrivateTargets: boolean;
  private readonly timeouts: {
    reproduce: number;
    verify: number;
    prune: number;
  };
  private browser: Browser | undefined;
  private browserLaunch: Promise<Browser> | undefined;

  constructor(
    private readonly db: AppDatabase,
    private readonly config: QueueConfig,
  ) {
    const concurrency = Math.max(
      1,
      Math.min(
        2,
        config.concurrency ?? (Number(process.env.MAX_CONCURRENCY) || 1),
      ),
    );
    this.queue = new PQueue({ concurrency });
    this.minFreeRamMb = config.minFreeRamMb ?? 700;
    this.allowPrivateTargets =
      config.allowPrivateTargets ??
      process.env.ALLOW_PRIVATE_TARGETS === "true";
    this.timeouts = {
      reproduce: config.timeouts?.reproduce ?? 90_000,
      verify: config.timeouts?.verify ?? 120_000,
      prune: config.timeouts?.prune ?? 180_000,
    };
  }

  get pending(): number {
    return this.queue.pending + this.queue.size;
  }

  freeRamMb(): number {
    return Math.round(freemem() / (1024 * 1024));
  }

  assertCapacity(): void {
    const freeMb = this.freeRamMb();
    if (freeMb < this.minFreeRamMb) {
      throw new InsufficientMemoryError(freeMb, this.minFreeRamMb);
    }
  }

  subscribe(runId: string, listener: (event: RunEvent) => void): () => void {
    this.events.on(runId, listener);
    return () => {
      this.events.off(runId, listener);
    };
  }

  private emit(runId: string, event: RunEvent): void {
    this.events.emit(runId, event);
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    if (!this.browserLaunch) {
      const chromiumSandbox = process.env.PLAYWRIGHT_NO_SANDBOX !== "true";
      this.browserLaunch = chromium
        .launch({ headless: true, chromiumSandbox })
        .then((b) => {
          this.browser = b;
          b.on("disconnected", () => {
            if (this.browser === b) this.browser = undefined;
          });
          return b;
        })
        .finally(() => {
          this.browserLaunch = undefined;
        });
    }
    return this.browserLaunch;
  }

  private async killBrowser(): Promise<void> {
    const b = this.browser;
    this.browser = undefined;
    await b?.close().catch(() => {});
  }

  private async withTimeout<T>(ms: number, fn: () => Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(async () => {
            await this.killBrowser();
            reject(new Error(`Job timed out after ${ms}ms`));
          }, ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  enqueueRun(params: {
    runId: string;
    bundleId: string;
    mode: Mode;
    targetUrl?: string;
    runs?: number;
    stubPrefixes?: string[];
    baseline?: RunResult;
  }): void {
    this.assertCapacity();
    const {
      runId,
      bundleId,
      mode,
      targetUrl,
      runs: count,
      stubPrefixes,
      baseline,
    } = params;

    void this.queue.add(async () => {
      const startedAt = Date.now();
      await this.db
        .update(runs)
        .set({ status: "running", startedAt })
        .where(eq(runs.id, runId));
      this.emit(runId, { type: "status", status: "running" });

      try {
        const bundleRow = await this.db.query.bundles.findFirst({
          where: eq(bundles.id, bundleId),
        });
        if (!bundleRow) throw new Error("Bundle was deleted");
        const bundle = await readBundleFile(bundleRow.path);
        const dir = runArtifactsDir(this.config.dataDir, runId);
        const timeoutMs =
          mode === "reproduce" ? this.timeouts.reproduce : this.timeouts.verify;

        const result = await this.withTimeout(timeoutMs, async () => {
          const browser = await this.getBrowser();
          return runBundle(bundle, {
            mode,
            targetUrl,
            runs: count ?? 3,
            stubPrefixes,
            baseline,
            browser,
            artifactsDir: dir,
            guardUrl: (url) =>
              assertSafeUrl(url, {
                allowPrivateTargets: this.allowPrivateTargets,
              }),
            onProgress: (step, total) =>
              this.emit(runId, { type: "progress", step, total }),
          });
        });

        const uniqueArtifacts = [...new Set(result.artifacts)];
        for (const filePath of uniqueArtifacts) {
          const rel = relative(dir, filePath).replace(/\\/g, "/");
          await this.db.insert(artifacts).values({
            id: randomId("art"),
            runId,
            kind: classifyArtifactKind(filePath),
            path: rel,
            bytes: await fileByteSize(filePath),
          });
        }

        const sanitizedPerRun = result.perRun.map((r) => ({
          ...r,
          artifacts: r.artifacts.map((p) =>
            relative(dir, p).replace(/\\/g, "/"),
          ),
          failureScreenshot: r.failureScreenshot
            ? relative(dir, r.failureScreenshot).replace(/\\/g, "/")
            : undefined,
        }));

        await this.db
          .update(runs)
          .set({
            status: "done",
            verdict: result.status,
            perRunJson: JSON.stringify({
              bundleHash: result.bundleHash,
              perRun: sanitizedPerRun,
            }),
            warningsJson: JSON.stringify(result.warnings),
            finishedAt: Date.now(),
          })
          .where(eq(runs.id, runId));

        this.emit(runId, {
          type: "done",
          status: "done",
          verdict: result.status,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.db
          .update(runs)
          .set({
            status: "error",
            verdict: "INFRA_ERROR",
            error: message,
            finishedAt: Date.now(),
          })
          .where(eq(runs.id, runId));
        this.emit(runId, { type: "error", error: message });
      }
    });
  }

  enqueuePrune(params: { runId: string; bundleId: string }): void {
    this.assertCapacity();
    const { runId, bundleId } = params;

    void this.queue.add(async () => {
      const startedAt = Date.now();
      await this.db
        .update(runs)
        .set({ status: "running", startedAt })
        .where(eq(runs.id, runId));
      this.emit(runId, { type: "status", status: "running" });

      try {
        const bundleRow = await this.db.query.bundles.findFirst({
          where: eq(bundles.id, bundleId),
        });
        if (!bundleRow) throw new Error("Bundle was deleted");
        const bundle: ReproBundle = await readBundleFile(bundleRow.path);

        const pruned = await this.withTimeout(this.timeouts.prune, async () => {
          const browser = await this.getBrowser();
          return pruneBundle(bundle, {
            browser,
            guardUrl: (url) =>
              assertSafeUrl(url, {
                allowPrivateTargets: this.allowPrivateTargets,
              }),
            onProgress: () =>
              this.emit(runId, { type: "progress", step: 1, total: 1 }),
          });
        });

        const dir = runArtifactsDir(this.config.dataDir, runId);
        await rm(
          join(this.config.dataDir, "bundles", `${bundleId}.summary.json`),
          {
            force: true,
          },
        );

        const baselineDir = runArtifactsDir(this.config.dataDir, runId);
        const baselineRun = await this.withTimeout(
          this.timeouts.reproduce,
          async () => {
            const browser = await this.getBrowser();
            return runBundle(pruned.bundle, {
              mode: "reproduce",
              browser,
              runs: 3,
              artifactsDir: baselineDir,
              guardUrl: (url) =>
                assertSafeUrl(url, {
                  allowPrivateTargets: this.allowPrivateTargets,
                }),
            });
          },
        );

        if (baselineRun.status !== "REPRODUCED")
          throw new Error("Pruned bundle failed its final reproduction check");
        for (const filePath of [...new Set(baselineRun.artifacts)]) {
          const rel = relative(dir, filePath).replace(/\\/g, "/");
          await this.db.insert(artifacts).values({
            id: randomId("art"),
            runId,
            kind: classifyArtifactKind(filePath),
            path: rel,
            bytes: await fileByteSize(filePath),
          });
        }

        const sanitizedPerRun = baselineRun.perRun.map((r) => ({
          ...r,
          artifacts: r.artifacts.map((p) =>
            relative(dir, p).replace(/\\/g, "/"),
          ),
          failureScreenshot: r.failureScreenshot
            ? relative(dir, r.failureScreenshot).replace(/\\/g, "/")
            : undefined,
        }));

        await saveBundleFile(this.config.dataDir, bundleId, pruned.bundle);
        await this.db
          .update(bundles)
          .set({
            stepsPruned: pruned.report.after,
            baselineRunId: runId,
          })
          .where(eq(bundles.id, bundleId));

        await this.db
          .update(runs)
          .set({
            status: "done",
            verdict: baselineRun.status,
            perRunJson: JSON.stringify({
              bundleHash: baselineRun.bundleHash,
              perRun: sanitizedPerRun,
              pruneReport: pruned.report,
            }),
            warningsJson: JSON.stringify(baselineRun.warnings),
            finishedAt: Date.now(),
          })
          .where(eq(runs.id, runId));

        this.emit(runId, {
          type: "done",
          status: "done",
          verdict: baselineRun.status,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.db
          .update(runs)
          .set({
            status: "error",
            verdict: "INFRA_ERROR",
            error: message,
            finishedAt: Date.now(),
          })
          .where(eq(runs.id, runId));
        this.emit(runId, { type: "error", error: message });
      }
    });
  }

  async close(): Promise<void> {
    await this.queue.onIdle();
    await this.killBrowser();
  }
}
