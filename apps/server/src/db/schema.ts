import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const bundles = sqliteTable("bundles", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  redactionCount: integer("redaction_count").notNull(),
  stepsOriginal: integer("steps_original").notNull(),
  stepsPruned: integer("steps_pruned"),
  path: text("path").notNull(),
  baselineRunId: text("baseline_run_id"),
  shareTokenHash: text("share_token_hash").notNull(),
  deleteTokenHash: text("delete_token_hash").notNull(),
});

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  bundleId: text("bundle_id")
    .notNull()
    .references(() => bundles.id, { onDelete: "cascade" }),
  mode: text("mode").notNull(),
  targetUrl: text("target_url"),
  status: text("status").notNull(),
  verdict: text("verdict"),
  perRunJson: text("per_run_json"),
  warningsJson: text("warnings_json"),
  startedAt: integer("started_at"),
  finishedAt: integer("finished_at"),
  error: text("error"),
});

export const artifacts = sqliteTable("artifacts", {
  id: text("id").primaryKey(),
  runId: text("run_id")
    .notNull()
    .references(() => runs.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  path: text("path").notNull(),
  bytes: integer("bytes").notNull(),
});

export const shareLinks = sqliteTable("share_links", {
  tokenHash: text("token_hash").primaryKey(),
  bundleId: text("bundle_id")
    .notNull()
    .references(() => bundles.id, { onDelete: "cascade" }),
  expiresAt: integer("expires_at").notNull(),
});
