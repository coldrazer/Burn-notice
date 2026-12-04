import { type NextRequest, NextResponse } from "next/server";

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

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function hostnameOf(host: string): string {
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0] ?? "";
}

function deny(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export function proxy(request: NextRequest): NextResponse {
  const host = request.headers.get("host") ?? "";
  if (!LOCAL_HOSTNAMES.has(hostnameOf(host).toLowerCase())) {
    return deny(421, "bad_host", "Burn Notice only answers requests addressed to this machine.");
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
        return deny(403, "cross_origin", "Cross-site requests can't change scenarios.");
      }
    }
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return deny(403, "cross_origin", "Cross-site requests can't change scenarios.");
    }
    const length = request.headers.get("content-length");
    const hasBody = request.headers.has("transfer-encoding") || (length !== null && length !== "0");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (hasBody && type !== "application/json") {
      return deny(415, "unsupported_media_type", "Send JSON with Content-Type: application/json.");
    }
  }
  return NextResponse.next();
}

export const config = {
  // Everything except static build assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
