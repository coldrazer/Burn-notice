import { type NextRequest, NextResponse } from "next/server";
import { missingPage } from "@/server/exists";

/**
 * Local-only request guard. The server binds 127.0.0.1, but a web page open in the coach's
 * browser can still send requests to it:
 *
 * - DNS rebinding: an attacker's hostname that resolves to 127.0.0.1 reaches us with a
 *   foreign Host header. We only answer Host values that name this machine.
 * - CSRF: a cross-site form or `fetch(..., { mode: "no-cors" })` can POST without a CORS
 *   preflight. Every write must be same-origin (Origin, when sent, must match Host) and
 *   carry `Content-Type: application/json`, which cross-site requests can't send without
 *   a preflight we never approve.
 */

/** The whole Host header must name this machine, with an optional port, and nothing else. */
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isLocalHost(host: string): boolean {
  return LOCAL_HOST.test(host);
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

function deny(status: number, error: string, message: string, id: string, request: NextRequest): NextResponse {
  // Edge-safe structured log line (the Node logger isn't available in the proxy).
  console.error(
    JSON.stringify({ ts: new Date().toISOString(), level: "warn", msg: "request_denied", requestId: id, status, error, method: request.method, path: request.nextUrl.pathname }),
  );
  return NextResponse.json({ error, message }, { status, headers: { "Cache-Control": "no-store", "x-request-id": id } });
}

export function proxy(request: NextRequest): NextResponse {
  const incoming = request.headers.get("x-request-id");
  const id = incoming && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
  const host = request.headers.get("host") ?? "";
  if (!isLocalHost(host)) {
    return deny(421, "bad_host", "Burn Notice only answers requests addressed to this machine.", id, request);
  }
  if (WRITE_METHODS.has(request.method)) {
    const origin = request.headers.get("origin");
    if (origin !== null) {
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = "";
      }
      if (originHost.toLowerCase() !== host.toLowerCase()) {
        return deny(403, "cross_origin", "Cross-site requests can't change scenarios.", id, request);
      }
    }
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return deny(403, "cross_origin", "Cross-site requests can't change scenarios.", id, request);
    }
    const length = request.headers.get("content-length");
    const hasBody = request.headers.has("transfer-encoding") || (length !== null && length !== "0");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (hasBody && type !== "application/json") {
      return deny(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.", id, request);
    }
  }
  // Pass the id to route handlers (for their logs) and back to the client.
  const headers = new Headers(request.headers);
  headers.set("x-request-id", id);
  // A page for a scenario or team that doesn't exist: serve the app's 404 with a real 404
  // status (rewriting to a path no route matches renders app/not-found.tsx).
  const page = request.method === "GET" || request.method === "HEAD";
  const response =
    page && missingPage(request.nextUrl.pathname)
      ? NextResponse.rewrite(new URL("/_missing", request.url), { request: { headers } })
      : NextResponse.next({ request: { headers } });
  response.headers.set("x-request-id", id);
  return response;
}

export const config = {
  // Everything except static build assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
