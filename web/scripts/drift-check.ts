/**
 * make drift-check: fail if src/server/schema.ts and the migrations in drizzle/ disagree,
 * i.e. if `drizzle-kit generate` would write a new migration. Generates into a scratch copy
 * so the real drizzle/ folder is never touched.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "burn-drift-"));
const out = path.join(scratch, "drizzle");
fs.cpSync(path.join(process.cwd(), "drizzle"), out, { recursive: true });
const before = new Set(fs.readdirSync(out));
// drizzle-kit prefixes "./" to `out`, so it must be relative to this folder.
const outArg = path.relative(process.cwd(), out);
try {
  execFileSync("npx", ["drizzle-kit", "check"], { stdio: "pipe", env: { ...process.env, DRIZZLE_OUT: outArg } });
  execFileSync("npx", ["drizzle-kit", "generate", "--name", "drift"], { stdio: "pipe", env: { ...process.env, DRIZZLE_OUT: outArg } });
} catch (error) {
  console.error("drift-check: drizzle-kit failed", String(error));
  process.exit(2);
}
const added = fs.readdirSync(out).filter((f) => !before.has(f) && f.endsWith(".sql"));
fs.rmSync(scratch, { recursive: true, force: true });
if (added.length > 0) {
  console.error(`drift-check: FAIL. schema.ts differs from the migrations; run npm run db:generate (would add ${added.join(", ")})`);
  process.exit(1);
}
console.log("drift-check: OK (schema.ts matches drizzle/ migrations)");
