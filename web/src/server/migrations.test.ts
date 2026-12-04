import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { MigrationError, applied, journal, migrateDownOne, migrateUp } from "./migrations";

const folder = path.join(process.cwd(), "drizzle");
const dirs: string[] = [];

function fresh(): Database.Database {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-mig-"));
  dirs.push(dir);
  const db = new Database(path.join(dir, "app.sqlite"));
  db.pragma("foreign_keys = ON");
  return db;
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function seed(db: Database.Database): void {
  db.prepare("INSERT INTO scenario VALUES ('s1', 'S', '1', '2', 3, 'hard', NULL, 't', 't')").run();
  const g = Number(db.prepare("INSERT INTO scenario_game (scenario_id, game_number, our_side, first_pick) VALUES ('s1', 1, 'blue', 'us')").run().lastInsertRowid);
  db.prepare("INSERT INTO scenario_action (scenario_id, scenario_game_id, seq, kind, team, champion_id) VALUES ('s1', ?, 1, 'ban', 'us', 'c1')").run(g);
}

const count = (db: Database.Database) => (db.prepare("SELECT COUNT(*) c FROM scenario_action").get() as { c: number }).c;

describe("app.sqlite migrations", () => {
  it("applies every migration and leaves foreign keys on", () => {
    const db = fresh();
    migrateUp(db, folder);
    expect(applied(db)).toHaveLength(journal(folder).length);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    migrateUp(db, folder); // idempotent
    expect(applied(db)).toHaveLength(journal(folder).length);
  });

  it("rolls back and forward without losing rows", () => {
    const db = fresh();
    migrateUp(db, folder);
    seed(db);
    expect(migrateDownOne(db, folder)).toMatch(/constraints/);
    expect(count(db)).toBe(1);
    migrateUp(db, folder);
    expect(count(db)).toBe(1);
    expect(() => db.prepare("UPDATE scenario_action SET seq = 99").run()).toThrow(/CHECK/);
  });

  it("refuses to roll back past empty, and reports a missing down file", () => {
    const db = fresh();
    expect(() => migrateDownOne(db, folder)).toThrow(MigrationError);
    migrateUp(db, folder);
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "burn-mig-copy-"));
    dirs.push(copy);
    fs.cpSync(folder, copy, { recursive: true });
    fs.rmSync(path.join(copy, "down"), { recursive: true });
    expect(() => migrateDownOne(db, copy)).toThrow(/missing down migration/);
  });

  it("fails loudly if a migration leaves broken foreign keys", () => {
    const db = fresh();
    migrateUp(db, folder);
    db.pragma("foreign_keys = OFF");
    db.prepare("INSERT INTO scenario_game (scenario_id, game_number, our_side, first_pick) VALUES ('ghost', 1, 'blue', 'us')").run();
    db.prepare("DELETE FROM __drizzle_migrations WHERE created_at = (SELECT MAX(created_at) FROM __drizzle_migrations)").run();
    expect(() => migrateUp(db, folder)).toThrow(/foreign key check failed/);
  });
});
