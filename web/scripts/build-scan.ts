/**
 * make build-scan: prove the production build (.next) contains no GRID data. Pages read
 * grid.sqlite at request time, so nothing from it may be baked into the build. We search
 * every build file for raw feed field names and for real values taken from grid.sqlite:
 * champion ids, player ids, serialized player names and series ids.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const next = path.join(process.cwd(), ".next");
if (!fs.existsSync(next)) {
  console.error("build-scan: no .next folder; run `npm run build` first.");
  process.exit(2);
}
const dataDir = path.resolve(process.cwd(), "..", process.env.BURN_DATA_DIR || ".data");
const needles = new Map<string, string>([
  ["seriesStateDelta", "feed field"],
  ["includesFullState", "feed field"],
  ['"draftActions"', "feed field (JSON)"],
]);
try {
  const grid = new Database(path.join(dataDir, "grid.sqlite"), { readonly: true });
  for (const r of grid.prepare("SELECT id FROM champion ORDER BY id LIMIT 40").all() as { id: string }[]) needles.set(r.id, "champion id");
  // Ids are unique to the data. Names can be ordinary words ("Clear"), so they only count
  // as serialized data: "name":"…".
  for (const r of grid.prepare("SELECT id, name FROM player ORDER BY id LIMIT 60").all() as { id: string; name: string }[]) {
    needles.set(`"${r.id}"`, "player id");
    needles.set(`"name":"${r.name}"`, "player name");
  }
  for (const r of grid.prepare("SELECT id FROM series ORDER BY scheduled_start DESC LIMIT 40").all() as { id: string }[])
    needles.set(`"${r.id}"`, "series id");
  grid.close();
} catch {
  console.log("  (no grid.sqlite: checking feed field names only)");
}

const skip = new Set(["cache", "dev", "diagnostics", "trace"]);
const hits: string[] = [];
let files = 0;
let bytes = 0;
function walk(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // Symlinks in .next point into node_modules (dependencies, not build output).
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!skip.has(entry.name)) walk(path.join(dir, entry.name));
      continue;
    }
    const file = path.join(dir, entry.name);
    const text = fs.readFileSync(file).toString("latin1");
    files += 1;
    bytes += text.length;
    for (const [needle, what] of needles) {
      if (text.includes(needle)) hits.push(`${path.relative(next, file)}: ${what} ${needle}`);
    }
  }
}
walk(next);
console.log(`build-scan: ${files} files, ${(bytes / 1e6).toFixed(1)} MB, ${needles.size} needles`);
if (hits.length > 0) {
  console.error(`build-scan: FAIL, data found in the build:\n  ${hits.slice(0, 20).join("\n  ")}`);
  process.exit(1);
}
console.log("build-scan: OK (no GRID data in .next)");
