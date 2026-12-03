import path from "node:path";
import { z } from "zod";

const schema = z.object({
  BURN_DATA_DIR: z.string().min(1).optional(),
  BURN_APP_DB: z.string().min(1).optional(),
  OUR_TEAM_ID: z
    .string()
    .regex(/^\d+$/, "OUR_TEAM_ID must be a GRID team id (digits)")
    .default("47351"),
});

export interface Env {
  dataDir: string;
  gridDb: string;
  appDb: string;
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
  // turbopackIgnore: these are runtime data paths, not files to trace into the build.
  const dataDir = path.resolve(
    /*turbopackIgnore: true*/ parsed.data.BURN_DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), "..", ".data"),
  );
  cached = {
    dataDir,
    gridDb: path.join(/*turbopackIgnore: true*/ dataDir, "grid.sqlite"),
    appDb: path.resolve(/*turbopackIgnore: true*/ parsed.data.BURN_APP_DB ?? path.join(/*turbopackIgnore: true*/ dataDir, "app.sqlite")),
    ourTeamId: parsed.data.OUR_TEAM_ID,
  };
  return cached;
}
