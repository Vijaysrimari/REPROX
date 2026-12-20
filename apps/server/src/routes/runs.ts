import { createReadStream } from "node:fs";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppDatabase } from "../db/index.js";
import { artifacts, bundles, runs } from "../db/schema.js";
import type { JobQueue, RunEvent } from "../queue.js";
import { runArtifactsDir, safeResolveWithin } from "../storage.js";

function mimeFor(path: string): string {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webm")) return "video/webm";
  if (path.endsWith(".zip")) return "application/zip";
  if (path.endsWith(".json")) return "application/json";
  return "application/octet-stream";
}

export async function registerRunRoutes(
  app: FastifyInstance,
  deps: { db: AppDatabase; queue: JobQueue; dataDir: string },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.addHook("preHandler", async (req, reply) => {
    if (!req.routeOptions.url?.startsWith("/api/runs/")) return;
    const { id } = req.params as { id: string };
    const parent = await deps.db
      .select({ expiresAt: bundles.expiresAt })
      .from(runs)
      .innerJoin(bundles, eq(bundles.id, runs.bundleId))
      .where(eq(runs.id, id))
      .get();
    if (!parent || parent.expiresAt <= Date.now())
      return reply.code(404).send({ error: "Run not found" });
  });

  typed.get(
    "/api/runs/:id",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.runs.findFirst({
        where: eq(runs.id, req.params.id),
      });
      if (!row) {
        return reply.code(404).send({ error: "Run not found" });
      }
      const artRows = await deps.db
        .select()
        .from(artifacts)
        .where(eq(artifacts.runId, row.id));
      const parsedPerRun = row.perRunJson
        ? (JSON.parse(row.perRunJson) as {
            bundleHash: string;
            perRun: unknown[];
            pruneReport?: unknown;
          })
        : null;

      return {
        id: row.id,
        bundleId: row.bundleId,
        mode: row.mode,
        targetUrl: row.targetUrl,
        status: row.status,
        verdict: row.verdict,
        bundleHash: parsedPerRun?.bundleHash ?? null,
        perRun: parsedPerRun?.perRun ?? [],
        pruneReport: parsedPerRun?.pruneReport ?? null,
        warnings: row.warningsJson
          ? (JSON.parse(row.warningsJson) as string[])
          : [],
        artifacts: artRows.map((a) => ({
          id: a.id,
          kind: a.kind,
          name: a.path,
          bytes: a.bytes,
          url: `/api/runs/${row.id}/artifacts/${a.path}`,
        })),
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        error: row.error,
      };
    },
  );

  typed.get(
    "/api/runs/:id/events",
    {
      schema: {
        params: z.object({ id: z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.runs.findFirst({
        where: eq(runs.id, req.params.id),
      });
      if (!row) {
        return reply.code(404).send({ error: "Run not found" });
      }

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      const send = (event: RunEvent) => {
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      send({
        type: "status",
        status: row.status,
        verdict: row.verdict,
        error: row.error,
      });

      if (row.status === "done" || row.status === "error") {
        send(
          row.status === "done"
            ? { type: "done", status: "done", verdict: row.verdict }
            : { type: "error", error: row.error ?? "Run failed" },
        );
        reply.raw.end();
        return reply;
      }

      const unsubscribe = deps.queue.subscribe(row.id, (ev) => {
        send(ev);
        if (ev.type === "done" || ev.type === "error") {
          unsubscribe();
          reply.raw.end();
        }
      });

      req.raw.on("close", () => {
        unsubscribe();
      });
      return reply;
    },
  );

  typed.get(
    "/api/runs/:id/artifacts/*",
    {
      schema: {
        params: z.object({ id: z.string(), "*": z.string() }),
      },
    },
    async (req, reply) => {
      const row = await deps.db.query.runs.findFirst({
        where: eq(runs.id, req.params.id),
      });
      if (!row) {
        return reply.code(404).send({ error: "Run not found" });
      }
      const rel = req.params["*"];
      let absPath: string;
      try {
        absPath = safeResolveWithin(runArtifactsDir(deps.dataDir, row.id), rel);
      } catch {
        return reply.code(400).send({ error: "Invalid artifact path" });
      }

      const artRow = await deps.db.query.artifacts.findFirst({
        where: and(eq(artifacts.runId, row.id), eq(artifacts.path, rel)),
      });
      if (!artRow) {
        return reply.code(404).send({ error: "Artifact not found" });
      }

      try {
        const stream = createReadStream(absPath);
        await new Promise<void>((resolveStream, rejectStream) => {
          stream.once("open", () => resolveStream());
          stream.once("error", rejectStream);
        });
        return reply.header("Content-Type", mimeFor(absPath)).send(stream);
      } catch {
        return reply.code(404).send({ error: "Artifact not found" });
      }
    },
  );
}
