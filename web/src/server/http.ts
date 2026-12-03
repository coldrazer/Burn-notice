import { z } from "zod";
import { DraftError } from "@/domain/fearless";
import { GridMissingError } from "./db";
import { ConflictError, NotFoundError, ReplayError } from "./scenarios";

export const scenarioIdSchema = z.string().uuid();

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new z.ZodError([{ code: "custom", path: [], message: "Body must be JSON.", input: undefined }]);
  }
  return schema.parse(body);
}

export function errorResponse(error: unknown): Response {
  if (error instanceof z.ZodError) {
    const message = error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
    return json({ error: "invalid_input", message }, 400);
  }
  if (error instanceof DraftError) return json({ error: error.code, message: error.message }, 409);
  if (error instanceof ConflictError) return json({ error: "conflict", message: error.message }, 409);
  if (error instanceof NotFoundError) return json({ error: "not_found", message: error.message }, 404);
  if (error instanceof ReplayError) {
    return json({ error: "replay_unavailable", message: error.message, problems: error.problems }, 422);
  }
  if (error instanceof GridMissingError) return json({ error: "no_data", message: error.message }, 503);
  console.error(JSON.stringify({ level: "error", msg: "unhandled", error: String(error) }));
  return json({ error: "internal", message: "Something went wrong." }, 500);
}
