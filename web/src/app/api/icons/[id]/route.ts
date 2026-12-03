import { io } from "next/cache";
import { readIcon } from "@/server/assets";

/** Serves a champion icon cached by `burn icons`, so the app never calls out at runtime. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  await io();
  const { id } = await ctx.params;
  const png = readIcon(id);
  if (!png) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
