/**
 * make migrate-check: prove app.sqlite migrations are safe on real-looking data.
 *
 *   1. up from empty -> seed 3 scenarios -> snapshot every row
 *   2. down one (0001 -> 0000): rows unchanged, CHECKs gone
 *   3. up again: rows unchanged, schema identical to step 1, CHECKs enforced
 *   4. down to empty and up again on an empty database
 *   5. control: running 0001 with foreign keys ON (Drizzle's default) would cascade-delete
 *      the seeded games and actions; our migrateUp() must not.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { applied, journal, migrateDownOne, migrateUp } from "../src/server/migrations";

const folder = path.join(process.cwd(), "drizzle");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-migrate-"));
const failures: string[] = [];
const expect = (ok: boolean, label: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures.push(label);
};

function open(name: string): Database.Database {
  const db = new Database(path.join(dir, name));
  db.pragma("foreign_keys = ON");
  return db;
}

function seed(db: Database.Database): void {
  const now = "2026-12-03T00:00:00.000Z";
  db.transaction(() => {
    for (let s = 1; s <= 3; s += 1) {
      const id = `00000000-0000-4000-8000-00000000000${s}`;
      db.prepare("INSERT INTO scenario VALUES (?, ?, '47351', '47363', 5, 'hard', NULL, ?, ?)").run(id, `Seed ${s}`, now, now);
      for (let g = 1; g <= s; g += 1) {
        const gid = Number(
          db.prepare("INSERT INTO scenario_game (scenario_id, game_number, our_side, first_pick, winner) VALUES (?, ?, 'blue', 'us', ?)").run(id, g, g < s ? "us" : null)
            .lastInsertRowid,
        );
        for (let q = 1; q <= (g < s ? 20 : 7); q += 1) {
          db.prepare("INSERT INTO scenario_action (scenario_id, scenario_game_id, seq, kind, team, champion_id) VALUES (?, ?, ?, ?, 'us', ?)").run(
            id, gid, q, q <= 6 || (q >= 13 && q <= 16) ? "ban" : "pick", `c-${s}-${g}-${q}`,
          );
        }
      }
    }
  })();
}

function rows(db: Database.Database): string {
  return JSON.stringify(
    ["scenario", "scenario_game", "scenario_action"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()),
  );
}

function schema(db: Database.Database): string {
  return JSON.stringify(
    db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name").all(),
  );
}

function rejectsBadSeq(db: Database.Database): boolean {
  try {
    db.prepare("UPDATE scenario_action SET seq = 25 WHERE id = (SELECT MIN(id) FROM scenario_action)").run();
    return false;
  } catch {
    return true;
  }
}

const total = journal(folder).length;
console.log(`migrate-check (${total} migrations, temp dir ${dir})`);

const db = open("app.sqlite");
migrateUp(db, folder);
expect(applied(db).length === total, `up from empty applies all ${total} migrations`);
seed(db);
const seeded = rows(db);
const fullSchema = schema(db);
const counts = db.prepare("SELECT (SELECT COUNT(*) FROM scenario) s, (SELECT COUNT(*) FROM scenario_game) g, (SELECT COUNT(*) FROM scenario_action) a").get() as { s: number; g: number; a: number };
console.log(`  seeded ${counts.s} scenarios, ${counts.g} games, ${counts.a} actions`);
expect(rejectsBadSeq(db), "CHECK rejects seq 25 at head");

const tag = migrateDownOne(db, folder);
expect(rows(db) === seeded, `down ${tag}: every row kept`);
expect(!rejectsBadSeq(db) && (db.prepare("UPDATE scenario_action SET seq = 1 WHERE seq = 25").run(), true), `down ${tag}: CHECKs removed`);

migrateUp(db, folder);
expect(rows(db) === seeded, "up again: every row kept");
expect(schema(db) === fullSchema, "up again: schema identical to the first up");
expect(rejectsBadSeq(db), "up again: CHECKs enforced");

while (applied(db).length > 0) migrateDownOne(db, folder);
expect(schema(db) === "[]", "down to empty removes every app table");
migrateUp(db, folder);
expect(schema(db) === fullSchema, "up from empty again gives the same schema");
db.close();

// Control: what Drizzle's plain migrate() does to the same data with foreign keys ON.
const control = open("control.sqlite");
const first = journal(folder)[0];
if (first) {
  const only0000 = path.join(dir, "only-0000");
  fs.mkdirSync(path.join(only0000, "meta"), { recursive: true });
  fs.copyFileSync(path.join(folder, `${first.tag}.sql`), path.join(only0000, `${first.tag}.sql`));
  fs.writeFileSync(path.join(only0000, "meta", "_journal.json"), JSON.stringify({ version: "7", dialect: "sqlite", entries: [first] }));
  migrate(drizzle(control), { migrationsFolder: only0000 });
  seed(control);
  migrate(drizzle(control), { migrationsFolder: folder });
  const left = (control.prepare("SELECT COUNT(*) c FROM scenario_action").get() as { c: number }).c;
  expect(left < counts.a, `control: plain migrate with foreign keys ON loses actions (${counts.a} -> ${left}); migrateUp keeps them`);
}
control.close();
fs.rmSync(dir, { recursive: true, force: true });

console.log(failures.length ? `Result: FAIL (${failures.length})` : "Result: OK");
process.exit(failures.length ? 1 : 0);
