/**
 * Structured logs: one JSON object per line on stdout (errors on stderr), so `make demo`
 * output can be piped to `jq`. Every line from a request carries its request id, which the
 * proxy assigns (or accepts from an `x-request-id` header) and echoes in the response.
 *
 * Business events use `event: <name>` so they can be counted:
 *   scenario_created, scenario_deleted, action_locked, action_undone, game_won,
 *   game_advanced, replay_loaded, sheet_viewed
 */

type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, string | number | boolean | null | undefined>;

const REDACT = /(authorization|cookie|password|secret|token)/i;

function write(level: Level, msg: string, fields: Fields): void {
  const clean: Fields = {};
  for (const [k, v] of Object.entries(fields)) clean[k] = REDACT.test(k) ? "[redacted]" : v;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...clean });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const log = {
  info: (msg: string, fields: Fields = {}) => write("info", msg, fields),
  warn: (msg: string, fields: Fields = {}) => write("warn", msg, fields),
  error: (msg: string, fields: Fields = {}) => write("error", msg, fields),
  event: (event: string, fields: Fields = {}) => write("info", event, { event, ...fields }),
};

export const REQUEST_ID_HEADER = "x-request-id";

export function requestId(request: Request): string {
  return request.headers.get(REQUEST_ID_HEADER) ?? "none";
}
