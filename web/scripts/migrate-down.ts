/**
 * make db-down: roll app.sqlite back one migration (after `make backup`). Use when rolling the
 * code back to a release that predates the newest migration. Run with the app stopped.
 */
import path from "node:path";
import Database from "better-sqlite3";
import { env } from "../src/server/env";
import { applied, migrateDownOne } from "../src/server/migrations";

const db = new Database(env().appDb, { fileMustExist: true });
try {
  const name = migrateDownOne(db, path.join(process.cwd(), "drizzle"));
  console.log(`Rolled back ${name}; ${applied(db).length} migration(s) remain applied.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  db.close();
}
