import path from "node:path";
import { z } from "zod";

const schema = z.object({
  BURN_DATA_DIR: z.string().min(1).optional(),
  BURN_APP_DB: z.string().min(1).optional(),
  STL_DATA_DIR: z.string().optional(),
  OUR_TEAM_ID: z
    .string()
    .regex(/^\d+$/, "OUR_TEAM_ID must be a GRID team id (digits)")
    .default("47351"),
});

export interface Env {
  dataDir: string;
  gridDb: string;
  appDb: string;
  iconsDir: string;
  /** The GRID starter clone; only used to notice that the data changed since ingest. */
  stlDataDir: string;
  ourTeamId: string;
}

let cached: Env | null = null;

/** Validated config. The web app runs from web/, so .data defaults to ../.data. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid Burn Notice configuration: ${issues}`);
  }
  // Paths in .env are relative to the repo root (web/..), the same as for the pipeline.
  // turbopackIgnore: these are runtime data paths, not files to trace into the build.
  const repoRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "..");
  const fromRoot = (p: string) => path.resolve(/*turbopackIgnore: true*/ repoRoot, p);
  const dataDir = fromRoot(parsed.data.BURN_DATA_DIR || ".data");
  cached = {
    dataDir,
    gridDb: path.join(/*turbopackIgnore: true*/ dataDir, "grid.sqlite"),
    appDb: parsed.data.BURN_APP_DB
      ? fromRoot(parsed.data.BURN_APP_DB)
      : path.join(/*turbopackIgnore: true*/ dataDir, "app.sqlite"),
    iconsDir: path.join(/*turbopackIgnore: true*/ dataDir, "icons"),
    stlDataDir: fromRoot(parsed.data.STL_DATA_DIR || "../stl-hackathon-2026-grid-starter"),
    ourTeamId: parsed.data.OUR_TEAM_ID,
  };
  return cached;
}
