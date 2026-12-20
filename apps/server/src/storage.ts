import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { lt } from "drizzle-orm";
import type { ReproBundle } from "@reprobox/shared";
import type { AppDatabase } from "./db/index.js";
import { bundles, shareLinks } from "./db/schema.js";

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function randomToken(bytes = 16): string {
  return randomBytes(bytes).toString("base64url");
}

export function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}

export function tokensMatch(rawToken: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashToken(rawToken), "utf8");
  const expected = Buffer.from(expectedHash, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function ensureDataLayout(dataDir: string): Promise<void> {
  await mkdir(join(dataDir, "bundles"), { recursive: true });
  await mkdir(join(dataDir, "runs"), { recursive: true });
}

export function bundleFilePath(dataDir: string, id: string): string {
  return join(dataDir, "bundles", `${id}.repro`);
}

export function summaryFilePath(dataDir: string, id: string): string {
  return join(dataDir, "bundles", `${id}.summary.json`);
}

export function runArtifactsDir(dataDir: string, runId: string): string {
  return join(dataDir, "runs", runId);
}

export async function saveBundleFile(
  dataDir: string,
  id: string,
  bundle: ReproBundle,
): Promise<string> {
  const path = bundleFilePath(dataDir, id);
  const tmp = path + "." + randomToken(12) + ".tmp";
  try {
    await writeFile(tmp, JSON.stringify(bundle), {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
  return path;
}

export async function readBundleFile(path: string): Promise<ReproBundle> {
  return JSON.parse(await readFile(path, "utf8")) as ReproBundle;
}

export function classifyArtifactKind(filePath: string): string {
  const base = basename(filePath);
  if (base === "trace.zip") return "trace";
  if (base === "diff.png") return "diff";
  if (base === "before.png") return "before";
  if (base === "after.png") return "after";
  if (base === "failure-point.png") return "failure-screenshot";
  if (base.endsWith(".webm")) return "video";
  if (base.endsWith(".jpg") || base.endsWith(".png")) return "screenshot";
  if (base === "result.json") return "result";
  return "other";
}

export function safeResolveWithin(baseDir: string, unsafeRel: string): string {
  const root = resolve(baseDir);
  const candidate = resolve(root, unsafeRel);
  const rel = relative(root, candidate);
  if (
    !rel ||
    isAbsolute(rel) ||
    rel.startsWith("..") ||
    rel.includes(`..${sep}`) ||
    candidate === root
  ) {
    throw new Error("Invalid artifact path");
  }
  return candidate;
}

export async function fileByteSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch {
    return 0;
  }
}

export async function cleanupExpired(
  db: AppDatabase,
  dataDir: string,
  now = Date.now(),
): Promise<number> {
  const expired = await db
    .select({ id: bundles.id, path: bundles.path })
    .from(bundles)
    .where(lt(bundles.expiresAt, now));

  for (const row of expired) {
    const runRows = await db.query.runs?.findMany({
      where: (r, { eq }) => eq(r.bundleId, row.id),
      columns: { id: true },
    });
    for (const r of runRows ?? []) {
      await rm(runArtifactsDir(dataDir, r.id), {
        recursive: true,
        force: true,
      });
    }
    await rm(row.path, { force: true });
    await rm(summaryFilePath(dataDir, row.id), { force: true });
  }

  if (expired.length) {
    await db.delete(bundles).where(lt(bundles.expiresAt, now));
  }
  await db.delete(shareLinks).where(lt(shareLinks.expiresAt, now));
  return expired.length;
}
