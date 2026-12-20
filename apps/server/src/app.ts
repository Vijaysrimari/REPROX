import { inArray } from "drizzle-orm";
import { runs } from "./db/schema.js";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { strToU8, unzipSync, zipSync } from "fflate";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { openDatabase } from "./db/index.js";
import { isGeminiEnabled } from "./gemini.js";
import { JobQueue } from "./queue.js";
import { registerBundleRoutes } from "./routes/bundles.js";
import { registerRunRoutes } from "./routes/runs.js";
import { cleanupExpired, ensureDataLayout } from "./storage.js";

export const MAX_JSON_DEPTH = 64;
export const MAX_BODY_BYTES = 25 * 1024 * 1024;

export function parseJsonBounded(
  raw: string,
  maxDepth = MAX_JSON_DEPTH,
): unknown {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === 92 /* \ */) {
        escaped = true;
      } else if (ch === 34 /* " */) {
        inString = false;
      }
      continue;
    }
    if (ch === 34 /* " */) {
      inString = true;
    } else if (ch === 123 /* { */ || ch === 91 /* [ */) {
      depth++;
      if (depth > maxDepth) {
        throw new Error(`JSON nesting depth exceeds ${maxDepth}`);
      }
    } else if (ch === 125 /* } */ || ch === 93 /* ] */) {
      depth--;
    }
  }
  return JSON.parse(raw) as unknown;
}

export interface AppOptions {
  dataDir?: string;
  publicUrl?: string;
  ttlDays?: number;
  allowPrivateTargets?: boolean;
  maxConcurrency?: number;
  minFreeRamMb?: number;
  webDistDir?: string;
  extensionZipPath?: string;
  logger?: boolean;
  enqueueBaseline?: boolean;
  uploadLimit?: number;
  runLimit?: number;
}

function defaultWebDist(): string | undefined {
  const candidates = [
    resolve(fileURLToPath(new URL("../../web/dist", import.meta.url))),
    resolve(fileURLToPath(new URL("../web-dist", import.meta.url))),
    resolve(process.cwd(), "apps/web/dist"),
  ];
  return candidates.find((dir) => existsSync(join(dir, "index.html")));
}

async function collectFiles(
  dir: string,
  root: string,
  out: Record<string, Uint8Array>,
): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(abs, root, out);
    } else {
      const rel = relative(root, abs).replace(/\\/g, "/");
      out[rel] = new Uint8Array(await readFile(abs));
    }
  }
}

async function buildExtensionArchive(
  publicUrl: string,
  explicitPath?: string,
): Promise<Uint8Array | null> {
  const zipCandidates = [
    ...(explicitPath ? [resolve(explicitPath)] : []),
    resolve(
      fileURLToPath(
        new URL("../../extension/reprobox-extension.zip", import.meta.url),
      ),
    ),
    resolve(
      fileURLToPath(new URL("../reprobox-extension.zip", import.meta.url)),
    ),
    resolve(process.cwd(), "apps/extension/reprobox-extension.zip"),
    resolve(process.cwd(), "reprobox-extension.zip"),
  ];
  let files: Record<string, Uint8Array> | undefined;
  const zipPath = zipCandidates.find((p) => existsSync(p));
  if (zipPath) {
    files = unzipSync(new Uint8Array(await readFile(zipPath)));
  } else {
    const distCandidates = [
      resolve(fileURLToPath(new URL("../../extension/dist", import.meta.url))),
      resolve(process.cwd(), "apps/extension/dist"),
    ];
    const distDir = distCandidates.find((d) =>
      existsSync(join(d, "manifest.json")),
    );
    if (distDir) {
      files = {};
      await collectFiles(distDir, distDir, files);
    }
  }
  if (!files) return null;
  files["defaults.json"] = strToU8(
    JSON.stringify({ server: new URL(publicUrl).origin }, null, 2) + "\n",
  );
  return zipSync(files);
}

export async function buildApp(options: AppOptions = {}): Promise<{
  app: FastifyInstance;
  queue: JobQueue;
  dataDir: string;
}> {
  const dataDir = resolve(options.dataDir ?? process.env.DATA_DIR ?? "/data");
  await ensureDataLayout(dataDir);
  const { sqlite, db } = openDatabase(join(dataDir, "reprobox.db"));

  // Jobs are in-process. A restarted worker cannot resume prior browser contexts.
  await db
    .update(runs)
    .set({
      status: "error",
      verdict: "INFRA_ERROR",
      finishedAt: Date.now(),
      error: "Replay worker restarted before this job completed",
    })
    .where(inArray(runs.status, ["queued", "running"]));

  const publicUrl =
    options.publicUrl ?? process.env.PUBLIC_URL ?? "http://localhost:8787";
  const ttlDays = options.ttlDays ?? (Number(process.env.TTL_DAYS) || 14);
  const allowPrivateTargets =
    options.allowPrivateTargets ?? process.env.ALLOW_PRIVATE_TARGETS === "true";

  const queue = new JobQueue(db, {
    dataDir,
    concurrency: options.maxConcurrency,
    minFreeRamMb: options.minFreeRamMb,
    allowPrivateTargets,
  });

  const app = Fastify({
    bodyLimit: MAX_BODY_BYTES,
    logger: options.logger ?? {
      level: process.env.LOG_LEVEL ?? "info",
      redact: ["req.headers.authorization", 'req.headers["x-delete-token"]'],
      serializers: {
        req(request) {
          return {
            method: request.method,
            route: request.routeOptions?.url ?? "(unmatched)",
          };
        },
      },
    },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        done(null, parseJsonBounded(body as string, MAX_JSON_DEPTH));
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        (err as Error & { statusCode?: number }).statusCode = 400;
        done(err, undefined);
      }
    },
  );

  const allowedOrigin = new URL(publicUrl).origin;
  await app.register(cors, {
    delegator: async (req: FastifyRequest) => {
      const reqHost = req.headers.host;
      return {
        origin: (
          origin: string | undefined,
          cb: (err: Error | null, allow: boolean) => void,
        ) => {
          if (!origin) {
            cb(null, true);
            return;
          }
          let sameHost = false;
          try {
            sameHost = Boolean(reqHost && new URL(origin).host === reqHost);
          } catch {
            sameHost = false;
          }
          if (
            sameHost ||
            origin === allowedOrigin ||
            origin === "http://localhost:5173" ||
            origin === "http://127.0.0.1:5173" ||
            /^chrome-extension:\/\//.test(origin)
          ) {
            cb(null, true);
            return;
          }
          cb(new Error("Origin not allowed by CORS"), false);
        },
      };
    },
  });

  await app.register(rateLimit, { global: false });

  app.get("/healthz", async () => ({
    ok: true,
    freeRamMb: queue.freeRamMb(),
    queuePending: queue.pending,
    geminiEnabled: isGeminiEnabled(),
  }));

  app.get("/api/extension.zip", async (_req, reply) => {
    const archive = await buildExtensionArchive(
      publicUrl,
      options.extensionZipPath,
    );
    if (!archive) {
      return reply.code(404).send({ error: "Extension package not built" });
    }
    return reply
      .header("Content-Type", "application/zip")
      .header(
        "Content-Disposition",
        'attachment; filename="reprobox-extension.zip"',
      )
      .header("Cache-Control", "no-store")
      .send(Buffer.from(archive));
  });

  await registerBundleRoutes(app, {
    db,
    queue,
    dataDir,
    ttlDays,
    publicUrl,
    allowPrivateTargets,
    enqueueBaseline: options.enqueueBaseline ?? true,
    uploadRateLimit: {
      max: options.uploadLimit ?? 30,
      timeWindow: "1 hour",
    },
    runRateLimit: {
      max: options.runLimit ?? 20,
      timeWindow: "1 hour",
    },
  });

  await registerRunRoutes(app, { db, queue, dataDir });

  const webDist = options.webDistDir ?? defaultWebDist();
  if (webDist && existsSync(join(webDist, "index.html"))) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not found" });
    });
  }

  const cleanupTimer = setInterval(() => {
    void cleanupExpired(db, dataDir).catch(() => {});
  }, 3_600_000);
  cleanupTimer.unref();

  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    await queue.close();
    sqlite.close();
  });

  return { app, queue, dataDir };
}
