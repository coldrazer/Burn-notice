import { z } from "zod";
import { log, requestId } from "@/server/log";
import { errorResponse, json, readJson, scenarioIdSchema } from "@/server/http";
import { undoLast } from "@/server/scenarios";

/** The current game as the client last saw it; a mismatch answers 409 and changes nothing. */
const undoSchema = z
  .object({
    expect: z
      .object({
        gameNumber: z.number().int().min(1).max(5),
        actions: z.number().int().min(0).max(20),
        winner: z.enum(["us", "them"]).nullable(),
      })
      .strict(),
  })
  .strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const input = await readJson(request, undoSchema);
    const view = undoLast(id, input.expect);
    log.event("action_undone", { requestId: requestId(request), scenarioId: id, games: view.series.games.length });
    return json(view);
  } catch (error) {
    return errorResponse(error, request);
  }
}
