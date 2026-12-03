import type { ScenarioView } from "@/server/scenarios";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function postScenario(path: string, body?: unknown): Promise<ScenarioView> {
  const res = await fetch(path, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<ScenarioView> & { error?: string; message?: string };
  if (!res.ok || !data.series || !data.meta) {
    throw new ApiError(data.message ?? `Request failed (${res.status}).`, res.status, data.error ?? "unknown");
  }
  return { meta: data.meta, series: data.series };
}
