/**
 * make schema-check: every table and column in the live grid.sqlite and a freshly migrated
 * app.sqlite must be documented in SCHEMA.md, and everything SCHEMA.md documents must exist.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { migrateUp } from "../src/server/migrations";

const repoRoot = path.resolve(process.cwd(), "..");
const doc = fs.readFileSync(path.join(repoRoot, "SCHEMA.md"), "utf8");

const documented = new Map<string, Set<string>>();
let current: string | null = null;
for (const line of doc.split("\n")) {
  const heading = /^### (\w+)/.exec(line);
  if (heading?.[1]) {
    current = heading[1];
    documented.set(current, new Set());
    continue;
  }
  const row = /^\| (\w+) \| [A-Z]/.exec(line);
  if (current && row?.[1] && row[1] !== "Column") documented.get(current)?.add(row[1]);
}

function live(db: Database.Database): Map<string, Set<string>> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'")
    .all() as { name: string }[];
  return new Map(
    tables.map((t) => [t.name, new Set((db.prepare(`PRAGMA table_info(${t.name})`).all() as { name: string }[]).map((c) => c.name))]),
  );
}

const problems: string[] = [];
const compare = (label: string, actual: Map<string, Set<string>>) => {
  for (const [table, cols] of actual) {
    const docCols = documented.get(table);
    if (!docCols) {
      problems.push(`${label}: table ${table} is not in SCHEMA.md`);
      continue;
    }
    for (const c of cols) if (!docCols.has(c)) problems.push(`${label}: ${table}.${c} is not in SCHEMA.md`);
    for (const c of docCols) if (!cols.has(c)) problems.push(`${label}: SCHEMA.md lists ${table}.${c}, which doesn't exist`);
  }
  return actual.size;
};

const dataDir = path.resolve(repoRoot, process.env.BURN_DATA_DIR || ".data");
const gridFile = path.join(dataDir, "grid.sqlite");
let gridTables = 0;
if (fs.existsSync(gridFile)) {
  const grid = new Database(gridFile, { readonly: true });
  gridTables = compare("grid.sqlite", live(grid));
  grid.close();
} else {
  console.log("  (no grid.sqlite: run make ingest to check it too)");
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-schema-"));
const app = new Database(path.join(dir, "app.sqlite"));
migrateUp(app, path.join(process.cwd(), "drizzle"));
const appTables = compare("app.sqlite", live(app));
app.close();
fs.rmSync(dir, { recursive: true, force: true });

const expectedTables = gridTables + appTables;
if (gridTables > 0 && documented.size !== expectedTables) {
  problems.push(`SCHEMA.md documents ${documented.size} tables; the databases have ${expectedTables}`);
}
console.log(problems.length ? `schema-check: FAIL\n  ${problems.join("\n  ")}` : `schema-check: OK (${gridTables} + ${appTables} tables match SCHEMA.md)`);
process.exit(problems.length ? 1 : 0);
