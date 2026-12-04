import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { env } from "./env";
import { migrateUp } from "./migrations";
import * as schema from "./schema";

export class GridMissingError extends Error {
  constructor(public readonly file: string) {
    super(`No match data at ${file}. Run \`make ingest\` first.`);
    this.name = "GridMissingError";
  }
}

export type AppOrm = BetterSQLite3Database<typeof schema>;

interface Handles {
  grid?: { db: Database.Database; mtimeMs: number; ino: number; champions: Set<string> };
  app?: { sqlite: Database.Database; orm: AppOrm; file: string };
}

// Survive Next.js dev reloads without leaking file handles.
const store = globalThis as unknown as { __burnNotice?: Handles };
const handles: Handles = (store.__burnNotice ??= {});

/**
 * Read-only handle on grid.sqlite. `burn ingest` replaces the file atomically, so we
 * reopen whenever its inode or mtime changes.
 */
export function gridDb(): Database.Database {
  const file = env().gridDb;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    handles.grid?.db.close();
    handles.grid = undefined;
    throw new GridMissingError(file);
  }
  const cached = handles.grid;
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.ino === stat.ino) return cached.db;
  cached?.db.close();
  const db = new Database(file, { readonly: true, fileMustExist: true });
  const champions = new Set(
    (db.prepare("SELECT id FROM champion").all() as { id: string }[]).map((r) => r.id),
  );
  handles.grid = { db, mtimeMs: stat.mtimeMs, ino: stat.ino, champions };
  return db;
}

export function knownChampions(): Set<string> {
  gridDb();
  return handles.grid?.champions ?? new Set();
}

export function appDb(): AppOrm {
  const file = env().appDb;
  if (handles.app && handles.app.file === file) return handles.app.orm;
  fs.mkdirSync(path.dirname(/*turbopackIgnore: true*/ file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  migrateUp(sqlite, path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle"));
  const orm = drizzle(sqlite, { schema });
  handles.app = { sqlite, orm, file };
  return orm;
}

/**
 * Close both databases on exit. `next start` turns SIGTERM/SIGINT into `process.exit`, which
 * fires this synchronously: the WAL is checkpointed and the -wal/-shm files are removed, so a
 * stopped app leaves a single self-contained app.sqlite.
 */
export function closeAll(): void {
  handles.grid?.db.close();
  handles.grid = undefined;
  if (handles.app) {
    try {
      handles.app.sqlite.pragma("wal_checkpoint(TRUNCATE)");
    } finally {
      handles.app.sqlite.close();
      handles.app = undefined;
    }
  }
}

const hooks = globalThis as unknown as { __burnNoticeExitHook?: boolean };
if (!hooks.__burnNoticeExitHook) {
  hooks.__burnNoticeExitHook = true;
  process.once("exit", (code) => {
    const open = Boolean(handles.app);
    closeAll();
    // Server only: CLI scripts (seed, backup) share this module and don't need the line.
    if (process.env.NEXT_RUNTIME) console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", msg: "shutdown", exitCode: code, closedAppDb: open }));
  });
}
