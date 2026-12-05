/**
 * Existence checks for the proxy, so a missing scenario or team answers HTTP 404 before the
 * page shell streams (with Cache Components the status is fixed once streaming starts).
 * Returns null when it can't tell (no data yet, database error): the page then decides.
 */

import { eq } from "drizzle-orm";
import { appDb, gridDb } from "./db";
import { team } from "./gridQueries";
import { scenario } from "./schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEAM_ID = /^\d{1,12}$/;

export function scenarioExists(id: string): boolean | null {
  if (!UUID.test(id)) return false;
  try {
    return appDb().select({ id: scenario.id }).from(scenario).where(eq(scenario.id, id)).get() !== undefined;
  } catch {
    return null;
  }
}

export function teamExists(id: string): boolean | null {
  if (!TEAM_ID.test(id)) return false;
  try {
    return team(gridDb(), id) !== null;
  } catch {
    return null;
  }
}

/** Does this page path name a scenario or team that doesn't exist? */
export function missingPage(pathname: string): boolean {
  const m = /^\/(war-room|sheet|scout)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return false;
  const param = decodeURIComponent(m[2] ?? "");
  const found = m[1] === "scout" ? teamExists(param) : scenarioExists(param);
  return found === false;
}
