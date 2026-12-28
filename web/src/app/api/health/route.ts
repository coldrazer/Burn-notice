import { io } from "next/cache";
import { GridMissingError, gridDb } from "@/server/db";
import { buildInfo } from "@/server/gridQueries";
import { json } from "@/server/http";
import { countScenarios } from "@/server/scenarios";

export async function GET(): Promise<Response> {
  await io();
  try {
    const info = buildInfo(gridDb());
    const counts = Object.fromEntries(
      Object.entries(info)
        .filter(([k]) => k.startsWith("count_"))
        .map(([k, v]) => [k.slice("count_".length), Number(v)]),
    );
    const ageHours = (Date.now() - Date.parse(info.built_at ?? "")) / 3_600_000;
    return json({
      ok: true,
      grid: { builtAt: info.built_at, dataAsOf: info.data_as_of, sourceCommit: info.source_commit, synthetic: info.synthetic === "1", ageHours, counts },
      scenarios: countScenarios(),
    });
  } catch (error) {
    if (error instanceof GridMissingError) return json({ ok: false, error: "no_data", message: error.message }, 503);
    console.error(JSON.stringify({ level: "error", msg: "health check failed", error: String(error) }));
    return json({ ok: false, error: "internal", message: "Health check failed; see the server log." }, 500);
  }
}
