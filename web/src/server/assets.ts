/** Local champion icons (from `burn icons`) and whether grid.sqlite is behind the data. */

import fs from "node:fs";
import path from "node:path";
import { gridDb } from "./db";
import { env } from "./env";
import { buildInfo } from "./gridQueries";

const ID_PATTERN = /^[0-9a-f-]{36}$/i;

let iconCache: { mtimeMs: number; ids: Set<string> } | null = null;

/** Champion ids with a cached icon. Empty when `burn icons` hasn't run. */
export function iconIds(): Set<string> {
  const index = path.join(/*turbopackIgnore: true*/ env().iconsDir, "index.json");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(index);
  } catch {
    return new Set();
  }
  if (iconCache && iconCache.mtimeMs === stat.mtimeMs) return iconCache.ids;
  try {
    const parsed = JSON.parse(fs.readFileSync(index, "utf8")) as { icons?: Record<string, string> };
    const ids = new Set(Object.keys(parsed.icons ?? {}).filter((id) => ID_PATTERN.test(id)));
    iconCache = { mtimeMs: stat.mtimeMs, ids };
    return ids;
  } catch {
    return new Set();
  }
}

/** PNG bytes for one champion icon, or null. The id is validated, so no path escapes. */
export function readIcon(id: string): Buffer | null {
  if (!ID_PATTERN.test(id) || !iconIds().has(id)) return null;
  try {
    return fs.readFileSync(path.join(/*turbopackIgnore: true*/ env().iconsDir, `${id}.png`));
  } catch {
    return null;
  }
}

export interface DataStatus {
  builtAt: string;
  dataAsOf: string;
  /** The data repo changed after the last ingest. */
  stale: boolean;
  /** Built from `burn synth` (invented teams and results), not from GRID data. */
  synthetic: boolean;
}

export function dataStatus(): DataStatus {
  const info = buildInfo(gridDb());
  const builtAt = info.built_at ?? "";
  let stale = false;
  try {
    const changed = fs.statSync(path.join(/*turbopackIgnore: true*/ env().stlDataDir, "lol", "series.csv")).mtimeMs;
    stale = Number.isFinite(Date.parse(builtAt)) && changed > Date.parse(builtAt);
  } catch {
    stale = false; // data repo not where we expect: nothing to compare against
  }
  return { builtAt, dataAsOf: info.data_as_of ?? "", stale, synthetic: info.synthetic === "1" };
}
