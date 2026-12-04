import { io } from "next/cache";
import { json } from "@/server/http";

/**
 * Liveness: the process is up and serving. Always 200 while it runs, with or without match
 * data. Readiness (data loaded, scenario store open) is `/api/health`, which is 503 until
 * `make ingest` has built grid.sqlite.
 */
export async function GET(): Promise<Response> {
  await io();
  return json({ ok: true, uptimeSeconds: Math.round(process.uptime()) });
}
