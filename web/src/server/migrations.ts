/**
 * app.sqlite migrations: Drizzle's generated "up" files in drizzle/, plus a hand-written
 * reverse for each in drizzle/down/<tag>.down.sql.
 *
 * SQLite can only add CHECK constraints by rebuilding a table (create new, copy, drop old,
 * rename). Dropping `scenario` while foreign keys are ON would cascade-delete every game and
 * action, and `PRAGMA foreign_keys` is ignored inside the migration transaction. So we turn
 * foreign keys OFF *before* migrating, check integrity afterwards, then turn them back ON.
 */

import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}

interface JournalEntry {
  idx: number;
  tag: string;
  when: number;
}

export function journal(folder: string): JournalEntry[] {
  const file = path.join(/*turbopackIgnore: true*/ folder, "meta", "_journal.json");
  return (JSON.parse(fs.readFileSync(file, "utf8")) as { entries: JournalEntry[] }).entries;
}

function assertIntegrity(sqlite: Database.Database): void {
  const broken = sqlite.prepare("PRAGMA foreign_key_check").all();
  if (broken.length > 0) {
    throw new MigrationError(`foreign key check failed after migration: ${JSON.stringify(broken.slice(0, 3))}`);
  }
}

/** Apply every pending migration with foreign keys off, then verify and re-enable them. */
export function migrateUp(sqlite: Database.Database, folder: string): void {
  sqlite.pragma("foreign_keys = OFF");
  try {
    migrate(drizzle(sqlite), { migrationsFolder: folder });
    assertIntegrity(sqlite);
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}

/** Applied migrations, oldest first (Drizzle records them by creation time). */
export function applied(sqlite: Database.Database): number[] {
  const exists = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get();
  if (!exists) return [];
  return (sqlite.prepare("SELECT created_at FROM __drizzle_migrations ORDER BY created_at").all() as { created_at: number }[]).map(
    (r) => Number(r.created_at),
  );
}

/** Reverse the most recent migration with its down file. Returns the tag rolled back. */
export function migrateDownOne(sqlite: Database.Database, folder: string): string {
  const done = applied(sqlite);
  const last = done.at(-1);
  if (last === undefined) throw new MigrationError("nothing to roll back");
  const entry = journal(folder).find((e) => e.when === last);
  if (!entry) throw new MigrationError(`no journal entry for migration created at ${last}`);
  const downFile = path.join(/*turbopackIgnore: true*/ folder, "down", `${entry.tag}.down.sql`);
  if (!fs.existsSync(downFile)) throw new MigrationError(`missing down migration ${downFile}`);
  const statements = fs
    .readFileSync(downFile, "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite.transaction(() => {
      for (const s of statements) sqlite.exec(s);
      sqlite.prepare("DELETE FROM __drizzle_migrations WHERE created_at = ?").run(last);
    })();
    assertIntegrity(sqlite);
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
  return entry.tag;
}
