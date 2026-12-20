import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

export type AppDatabase = BetterSQLite3Database<typeof schema>;

function findMigrationsFolder(): string {
  const candidates = [
    resolve(fileURLToPath(new URL("../../drizzle", import.meta.url))),
    resolve(fileURLToPath(new URL("../drizzle", import.meta.url))),
    resolve(process.cwd(), "apps/server/drizzle"),
    resolve(process.cwd(), "drizzle"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "meta/_journal.json"))) return dir;
  }
  throw new Error("Database migrations directory not found");
}

export function openDatabase(dbPath: string): {
  sqlite: Database.Database;
  db: AppDatabase;
} {
  mkdirSync(dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: findMigrationsFolder() });
  return { sqlite, db };
}
