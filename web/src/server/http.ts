import { z } from "zod";
import { DraftError } from "@/domain/fearless";
import { GridMissingError } from "./db";
import { log, requestId } from "./log";
import { ConflictError, NotFoundError, ReplayError } from "./scenarios";

export const scenarioIdSchema = z.string().uuid();

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export const MAX_BODY_BYTES = 16 * 1024;

export class PayloadTooLargeError extends Error {
  constructor() {
    super(`Request body over ${MAX_BODY_BYTES} bytes.`);
    this.name = "PayloadTooLargeError";
  }
}

function bodyError(message: string): z.ZodError {
  return new z.ZodError([{ code: "custom", path: [], message, input: undefined }]);
}

/** Parse a small JSON body against a schema. Bodies are capped; everything else is a 400. */
export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new PayloadTooLargeError();
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new PayloadTooLargeError();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw bodyError("Body must be JSON.");
  }
  return schema.parse(body);
}

export function errorResponse(error: unknown, request?: Request): Response {
  const rid = request ? requestId(request) : "none";
  if (request && !(error instanceof Error && error.name === "Error")) {
    log.info("request_refused", { requestId: rid, reason: error instanceof Error ? error.name : "unknown", path: new URL(request.url).pathname });
  }
  if (error instanceof z.ZodError) {
    const message = error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
    return json({ error: "invalid_input", message }, 400);
  }
  if (error instanceof PayloadTooLargeError) return json({ error: "payload_too_large", message: error.message }, 413);
  if (error instanceof DraftError) return json({ error: error.code, message: error.message }, 409);
  if (error instanceof ConflictError) return json({ error: "conflict", message: error.message }, 409);
  if (error instanceof NotFoundError) return json({ error: "not_found", message: error.message }, 404);
  if (error instanceof ReplayError) {
    return json({ error: "replay_unavailable", message: error.message, problems: error.problems }, 422);
  }
  if (error instanceof GridMissingError) return json({ error: "no_data", message: error.message }, 503);
  // Details go to the server log only; the client gets a generic message and the request id.
  log.error("unhandled", { requestId: rid, error: String(error), stack: error instanceof Error ? error.stack : undefined });
  return json({ error: "internal", message: `Something went wrong (request ${rid}).` }, 500);
}
