import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import { generateSpecFiles, type RunResult } from "@reprobox/replay";
import { AiSummary, audit, migrate, type Status } from "@reprobox/shared";
import type { AppDatabase } from "../db/index.js";
import { bundles, runs, shareLinks } from "../db/schema.js";
import { generateBundleSummary, isGeminiEnabled } from "../gemini.js";
import { InsufficientMemoryError, type JobQueue } from "../queue.js";
import { assertSafeUrl } from "../ssrf.js";
import {
  hashToken,
  randomId,
  randomToken,
  readBundleFile,
  runArtifactsDir,
  saveBundleFile,
  summaryFilePath,
  tokensMatch,
} from "../storage.js";

export interface RouteDeps {
  db: AppDatabase;
  queue: JobQueue;
  dataDir: string;
  ttlDays: number;
  publicUrl: string;
  allowPrivateTargets: boolean;
  enqueueBaseline: boolean;
  uploadRateLimit: { max: number; timeWindow: string };
  runRateLimit: { max: number; timeWindow: string };
}

function hydrateBaseline(
  dataDir: string,
  row: typeof runs.$inferSelect | undefined,
): RunResult | undefined {
  if (
    !row ||
    row.status !== "done" ||
    row.verdict !== "REPRODUCED" ||
    !row.perRunJson
  ) {
    return undefined;
  }
  const parsed = JSON.parse(row.perRunJson) as {
    bundleHash: string;
    perRun: RunResult["perRun"];
  };
  const dir = runArtifactsDir(dataDir, row.id);
  const perRun = parsed.perRun.map((item) => ({
    ...item,
    failureScreenshot: item.failureScreenshot
      ? join(dir, item.failureScreenshot)
      : undefined,
  }));
  return {
    status: row.verdict as Status,
    bundleHash: parsed.bundleHash,
    perRun,
    warnings: row.warningsJson
      ? (JSON.parse(row.warningsJson) as string[])
      : [],
    artifacts: [],
  };
}

function bundleTitle(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url.slice(0, 80);
  }
}

export async function registerBundleRoutes(
  app: FastifyInstance,
  deps: RouteDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.addHook("preHandler", async (req, reply) => {
    if (
      req.method !== "POST" ||
      !req.routeOptions.url?.startsWith("/api/bundles/:id/")
    )
      return;
    const { id } = req.params as { id: string };
    const row = await deps.db.query.bundles.findFirst({
      where: eq(bundles.id, id),
    });
    if (!row || row.expiresAt <= Date.now())
      return reply.code(404).send({ error: "Bundle not found" });
    const token = req.headers["x-delete-token"];
    if (typeof token !== "string" || !tokensMatch(token, row.deleteTokenHash)) {
      return reply.code(403).send({
        error: "This action requires the management token returned at upload.",
      });
    }
  });

  typed.post(
    "/api/bundles",
    {
      config: {
        rateLimit: deps.uploadRateLimit,
      },
    },
    async (req, reply) => {
      let bundle;
      try {
        bundle = migrate(req.body);
      } catch (error) {
        return reply.code(400).send({
          error:
            "Invalid ReproBundle: " +
            (error instanceof Error ? error.message : String(error)),
        });
      }

      const findings = audit(bundle);
      if (findings.length) {
        return reply.code(422).send({
          error:
            "Privacy audit rejected bundle: detected " + findings.join(", "),
          findings,
        });
      }

      try {
        deps.queue.assertCapacity();
      } catch (error) {
        if (error instanceof InsufficientMemoryError) {
          return reply.code(503).send({ error: error.message });
        }
        throw error;
      }

      const id = randomId("bnd");
      const shareToken = randomToken(16);
      const deleteToken = randomToken(24);
      const now = Date.now();
      const expiresAt = now + deps.ttlDays * 86_400_000;
      const path = await saveBundleFile(deps.dataDir, id, bundle);
      const baselineRunId = randomId("run");

      try {
        deps.db.transaction((tx) => {
          tx.insert(bundles)
            .values({
              id,
              title: bundleTitle(bundle.meta.url),
              url: bundle.meta.url,
              createdAt: now,
              expiresAt,
              redactionCount: bundle.meta.redactionCount,
              stepsOriginal: bundle.actions.length,
              stepsPruned: null,
              path,
              baselineRunId,
              shareTokenHash: hashToken(shareToken),
              deleteTokenHash: hashToken(deleteToken),
            })
            .run();

          tx.insert(shareLinks)
            .values({
              tokenHash: hashToken(shareToken),
              bundleId: id,
              expiresAt,
            })
            .run();

          tx.insert(runs)
            .values({
              id: baselineRunId,
              bundleId: id,
              mode: "reproduce",
              targetUrl: null,
              status: "queued",
            })
            .run();
        });
      } catch (error) {
        await rm(path, { force: true });
        throw error;
      }
      if (deps.enqueueBaseline) {
        deps.queue.enqueueRun({
          runId: baselineRunId,
          bundleId: id,
          mode: "reproduce",
          runs: 3,
        });
      }

      const base = deps.publicUrl.replace(/\/$/, "");
      return reply.code(201).send({
        id,
        shareToken,
        deleteToken,
        baselineRunId,
        dashboardUrl: `${base}/b/${id}`,
        shareUrl: `${base}/s/${shareToken}`,
      });
    },
  );

  typed.get("/api/bundles", async (req) => {
    const supplied = req.headers["x-reprobox-recent"];
    const ids =
      typeof supplied === "string"
        ? supplied
            .split(",")
            .slice(0, 25)
            .filter((id) => /^bnd_[A-Za-z0-9_-]{12}$/.test(id))
        : [];
    if (!ids.length) return [];
    const rows = await deps.db
      .select()
      .from(bundles)
      .where(and(inArray(bundles.id, ids), gt(bundles.expiresAt, Date.now())))
      .orderBy(desc(bundles.createdAt))
      .limit(100);
    const items = await Promise.all(
      rows.map(async (row) => {
        const baseline = row.baselineRunId
          ? await deps.db.query.runs.findFirst({
              where: eq(runs.id, row.baselineRunId),
            })
          : undefined;
        return {
          id: row.id,
          title: row.title,
          url: row.url,
          createdAt: row.createdAt,
          expiresAt: row.expiresAt,
          redactionCount: row.redactionCount,
          stepsOriginal: row.stepsOriginal,
          stepsPruned: row.stepsPruned,
          baselineRunId: row.baselineRunId,
          baselineStatus: baseline?.status ?? null,
          baselineVerdict: baseline?.verdict ?? null,
        };
      }),
    );
    return items;
  });

  async function bundleDetailPayload(row: typeof bundles.$inferSelect) {
    const bundle = await readBundleFile(row.path);
    const runRows = await deps.db
      .select()
      .from(runs)
      .where(eq(runs.bundleId, row.id))
      .orderBy(desc(runs.startedAt));
    const baseline = row.baselineRunId
      ? runRows.find((r) => r.id === row.baselineRunId)
      : undefined;

    let cachedSummary: unknown = null;
    try {
      cachedSummary = AiSummary.parse(
        JSON.parse(
          await readFile(summaryFilePath(deps.dataDir, row.id), "utf8"),
        ),
      );
    } catch {
      cachedSummary = null;
    }

    return {
      id: row.id,
      title: row.title,
      url: row.url,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      redactionCount: row.redactionCount,
      stepsOriginal: row.stepsOriginal,
      stepsPruned: row.stepsPruned,
      baselineRunId: row.baselineRunId,
      baselineStatus: baseline?.status ?? null,
      baselineVerdict: baseline?.verdict ?? null,
      geminiEnabled: isGeminiEnabled(),
      summary: cachedSummary,
      bundle,
      runs: runRows.map((r) => ({
        id: r.id,
        mode: r.mode,
        targetUrl: r.targetUrl,
        status: r.status,
        verdict: r.verdict,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        error: r.error,
      })),
    };
  }

  typed.get(
    "/api/bundles/:id",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      return bundleDetailPayload(row);
    },
  );

  typed.get(
    "/api/share/:token",
    {
      schema: {
        params: z.object({ token: z.string() }),
      },
    },
    async (req, reply) => {
      const link = await deps.db.query.shareLinks.findFirst({
        where: eq(shareLinks.tokenHash, hashToken(req.params.token)),
      });
      if (!link || link.expiresAt < Date.now()) {
        return reply
          .code(404)
          .send({ error: "Share link not found or expired" });
      }
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, link.bundleId),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      return { ...(await bundleDetailPayload(row)), readOnly: true };
    },
  );

  typed.delete(
    "/api/bundles/:id",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const authHeader = req.headers.authorization;
      const bearer = authHeader?.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : undefined;
      const token =
        (req.headers["x-delete-token"] as string | undefined) ?? bearer;

      if (!token || !tokensMatch(token, row.deleteTokenHash)) {
        return reply.code(403).send({ error: "Invalid delete token" });
      }

      const runRows = await deps.db
        .select({ id: runs.id })
        .from(runs)
        .where(eq(runs.bundleId, row.id));

      await deps.db.delete(bundles).where(eq(bundles.id, row.id));
      await rm(row.path, { force: true });
      await rm(summaryFilePath(deps.dataDir, row.id), { force: true });
      for (const r of runRows) {
        await rm(runArtifactsDir(deps.dataDir, r.id), {
          recursive: true,
          force: true,
        });
      }
      return { deleted: true, id: row.id };
    },
  );

  typed.post(
    "/api/bundles/:id/runs",
    {
      config: {
        rateLimit: deps.runRateLimit,
      },
      schema: {
        params: z.object({ id: z.string() }),
        body: z.strictObject({
          mode: z.enum(["reproduce", "verify-stubbed", "verify-live"]),
          targetUrl: z.string().url().max(2048).optional(),
          runs: z.number().int().min(1).max(10).optional(),
          stubPrefixes: z.array(z.string().max(256)).max(32).optional(),
        }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }

      const { mode, targetUrl, runs: count, stubPrefixes } = req.body;
      let baseline: RunResult | undefined;

      if (mode !== "reproduce") {
        if (!targetUrl) {
          return reply
            .code(400)
            .send({ error: "Verification requires targetUrl" });
        }
        try {
          await assertSafeUrl(targetUrl, {
            allowPrivateTargets: deps.allowPrivateTargets,
          });
        } catch (error) {
          return reply.code(403).send({
            error:
              "Blocked target URL: " +
              (error instanceof Error ? error.message : String(error)),
          });
        }

        const baselineRow = row.baselineRunId
          ? await deps.db.query.runs.findFirst({
              where: eq(runs.id, row.baselineRunId),
            })
          : undefined;
        baseline = hydrateBaseline(deps.dataDir, baselineRow);
        if (!baseline) {
          return reply.code(400).send({
            error:
              "Verification requires a completed REPRODUCED baseline run first",
          });
        }
      }

      try {
        deps.queue.assertCapacity();
      } catch (error) {
        if (error instanceof InsufficientMemoryError) {
          return reply.code(503).send({ error: error.message });
        }
        throw error;
      }

      const runId = randomId("run");
      await deps.db.insert(runs).values({
        id: runId,
        bundleId: row.id,
        mode,
        targetUrl: targetUrl ?? null,
        status: "queued",
      });

      deps.queue.enqueueRun({
        runId,
        bundleId: row.id,
        mode,
        targetUrl,
        runs: count,
        stubPrefixes,
        baseline,
      });

      return reply.code(202).send({ runId });
    },
  );

  typed.post(
    "/api/bundles/:id/prune",
    {
      config: {
        rateLimit: deps.runRateLimit,
      },
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      try {
        deps.queue.assertCapacity();
      } catch (error) {
        if (error instanceof InsufficientMemoryError) {
          return reply.code(503).send({ error: error.message });
        }
        throw error;
      }

      const runId = randomId("run");
      await deps.db.insert(runs).values({
        id: runId,
        bundleId: row.id,
        mode: "prune",
        targetUrl: null,
        status: "queued",
      });
      deps.queue.enqueuePrune({ runId, bundleId: row.id });
      return reply.code(202).send({ runId });
    },
  );

  typed.get(
    "/api/bundles/:id/spec",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const bundle = await readBundleFile(row.path);
      const baselineRow = row.baselineRunId
        ? await deps.db.query.runs.findFirst({
            where: eq(runs.id, row.baselineRunId),
          })
        : undefined;
      const baseline = hydrateBaseline(deps.dataDir, baselineRow);
      const files = generateSpecFiles(bundle, baseline);
      const zipInput: Record<string, Uint8Array> = {};
      for (const [name, content] of Object.entries(files)) {
        zipInput[name] = strToU8(content);
      }
      const zipped = zipSync(zipInput);
      return reply
        .header("Content-Type", "application/zip")
        .header(
          "Content-Disposition",
          `attachment; filename="repro-spec-${row.id}.zip"`,
        )
        .send(Buffer.from(zipped));
    },
  );

  typed.get(
    "/api/bundles/:id/spec/preview",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const bundle = await readBundleFile(row.path);
      const baselineRow = row.baselineRunId
        ? await deps.db.query.runs.findFirst({
            where: eq(runs.id, row.baselineRunId),
          })
        : undefined;
      const baseline = hydrateBaseline(deps.dataDir, baselineRow);
      return { files: generateSpecFiles(bundle, baseline) };
    },
  );

  typed.get(
    "/api/share/:token/spec/preview",
    {
      schema: {
        params: z.object({ token: z.string() }),
      },
    },
    async (req, reply) => {
      const link = await deps.db.query.shareLinks.findFirst({
        where: eq(shareLinks.tokenHash, hashToken(req.params.token)),
      });
      if (!link || link.expiresAt < Date.now()) {
        return reply
          .code(404)
          .send({ error: "Share link not found or expired" });
      }
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, link.bundleId),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const bundle = await readBundleFile(row.path);
      const baselineRow = row.baselineRunId
        ? await deps.db.query.runs.findFirst({
            where: eq(runs.id, row.baselineRunId),
          })
        : undefined;
      const baseline = hydrateBaseline(deps.dataDir, baselineRow);
      return { files: generateSpecFiles(bundle, baseline) };
    },
  );

  typed.get(
    "/api/bundles/:id/download",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const raw = await readFile(row.path);
      return reply
        .header("Content-Type", "application/json")
        .header("Content-Disposition", `attachment; filename="${row.id}.repro"`)
        .send(raw);
    },
  );

  typed.post(
    "/api/bundles/:id/summary",
    {
      config: { rateLimit: deps.runRateLimit },
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.bundles.findFirst({
        where: eq(bundles.id, req.params.id),
      });
      if (!row || row.expiresAt < Date.now()) {
        return reply.code(404).send({ error: "Bundle not found" });
      }
      const cachePath = summaryFilePath(deps.dataDir, row.id);
      try {
        const cached = AiSummary.parse(
          JSON.parse(await readFile(cachePath, "utf8")),
        );
        return { available: true, cached: true, summary: cached };
      } catch {
        /* Cache miss */
      }

      if (!isGeminiEnabled()) {
        return {
          available: false,
          cached: false,
          summary: null,
          reason: "disabled",
        };
      }

      const bundle = await readBundleFile(row.path);
      const baselineRow = row.baselineRunId
        ? await deps.db.query.runs.findFirst({
            where: eq(runs.id, row.baselineRunId),
          })
        : undefined;
      const result = await generateBundleSummary(bundle, baselineRow?.verdict);

      if (result.summary) {
        await writeFile(cachePath, JSON.stringify(result.summary), "utf8");
      } else {
        req.log.warn({ reason: result.reason }, "Gemini analysis unavailable");
      }
      return { available: true, cached: false, ...result };
    },
  );
}
