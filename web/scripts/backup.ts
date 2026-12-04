/**
 * Back up and restore app.sqlite (saved scenarios). grid.sqlite needs no backup: `make ingest`
 * rebuilds it from the GRID data.
 *
 *   make backup                  -> .data/backups/app-<UTC timestamp>.sqlite (keeps the newest 20)
 *   make restore FILE=<backup>   -> checks the backup, saves the current db first, then swaps it in
 *
 * Restore with the app stopped: a running server keeps its open handle on the old file.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { env } from "../src/server/env";

const KEEP = 20;
const appFile = env().appDb;
const dir = path.join(env().dataDir, "backups");

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

async function backup(label = "app"): Promise<string> {
  if (!fs.existsSync(appFile)) throw new Error(`No scenario database at ${appFile} yet; nothing to back up.`);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${label}-${stamp()}.sqlite`);
  const db = new Database(appFile, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target); // online, consistent, includes the WAL
  } finally {
    db.close();
  }
  // One self-contained file: no -wal/-shm side files to lose when copying a backup around.
  const copy = new Database(target);
  copy.pragma("journal_mode = DELETE");
  copy.close();
  const old = fs
    .readdirSync(dir)
    .filter((f) => /^app-\d{8}T\d{6}Z\.sqlite$/.test(f))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f));
  return target;
}

function check(file: string): { scenarios: number; actions: number; migrations: number } {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const ok = db.pragma("integrity_check", { simple: true });
    if (ok !== "ok") throw new Error(`${file} failed integrity_check: ${String(ok)}`);
    const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
      scenarios: n("SELECT COUNT(*) n FROM scenario"),
      actions: n("SELECT COUNT(*) n FROM scenario_action"),
      migrations: n("SELECT COUNT(*) n FROM __drizzle_migrations"),
    };
  } finally {
    db.close();
  }
}

async function restore(file: string): Promise<void> {
  const source = path.resolve(file);
  if (!fs.existsSync(source)) throw new Error(`Backup not found: ${source}`);
  const counts = check(source);
  if (fs.existsSync(appFile)) {
    const safety = await backup("pre-restore");
    console.log(`Saved the current database to ${path.relative(process.cwd(), safety)}`);
  }
  const tmp = `${appFile}.restore-tmp`;
  fs.copyFileSync(source, tmp);
  for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${appFile}${suffix}`, { force: true });
  fs.renameSync(tmp, appFile);
  console.log(
    `Restored ${path.basename(source)}: ${counts.scenarios} scenarios, ${counts.actions} actions, ` +
      `${counts.migrations} migrations applied (newer migrations run on next start).`,
  );
}

async function main(): Promise<void> {
  const [command, arg] = process.argv.slice(2);
  if (command === "backup") {
    const target = await backup();
    const c = check(target);
    console.log(`Backup ${path.relative(process.cwd(), target)}: ${c.scenarios} scenarios, ${c.actions} actions`);
  } else if (command === "restore" && arg) {
    await restore(arg);
  } else {
    console.error("usage: backup.ts backup | restore <file>");
    process.exitCode = 2;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
